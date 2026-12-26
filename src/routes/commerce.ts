import { Router } from "express";
import { z } from "zod";
import { requireAuth, resolveUserFromBearer, type AuthenticatedRequest } from "../lib/auth";
import {
  addToCart,
  advanceOrderStatusManually,
  cancelOrder,
  clearCart,
  CommerceError,
  getRestaurantMenu,
  listUserOrders,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  viewCart,
  type AuthenticatedUserContext,
} from "../services/commerce";

export const commerceRouter = Router();

function handleError(res: any, err: unknown) {
  if (err instanceof CommerceError) {
    res.status(err.statusCode).json({
      error: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
    return;
  }
  console.error("Commerce route error:", err);
  res.status(500).json({ error: "INTERNAL_ERROR", message: "An unexpected error occurred." });
}

function guestContext(city?: string, diet?: string): AuthenticatedUserContext {
  const validDiet =
    diet === "veg" || diet === "jain" || diet === "eggetarian" || diet === "nonveg"
      ? diet
      : "nonveg";
  return {
    id: "guest",
    email: "guest@twiggy.local",
    name: "Guest",
    isEval: false,
    deliveryAddress: null,
    city: city?.trim() || "Bengaluru",
    lat: null,
    lng: null,
    diet: validDiet,
    allergens: [],
    defaultBudget: 5000,
  };
}

commerceRouter.get("/restaurants", async (req, res) => {
  try {
    const authUser = await resolveUserFromBearer(req.headers.authorization);
    const ctx = authUser ?? guestContext(req.query.city as string | undefined, req.query.diet as string | undefined);
    const result = await searchRestaurants(ctx, {
      city: req.query.city as string | undefined,
      cuisine: req.query.cuisine as string | undefined,
      query: req.query.q as string | undefined,
      maxPriceBand: req.query.maxPriceBand ? Number(req.query.maxPriceBand) : undefined,
      minRating: req.query.minRating ? Number(req.query.minRating) : undefined,
      maxEtaMinutes: req.query.maxEta ? Number(req.query.maxEta) : undefined,
      maxBudget: req.query.maxBudget ? Number(req.query.maxBudget) : undefined,
      onlyOpen: req.query.onlyOpen === "false" ? false : true,
      limit: req.query.limit ? Number(req.query.limit) : 25,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.get("/restaurants/:id/menu", async (req, res) => {
  try {
    const authUser = await resolveUserFromBearer(req.headers.authorization);
    const ctx = authUser ?? guestContext();
    const result = await getRestaurantMenu(ctx, req.params.id, {
      onlyCompatible: req.query.onlyCompatible === "true",
      maxPrice: req.query.maxPrice ? Number(req.query.maxPrice) : undefined,
      minSpice: req.query.minSpice ? Number(req.query.minSpice) : undefined,
      maxSpice: req.query.maxSpice ? Number(req.query.maxSpice) : undefined,
      query: req.query.q as string | undefined,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.get("/cart", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await viewCart(req.user!));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.post("/cart/items", requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    dishId: z.string().min(1),
    quantity: z.number().int().min(1).max(20).default(1),
    replaceCart: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    return;
  }
  try {
    res.json(await addToCart(req.user!, parsed.data));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.patch("/cart/items/:dishId", requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({ quantity: z.number().int().min(0).max(20) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    return;
  }
  try {
    res.json(await updateCartItemQuantity(req.user!, { dishId: req.params.dishId, quantity: parsed.data.quantity }));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.delete("/cart/items/:dishId", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await updateCartItemQuantity(req.user!, { dishId: req.params.dishId, quantity: 0 }));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.delete("/cart", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await clearCart(req.user!));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.post("/orders/preview", requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    budgetOverride: z.number().int().positive().optional(),
    highValueConfirmed: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    return;
  }
  try {
    res.json(await previewOrder(req.user!, parsed.data));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.post("/orders", requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    confirmationId: z.string().min(1),
    highValueConfirmed: z.boolean().optional(),
    budgetApprovedTotal: z.number().int().positive().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    return;
  }
  try {
    const order = await placeOrder(req.user!, parsed.data);
    res.status(201).json(order);
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.get("/orders", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ orders: await listUserOrders(req.user!) });
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.get("/orders/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json(await trackOrder(req.user!, req.params.id));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.post("/orders/:id/cancel", requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({ reason: z.string().max(300).optional() });
  const parsed = schema.safeParse(req.body ?? {});
  try {
    res.json(await cancelOrder(req.user!, req.params.id, parsed.success ? parsed.data.reason : undefined));
  } catch (err) {
    handleError(res, err);
  }
});

commerceRouter.post("/orders/:id/advance", requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    status: z.enum(["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    return;
  }
  try {
    res.json(await advanceOrderStatusManually(req.user!.id, req.params.id, parsed.data.status));
  } catch (err) {
    handleError(res, err);
  }
});
