import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_BASE_URL: z.string().default("http://localhost:3000"),
  DATABASE_URL: z.string().default("postgresql://postgres:postgres@localhost:5432/twiggy_genie?schema=public"),
  JWT_SECRET: z.string().min(8).default("twiggy-genie-dev-secret-change-in-prod"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  CONFIRMATION_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  ASSUMED_RIDER_SPEED_KMPH: z.coerce.number().positive().default(24),
  DELIVERY_FEE_INR: z.coerce.number().int().nonnegative().default(29),
  TAX_RATE: z.coerce.number().nonnegative().default(0.05),
  HIGH_VALUE_THRESHOLD_INR: z.coerce.number().int().positive().default(2000),
  LLM_PROVIDER: z.enum(["openai", "gemini", "anthropic", "deterministic-fallback"]).default("openai"),
  LLM_API_KEY: z.string().optional().default(""),
  LLM_MODEL: z.string().default("gpt-4o-mini"),
  LLM_BASE_URL: z.string().optional().default(""),
});

export const env = envSchema.parse(process.env);
