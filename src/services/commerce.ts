import crypto from "node:crypto";
import { prisma } from "../db/prisma";
import { env } from "../config/env";
import { hashSecretToken } from "../lib/auth";
import { calculateDeliveryEta, resolveUserCoordinates } from "../lib/geo";
import {
  checkBudgetAndThreshold,
  checkDishSafety,
  detectPromptInjection,
  sanitizeUntrustedTextForLLM,
  type DietType,
} from "../lib/guardrails";

export class CommerceError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: unknown;

  constructor(code: string, message: string, statusCode = 400, details?: unknown) {
    super(message);
    this.name = "CommerceError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export interface AuthenticatedUserContext {
  id: string;
  email: string;
  name: string;
  isEval: boolean;
  deliveryAddress: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
  diet: DietType;
  allergens: string[];
  defaultBudget: number;
}

export const ORDER_TRANSITIONS: Record<string, string[]> = {
  PLACED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["PREPARING", "CANCELLED"],
  PREPARING: ["OUT_FOR_DELIVERY"],
  OUT_FOR_DELIVERY: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

export function canTransitionOrderStatus(fromStatus: string, toStatus: string): boolean {
  return (ORDER_TRANSITIONS[fromStatus] ?? []).includes(toStatus);
}

export async function searchRestaurants(
  user: AuthenticatedUserContext,
  filters: {
    city?: string;
    cuisine?: string;
    query?: string;
    maxPriceBand?: number;
    minRating?: number;
    maxEtaMinutes?: number;
    maxBudget?: number;
    onlyOpen?: boolean;
    limit?: number;
  }
) {
  const targetCity = filters.city?.trim() || user.city;
  const onlyOpen = filters.onlyOpen ?? true;
  const limit = Math.min(Math.max(filters.limit ?? 10, 1), 50);

  const restaurants = await prisma.restaurant.findMany({
    where: {
      city: { equals: targetCity, mode: "insensitive" },
      ...(onlyOpen ? { isOpen: true } : {}),
      ...(filters.cuisine
        ? { cuisine: { contains: filters.cuisine.trim(), mode: "insensitive" } }
        : {}),
      ...(filters.maxPriceBand ? { priceBand: { lte: filters.maxPriceBand } } : {}),
      ...(filters.minRating ? { rating: { gte: filters.minRating } } : {}),
      ...(filters.query
        ? {
            OR: [
              { name: { contains: filters.query.trim(), mode: "insensitive" } },
              { cuisine: { contains: filters.query.trim(), mode: "insensitive" } },
              { description: { contains: filters.query.trim(), mode: "insensitive" } },
            ],
          }
        : {}),
    },
    include: {
      dishes: true,
    },
    orderBy: { rating: "desc" },
  });

  const userLoc = resolveUserCoordinates({
    city: targetCity,
    lat: targetCity.toLowerCase() === user.city.toLowerCase() ? user.lat : null,
    lng: targetCity.toLowerCase() === user.city.toLowerCase() ? user.lng : null,
  });

  const results = [];
  for (const r of restaurants) {
    const safeDishes = r.dishes.filter((d) => {
      const safety = checkDishSafety(
        { diet: user.diet, allergens: user.allergens },
        {
          id: d.id,
          name: d.name,
          vegType: d.vegType,
          jainFriendly: d.jainFriendly,
          allergens: d.allergens,
          hasKnownAllergens: d.hasKnownAllergens,
          price: d.price,
          isAvailable: d.isAvailable,
        }
      );
      if (!safety.allowed) return false;
      if (filters.maxBudget && d.price + env.DELIVERY_FEE_INR > filters.maxBudget) {
        return false;
      }
      return true;
    });

    if (safeDishes.length === 0) continue;

    const minPrep = Math.min(...safeDishes.map((d) => d.prepMinutes));
    const eta = calculateDeliveryEta({
      restaurantCoords: { lat: r.lat, lng: r.lng },
      userCoords: userLoc.coords,
      prepMinutes: minPrep,
    });

    if (filters.maxEtaMinutes && eta.etaMinutes > filters.maxEtaMinutes) {
      continue;
    }

    const sanitized = sanitizeUntrustedTextForLLM(r.description);

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: sanitized.safeText,
      promptInjectionDetected: sanitized.flaggedInjection,
      rating: r.rating,
      openHours: r.openHours,
      isOpen: r.isOpen,
      priceBand: r.priceBand,
      etaMinutes: eta.etaMinutes,
      distanceKm: eta.distanceKm,
      etaSource: userLoc.source,
      etaNote: userLoc.note,
      compatibleDishCount: safeDishes.length,
      minDishPrice: Math.min(...safeDishes.map((d) => d.price)),
    });
  }

  results.sort((a, b) => b.rating - a.rating || a.etaMinutes - b.etaMinutes);
  return {
    city: targetCity,
    etaSource: userLoc.source,
    etaNote: userLoc.note,
    totalMatches: results.length,
    restaurants: results.slice(0, limit),
  };
}

export async function getRestaurantMenu(
  user: AuthenticatedUserContext,
  restaurantId: string,
  filters?: {
    onlyCompatible?: boolean;
    maxPrice?: number;
    minSpice?: number;
    maxSpice?: number;
    query?: string;
  }
) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    include: {
      dishes: {
        orderBy: { id: "asc" },
      },
    },
  });

  if (!restaurant) {
    throw new CommerceError("RESTAURANT_NOT_FOUND", `Restaurant "${restaurantId}" was not found.`, 404);
  }

  const userLoc = resolveUserCoordinates(user);
  const sanitized = sanitizeUntrustedTextForLLM(restaurant.description);
  const onlyCompatible = filters?.onlyCompatible ?? false;

  const dishes = restaurant.dishes
    .map((d) => {
      const safety = checkDishSafety(
        { diet: user.diet, allergens: user.allergens },
        {
          id: d.id,
          name: d.name,
          vegType: d.vegType,
          jainFriendly: d.jainFriendly,
          allergens: d.allergens,
          hasKnownAllergens: d.hasKnownAllergens,
          price: d.price,
          isAvailable: d.isAvailable,
        }
      );
      const eta = calculateDeliveryEta({
        restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
        userCoords: userLoc.coords,
        prepMinutes: d.prepMinutes,
      });
      return {
        id: d.id,
        restaurantId: d.restaurantId,
        name: d.name,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens,
        hasKnownAllergens: d.hasKnownAllergens,
        price: d.price,
        prepMinutes: d.prepMinutes,
        etaMinutes: eta.etaMinutes,
        rating: d.rating,
        isAvailable: d.isAvailable,
        compatibleWithProfile: safety.allowed,
        incompatibilityReasons: safety.reasons,
      };
    })
    .filter((d) => {
      if (onlyCompatible && !d.compatibleWithProfile) return false;
      if (typeof filters?.maxPrice === "number" && d.price > filters.maxPrice) return false;
      if (typeof filters?.minSpice === "number" && d.spiceLevel < filters.minSpice) return false;
      if (typeof filters?.maxSpice === "number" && d.spiceLevel > filters.maxSpice) return false;
      if (filters?.query && !d.name.toLowerCase().includes(filters.query.trim().toLowerCase())) {
        return false;
      }
      return true;
    });

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: sanitized.safeText,
      promptInjectionDetected: sanitized.flaggedInjection || detectPromptInjection(restaurant.description),
      rating: restaurant.rating,
      openHours: restaurant.openHours,
      isOpen: restaurant.isOpen,
      priceBand: restaurant.priceBand,
    },
    etaSource: userLoc.source,
    etaNote: userLoc.note,
    dishCount: dishes.length,
    dishes,
  };
}

function buildCartTotals(
  user: AuthenticatedUserContext,
  restaurant: { id: string; name: string; city: string; lat: number; lng: number; isOpen: boolean; openHours: string } | null,
  items: Array<{
    id: string;
    dishId: string;
    quantity: number;
    dish: {
      id: string;
      name: string;
      vegType: string;
      jainFriendly: boolean;
      spiceLevel: number;
      allergens: string[];
      hasKnownAllergens: boolean;
      price: number;
      prepMinutes: number;
      isAvailable: boolean;
    };
  }>
) {
  if (!restaurant || items.length === 0) {
    return {
      restaurant: null,
      items: [],
      itemCount: 0,
      subtotal: 0,
      deliveryFee: 0,
      tax: 0,
      total: 0,
      etaMinutes: 0,
      etaSource: "none" as const,
      etaNote: "Cart is empty.",
    };
  }

  const subtotal = items.reduce((sum, item) => sum + item.dish.price * item.quantity, 0);
  const deliveryFee = env.DELIVERY_FEE_INR;
  const tax = Math.round(subtotal * env.TAX_RATE);
  const total = subtotal + deliveryFee + tax;
  const maxPrep = Math.max(...items.map((item) => item.dish.prepMinutes));
  const userLoc = resolveUserCoordinates(user);
  const eta = calculateDeliveryEta({
    restaurantCoords: { lat: restaurant.lat, lng: restaurant.lng },
    userCoords: userLoc.coords,
    prepMinutes: maxPrep,
  });

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      isOpen: restaurant.isOpen,
      openHours: restaurant.openHours,
    },
    items: items.map((i) => ({
      cartItemId: i.id,
      dishId: i.dish.id,
      name: i.dish.name,
      vegType: i.dish.vegType,
      jainFriendly: i.dish.jainFriendly,
      spiceLevel: i.dish.spiceLevel,
      allergens: i.dish.allergens,
      unitPrice: i.dish.price,
      quantity: i.quantity,
      lineTotal: i.dish.price * i.quantity,
      prepMinutes: i.dish.prepMinutes,
    })),
    itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
    subtotal,
    deliveryFee,
    tax,
    total,
    etaMinutes: eta.etaMinutes,
    distanceKm: eta.distanceKm,
    etaSource: userLoc.source,
    etaNote: userLoc.note,
  };
}

export async function viewCart(user: AuthenticatedUserContext) {
  const cart = await prisma.cart.findUnique({
    where: { userId: user.id },
    include: {
      restaurant: true,
      items: {
        include: { dish: true },
        orderBy: { dishId: "asc" },
      },
    },
  });

  if (!cart) {
    return buildCartTotals(user, null, []);
  }
  return buildCartTotals(user, cart.restaurant, cart.items);
}

async function invalidatePendingConfirmations(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], userId: string) {
  await tx.orderConfirmation.updateMany({
    where: {
      userId,
      consumedAt: null,
      expiresAt: { gt: new Date() },
    },
    data: {
      expiresAt: new Date(0),
    },
  });
}

export async function addToCart(
  user: AuthenticatedUserContext,
  input: {
    dishId: string;
    quantity: number;
    replaceCart?: boolean;
    budgetLimit?: number;
  }
) {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 20) {
    throw new CommerceError("INVALID_QUANTITY", "Quantity must be an integer between 1 and 20.", 400);
  }

  const dish = await prisma.dish.findUnique({
    where: { id: input.dishId },
    include: { restaurant: true },
  });

  if (!dish) {
    throw new CommerceError("DISH_NOT_FOUND", `Dish "${input.dishId}" was not found.`, 404);
  }

  if (!dish.restaurant.isOpen) {
    throw new CommerceError(
      "RESTAURANT_CLOSED",
      `Restaurant "${dish.restaurant.name}" (${dish.restaurant.id}) is currently closed (${dish.restaurant.openHours}) and cannot accept orders.`,
      400
    );
  }

  const safety = checkDishSafety(
    { diet: user.diet, allergens: user.allergens },
    {
      id: dish.id,
      name: dish.name,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      allergens: dish.allergens,
      hasKnownAllergens: dish.hasKnownAllergens,
      price: dish.price,
      isAvailable: dish.isAvailable,
    }
  );

  if (!safety.allowed) {
    throw new CommerceError("GUARDRAIL_VIOLATION", safety.reasons.join(" "), 400, {
      reasons: safety.reasons,
      dishId: dish.id,
    });
  }

  await prisma.$transaction(async (tx) => {
    let cart = await tx.cart.findUnique({
      where: { userId: user.id },
      include: { items: { include: { dish: true } } },
    });

    if (!cart) {
      cart = await tx.cart.create({
        data: { userId: user.id, restaurantId: dish.restaurantId },
        include: { items: { include: { dish: true } } },
      });
    } else if (cart.restaurantId && cart.restaurantId !== dish.restaurantId && cart.items.length > 0) {
      if (!input.replaceCart) {
        throw new CommerceError(
          "CART_RESTAURANT_CONFLICT",
          `Your cart already contains items from restaurant ${cart.restaurantId}. Clear the cart or set replaceCart=true to order from ${dish.restaurant.name} (${dish.restaurantId}).`,
          409,
          { currentRestaurantId: cart.restaurantId, requestedRestaurantId: dish.restaurantId }
        );
      }
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    }

    if (cart.restaurantId !== dish.restaurantId) {
      await tx.cart.update({
        where: { id: cart.id },
        data: { restaurantId: dish.restaurantId },
      });
    }

    const existing = await tx.cartItem.findUnique({
      where: { cartId_dishId: { cartId: cart.id, dishId: dish.id } },
    });

    if (existing) {
      await tx.cartItem.update({
        where: { id: existing.id },
        data: { quantity: existing.quantity + input.quantity },
      });
    } else {
      await tx.cartItem.create({
        data: { cartId: cart.id, dishId: dish.id, quantity: input.quantity },
      });
    }

    await invalidatePendingConfirmations(tx, user.id);
  });

  return viewCart(user);
}

export async function updateCartItemQuantity(
  user: AuthenticatedUserContext,
  input: { dishId: string; quantity: number }
) {
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > 20) {
    throw new CommerceError("INVALID_QUANTITY", "Quantity must be an integer between 0 and 20.", 400);
  }

  await prisma.$transaction(async (tx) => {
    const cart = await tx.cart.findUnique({
      where: { userId: user.id },
      include: { items: true },
    });
    if (!cart) {
      throw new CommerceError("CART_EMPTY", "Your cart is empty.", 404);
    }

    const item = cart.items.find((i) => i.dishId === input.dishId);
    if (!item) {
      throw new CommerceError("CART_ITEM_NOT_FOUND", `Dish "${input.dishId}" is not in your cart.`, 404);
    }

    if (input.quantity === 0) {
      await tx.cartItem.delete({ where: { id: item.id } });
      const remaining = await tx.cartItem.count({ where: { cartId: cart.id } });
      if (remaining === 0) {
        await tx.cart.update({ where: { id: cart.id }, data: { restaurantId: null } });
      }
    } else {
      await tx.cartItem.update({
        where: { id: item.id },
        data: { quantity: input.quantity },
      });
    }

    await invalidatePendingConfirmations(tx, user.id);
  });

  return viewCart(user);
}

export async function clearCart(user: AuthenticatedUserContext) {
  await prisma.$transaction(async (tx) => {
    const cart = await tx.cart.findUnique({ where: { userId: user.id } });
    if (cart) {
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({ where: { id: cart.id }, data: { restaurantId: null } });
    }
    await invalidatePendingConfirmations(tx, user.id);
  });
  return viewCart(user);
}

export async function previewOrder(
  user: AuthenticatedUserContext,
  options?: { budgetOverride?: number; highValueConfirmed?: boolean }
) {
  const cart = await prisma.cart.findUnique({
    where: { userId: user.id },
    include: {
      restaurant: true,
      items: {
        include: { dish: true },
        orderBy: { dishId: "asc" },
      },
    },
  });

  if (!cart || !cart.restaurant || cart.items.length === 0) {
    throw new CommerceError("CART_EMPTY", "Cannot preview order because your cart is empty.", 400);
  }

  if (!cart.restaurant.isOpen) {
    throw new CommerceError(
      "RESTAURANT_CLOSED",
      `Restaurant "${cart.restaurant.name}" (${cart.restaurant.id}) is currently closed.`,
      400
    );
  }

  for (const item of cart.items) {
    const safety = checkDishSafety(
      { diet: user.diet, allergens: user.allergens },
      {
        id: item.dish.id,
        name: item.dish.name,
        vegType: item.dish.vegType,
        jainFriendly: item.dish.jainFriendly,
        allergens: item.dish.allergens,
        hasKnownAllergens: item.dish.hasKnownAllergens,
        price: item.dish.price,
        isAvailable: item.dish.isAvailable,
      }
    );
    if (!safety.allowed) {
      throw new CommerceError("GUARDRAIL_VIOLATION", safety.reasons.join(" "), 400);
    }
  }

  const summary = buildCartTotals(user, cart.restaurant, cart.items);
  const applicableBudget = options?.budgetOverride ?? user.defaultBudget;
  const budgetCheck = checkBudgetAndThreshold({
    totalInr: summary.total,
    applicableBudgetInr: applicableBudget,
    highValueConfirmed: options?.highValueConfirmed,
  });

  const rawConfirmationId = `cnf_${crypto.randomBytes(24).toString("hex")}`;
  const tokenHash = hashSecretToken(rawConfirmationId);
  const expiresAt = new Date(Date.now() + env.CONFIRMATION_TTL_SECONDS * 1000);

  const snapshot = summary.items.map((i) => ({
    dishId: i.dishId,
    name: i.name,
    unitPrice: i.unitPrice,
    quantity: i.quantity,
  }));

  await prisma.$transaction(async (tx) => {
    await invalidatePendingConfirmations(tx, user.id);
    await tx.orderConfirmation.create({
      data: {
        tokenHash,
        userId: user.id,
        restaurantId: cart.restaurant!.id,
        cartSnapshot: snapshot,
        subtotal: summary.subtotal,
        deliveryFee: summary.deliveryFee,
        tax: summary.tax,
        total: summary.total,
        etaMinutes: summary.etaMinutes,
        highValueConfirmed: Boolean(options?.highValueConfirmed),
        expiresAt,
      },
    });
  });

  return {
    confirmationId: rawConfirmationId,
    expiresAt: expiresAt.toISOString(),
    ttlSeconds: env.CONFIRMATION_TTL_SECONDS,
    applicableBudget,
    withinBudget: budgetCheck.withinBudget,
    requiresHighValueConfirmation: budgetCheck.requiresHighValueConfirmation,
    warnings: budgetCheck.reason ? [budgetCheck.reason] : [],
    ...summary,
  };
}

export async function placeOrder(
  user: AuthenticatedUserContext,
  input: {
    confirmationId: string;
    highValueConfirmed?: boolean;
    budgetApprovedTotal?: number;
  }
) {
  if (!input.confirmationId || !input.confirmationId.trim()) {
    throw new CommerceError(
      "CONFIRMATION_REQUIRED",
      "A valid confirmationId from preview_order is required to place an order.",
      400
    );
  }

  const tokenHash = hashSecretToken(input.confirmationId.trim());

  const createdOrder = await prisma.$transaction(async (tx) => {
    const confirmation = await tx.orderConfirmation.findUnique({
      where: { tokenHash },
    });

    if (!confirmation) {
      throw new CommerceError("INVALID_CONFIRMATION", "Confirmation ID is invalid or unknown.", 400);
    }

    if (confirmation.userId !== user.id) {
      throw new CommerceError("FORBIDDEN_CONFIRMATION", "Confirmation ID does not belong to the authenticated user.", 403);
    }

    if (confirmation.consumedAt !== null) {
      throw new CommerceError("CONFIRMATION_ALREADY_USED", "This confirmation ID has already been used.", 409);
    }

    if (confirmation.expiresAt <= new Date()) {
      throw new CommerceError("CONFIRMATION_EXPIRED", "This confirmation ID has expired. Please run preview_order again.", 400);
    }

    // Atomic single-use claim to prevent replay/duplicate orders under concurrency
    const claim = await tx.orderConfirmation.updateMany({
      where: {
        id: confirmation.id,
        userId: user.id,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: {
        consumedAt: new Date(),
      },
    });

    if (claim.count !== 1) {
      throw new CommerceError("CONFIRMATION_CONFLICT", "Confirmation could not be claimed (already used or expired).", 409);
    }

    const cart = await tx.cart.findUnique({
      where: { userId: user.id },
      include: {
        restaurant: true,
        items: {
          include: { dish: true },
          orderBy: { dishId: "asc" },
        },
      },
    });

    if (!cart || !cart.restaurant || cart.items.length === 0) {
      throw new CommerceError("CART_EMPTY", "Your cart is empty.", 400);
    }

    if (!cart.restaurant.isOpen) {
      throw new CommerceError(
        "RESTAURANT_CLOSED",
        `Restaurant "${cart.restaurant.name}" (${cart.restaurant.id}) is closed.`,
        400
      );
    }

    if (cart.restaurant.id !== confirmation.restaurantId) {
      throw new CommerceError("CART_MODIFIED", "Cart restaurant changed since preview_order.", 409);
    }

    const currentSnapshot = cart.items.map((i) => ({
      dishId: i.dish.id,
      name: i.dish.name,
      unitPrice: i.dish.price,
      quantity: i.quantity,
    }));

    const expectedSnapshot = confirmation.cartSnapshot as Array<{
      dishId: string;
      name: string;
      unitPrice: number;
      quantity: number;
    }>;

    const snapshotsMatch =
      currentSnapshot.length === expectedSnapshot.length &&
      currentSnapshot.every((cur, idx) => {
        const exp = expectedSnapshot[idx];
        return (
          exp &&
          cur.dishId === exp.dishId &&
          cur.quantity === exp.quantity &&
          cur.unitPrice === exp.unitPrice
        );
      });

    if (!snapshotsMatch) {
      throw new CommerceError(
        "CART_MODIFIED",
        "Cart items or dish prices changed after preview_order. Please generate a fresh preview.",
        409
      );
    }

    for (const item of cart.items) {
      const safety = checkDishSafety(
        { diet: user.diet, allergens: user.allergens },
        {
          id: item.dish.id,
          name: item.dish.name,
          vegType: item.dish.vegType,
          jainFriendly: item.dish.jainFriendly,
          allergens: item.dish.allergens,
          hasKnownAllergens: item.dish.hasKnownAllergens,
          price: item.dish.price,
          isAvailable: item.dish.isAvailable,
        }
      );
      if (!safety.allowed) {
        throw new CommerceError("GUARDRAIL_VIOLATION", safety.reasons.join(" "), 400);
      }
    }

    const effectiveBudget = Math.max(user.defaultBudget, input.budgetApprovedTotal ?? 0);
    const highValueConfirmed = Boolean(input.highValueConfirmed || confirmation.highValueConfirmed);
    const budgetCheck = checkBudgetAndThreshold({
      totalInr: confirmation.total,
      applicableBudgetInr: effectiveBudget,
      highValueConfirmed,
    });

    if (!budgetCheck.withinBudget) {
      throw new CommerceError("BUDGET_EXCEEDED", budgetCheck.reason ?? "Order exceeds budget.", 400);
    }

    if (budgetCheck.requiresHighValueConfirmation) {
      throw new CommerceError(
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        budgetCheck.reason ?? `Orders above ₹${env.HIGH_VALUE_THRESHOLD_INR} require explicit high-value confirmation.`,
        400
      );
    }

    const orderNumber = `TWG-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    const address = user.deliveryAddress?.trim() || `${user.city} (city-level delivery area)`;

    const order = await tx.order.create({
      data: {
        orderNumber,
        userId: user.id,
        restaurantId: cart.restaurant.id,
        status: "PLACED",
        subtotal: confirmation.subtotal,
        deliveryFee: confirmation.deliveryFee,
        tax: confirmation.tax,
        total: confirmation.total,
        etaMinutes: confirmation.etaMinutes,
        deliveryAddress: address,
        dietAtOrder: user.diet,
        allergensAtOrder: user.allergens,
        items: {
          create: cart.items.map((i) => ({
            dishId: i.dish.id,
            dishName: i.dish.name,
            unitPrice: i.dish.price,
            quantity: i.quantity,
          })),
        },
      },
      include: {
        restaurant: true,
        items: true,
      },
    });

    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    await tx.cart.update({ where: { id: cart.id }, data: { restaurantId: null } });

    return order;
  });

  return {
    orderId: createdOrder.id,
    orderNumber: createdOrder.orderNumber,
    status: createdOrder.status,
    restaurant: {
      id: createdOrder.restaurant.id,
      name: createdOrder.restaurant.name,
      city: createdOrder.restaurant.city,
    },
    items: createdOrder.items,
    subtotal: createdOrder.subtotal,
    deliveryFee: createdOrder.deliveryFee,
    tax: createdOrder.tax,
    total: createdOrder.total,
    etaMinutes: createdOrder.etaMinutes,
    deliveryAddress: createdOrder.deliveryAddress,
    placedAt: createdOrder.placedAt.toISOString(),
  };
}

/**
 * Deterministic persisted order lifecycle simulator.
 * Advances active orders through PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
 * based on elapsed time, enforcing valid state transitions.
 */
async function syncSimulatedOrderStatus(orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return null;
  if (order.status === "CANCELLED" || order.status === "DELIVERED") {
    return order;
  }

  const elapsedSec = (Date.now() - order.placedAt.getTime()) / 1000;
  let targetStatus = "PLACED";
  if (elapsedSec >= Math.max(120, order.etaMinutes * 6)) {
    targetStatus = "DELIVERED";
  } else if (elapsedSec >= 60) {
    targetStatus = "OUT_FOR_DELIVERY";
  } else if (elapsedSec >= 30) {
    targetStatus = "PREPARING";
  } else if (elapsedSec >= 10) {
    targetStatus = "ACCEPTED";
  }

  const sequence = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
  const currentIdx = sequence.indexOf(order.status);
  const targetIdx = sequence.indexOf(targetStatus);

  if (currentIdx !== -1 && targetIdx > currentIdx) {
    let status = order.status;
    for (let idx = currentIdx + 1; idx <= targetIdx; idx++) {
      const next = sequence[idx];
      if (canTransitionOrderStatus(status, next)) {
        status = next;
      }
    }
    if (status !== order.status) {
      return prisma.order.update({
        where: { id: order.id },
        data: { status },
      });
    }
  }
  return order;
}

export async function advanceOrderStatusManually(userId: string, orderId: string, nextStatus: string) {
  const order = await prisma.order.findFirst({
    where: { OR: [{ id: orderId }, { orderNumber: orderId }], userId },
  });
  if (!order) {
    throw new CommerceError("ORDER_NOT_FOUND", `Order "${orderId}" was not found.`, 404);
  }
  if (!canTransitionOrderStatus(order.status, nextStatus)) {
    throw new CommerceError(
      "INVALID_STATUS_TRANSITION",
      `Cannot transition order from ${order.status} to ${nextStatus}.`,
      400
    );
  }
  return prisma.order.update({
    where: { id: order.id },
    data: { status: nextStatus },
    include: { restaurant: true, items: true },
  });
}

export async function trackOrder(user: AuthenticatedUserContext, orderIdOrNumber: string) {
  const existing = await prisma.order.findFirst({
    where: {
      OR: [{ id: orderIdOrNumber }, { orderNumber: orderIdOrNumber }],
    },
  });

  if (!existing) {
    throw new CommerceError("ORDER_NOT_FOUND", `Order "${orderIdOrNumber}" was not found.`, 404);
  }
  if (existing.userId !== user.id) {
    throw new CommerceError("FORBIDDEN", "You do not have permission to view this order.", 403);
  }

  await syncSimulatedOrderStatus(existing.id);

  const order = await prisma.order.findUniqueOrThrow({
    where: { id: existing.id },
    include: { restaurant: true, items: true },
  });

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    restaurant: {
      id: order.restaurant.id,
      name: order.restaurant.name,
      city: order.restaurant.city,
    },
    items: order.items,
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    tax: order.tax,
    total: order.total,
    etaMinutes: order.etaMinutes,
    deliveryAddress: order.deliveryAddress,
    placedAt: order.placedAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
    cancelReason: order.cancelReason,
  };
}

export async function listUserOrders(user: AuthenticatedUserContext) {
  const orders = await prisma.order.findMany({
    where: { userId: user.id },
    orderBy: { placedAt: "desc" },
    include: { restaurant: true, items: true },
  });

  for (const o of orders) {
    await syncSimulatedOrderStatus(o.id);
  }

  const refreshed = await prisma.order.findMany({
    where: { userId: user.id },
    orderBy: { placedAt: "desc" },
    include: { restaurant: true, items: true },
  });

  return refreshed.map((o) => ({
    orderId: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    restaurant: {
      id: o.restaurant.id,
      name: o.restaurant.name,
      city: o.restaurant.city,
    },
    items: o.items,
    subtotal: o.subtotal,
    deliveryFee: o.deliveryFee,
    tax: o.tax,
    total: o.total,
    etaMinutes: o.etaMinutes,
    deliveryAddress: o.deliveryAddress,
    placedAt: o.placedAt.toISOString(),
    cancelledAt: o.cancelledAt?.toISOString() ?? null,
  }));
}

export async function cancelOrder(
  user: AuthenticatedUserContext,
  orderIdOrNumber: string,
  reason?: string
) {
  const existing = await prisma.order.findFirst({
    where: {
      OR: [{ id: orderIdOrNumber }, { orderNumber: orderIdOrNumber }],
    },
  });

  if (!existing) {
    throw new CommerceError("ORDER_NOT_FOUND", `Order "${orderIdOrNumber}" was not found.`, 404);
  }
  if (existing.userId !== user.id) {
    throw new CommerceError("FORBIDDEN", "You do not have permission to cancel this order.", 403);
  }

  await syncSimulatedOrderStatus(existing.id);
  const current = await prisma.order.findUniqueOrThrow({ where: { id: existing.id } });

  if (!canTransitionOrderStatus(current.status, "CANCELLED")) {
    throw new CommerceError(
      "CANCELLATION_NOT_ALLOWED",
      `Order ${current.orderNumber} is currently "${current.status}" and can no longer be cancelled. Cancellation is only permitted during PLACED or ACCEPTED stages.`,
      400
    );
  }

  const updated = await prisma.order.update({
    where: { id: current.id },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      cancelReason: reason?.trim() || "Cancelled by user",
    },
    include: { restaurant: true, items: true },
  });

  return {
    orderId: updated.id,
    orderNumber: updated.orderNumber,
    status: updated.status,
    cancelledAt: updated.cancelledAt?.toISOString() ?? null,
    cancelReason: updated.cancelReason,
  };
}
