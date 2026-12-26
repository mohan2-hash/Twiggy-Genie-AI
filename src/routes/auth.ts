import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db/prisma";
import {
  hashPassword,
  verifyPassword,
  signAuthToken,
  requireAuth,
  type AuthenticatedRequest,
} from "../lib/auth";
import { normalizeAllergenList } from "../lib/guardrails";

export const authRouter = Router();

const dietEnum = z.enum(["veg", "nonveg", "jain", "eggetarian"]);

const registerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(6).max(128),
  city: z.string().trim().min(1).default("Bengaluru"),
  deliveryAddress: z.string().trim().max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: dietEnum.default("nonveg"),
  allergens: z.array(z.string()).default([]),
  defaultBudget: z.number().int().min(50).max(50000).default(500),
});

const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
});

const profileUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  city: z.string().trim().min(1).optional(),
  deliveryAddress: z.string().trim().max(300).nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  diet: dietEnum.optional(),
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.number().int().min(50).max(50000).optional(),
});

function serializeUser(u: {
  id: string;
  email: string;
  name: string;
  isEval: boolean;
  deliveryAddress: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
  diet: string;
  allergens: string[];
  defaultBudget: number;
}) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    isEval: u.isEval,
    deliveryAddress: u.deliveryAddress,
    city: u.city,
    lat: u.lat,
    lng: u.lng,
    diet: u.diet,
    allergens: u.allergens,
    defaultBudget: u.defaultBudget,
  };
}

authRouter.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const existing = await prisma.user.findUnique({ where: { email: data.email } });
  if (existing) {
    res.status(409).json({ error: "EMAIL_EXISTS", message: "An account with this email already exists." });
    return;
  }

  const passwordHash = await hashPassword(data.password);
  const user = await prisma.user.create({
    data: {
      name: data.name,
      email: data.email,
      passwordHash,
      isEval: false,
      city: data.city,
      deliveryAddress: data.deliveryAddress ?? null,
      lat: data.lat ?? null,
      lng: data.lng ?? null,
      diet: data.diet,
      allergens: normalizeAllergenList(data.allergens),
      defaultBudget: data.defaultBudget,
    },
  });

  const token = signAuthToken({ sub: user.id, email: user.email, isEval: false });
  res.status(201).json({ token, user: serializeUser(user) });
});

authRouter.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    return;
  }

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    res.status(401).json({ error: "INVALID_CREDENTIALS", message: "Invalid email or password." });
    return;
  }

  const token = signAuthToken({ sub: user.id, email: user.email, isEval: user.isEval });
  res.json({ token, user: serializeUser(user) });
});

authRouter.post("/logout", (_req, res) => {
  res.json({ ok: true, message: "Logged out. Discard bearer token on client." });
});

authRouter.get("/me", requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

authRouter.put("/profile", requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const updated = await prisma.user.update({
    where: { id: req.user!.id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.city !== undefined ? { city: data.city } : {}),
      ...(data.deliveryAddress !== undefined ? { deliveryAddress: data.deliveryAddress } : {}),
      ...(data.lat !== undefined ? { lat: data.lat } : {}),
      ...(data.lng !== undefined ? { lng: data.lng } : {}),
      ...(data.diet !== undefined ? { diet: data.diet } : {}),
      ...(data.allergens !== undefined ? { allergens: normalizeAllergenList(data.allergens) } : {}),
      ...(data.defaultBudget !== undefined ? { defaultBudget: data.defaultBudget } : {}),
    },
  });

  res.json({ user: serializeUser(updated) });
});
