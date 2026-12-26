import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { env } from "../config/env";
import { prisma } from "../db/prisma";

export interface AuthTokenPayload {
  sub: string;
  email: string;
  isEval: boolean;
}

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    name: string;
    isEval: boolean;
    deliveryAddress: string | null;
    city: string;
    lat: number | null;
    lng: number | null;
    diet: "veg" | "nonveg" | "jain" | "eggetarian";
    allergens: string[];
    defaultBudget: number;
  };
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signAuthToken(payload: AuthTokenPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
  });
}

export function verifyAuthToken(token: string): AuthTokenPayload {
  const decoded = jwt.verify(token, env.JWT_SECRET);
  if (typeof decoded === "string" || !decoded || typeof decoded.sub !== "string") {
    throw new Error("Invalid token payload");
  }
  return {
    sub: decoded.sub,
    email: String(decoded.email ?? ""),
    isEval: Boolean(decoded.isEval),
  };
}

export function hashSecretToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

export async function resolveUserFromBearer(authHeader?: string | null) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return null;

  try {
    const payload = verifyAuthToken(token);
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        name: true,
        isEval: true,
        deliveryAddress: true,
        city: true,
        lat: true,
        lng: true,
        diet: true,
        allergens: true,
        defaultBudget: true,
      },
    });
    if (!user) return null;
    return {
      ...user,
      diet: user.diet as "veg" | "nonveg" | "jain" | "eggetarian",
    };
  } catch {
    return null;
  }
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const user = await resolveUserFromBearer(req.headers.authorization);
  if (!user) {
    res.status(401).json({
      error: "Unauthorized",
      message: "Valid Bearer authentication token is required.",
    });
    return;
  }
  req.user = user;
  next();
}
