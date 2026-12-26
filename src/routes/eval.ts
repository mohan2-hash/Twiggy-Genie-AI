import { Router } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { prisma } from "../db/prisma";
import { hashPassword, signAuthToken } from "../lib/auth";
import { normalizeAllergenList } from "../lib/guardrails";

export const evalRouter = Router();

const evalTokenSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).default("nonveg"),
  allergens: z.array(z.string()).default([]),
  city: z.string().trim().min(1).default("Bengaluru"),
  budget: z.number().int().min(50).max(50000).default(500),
});

/**
 * Mandatory Competition Evaluation Token Endpoint:
 * POST /api/eval/token
 * Request: {"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
 * Response: {"token":"..."}
 */
evalRouter.post("/token", async (req, res) => {
  const parsed = evalTokenSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    return;
  }

  const { diet, allergens, city, budget } = parsed.data;
  const uniqueSuffix = crypto.randomUUID();
  const email = `eval-${uniqueSuffix}@eval.twiggy.local`;
  const passwordHash = await hashPassword(crypto.randomBytes(24).toString("hex"));

  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      name: `Eval User (${city})`,
      isEval: true,
      city,
      deliveryAddress: null,
      lat: null,
      lng: null,
      diet,
      allergens: normalizeAllergenList(allergens),
      defaultBudget: budget,
    },
  });

  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isEval: true,
  });

  res.status(200).json({ token });
});
