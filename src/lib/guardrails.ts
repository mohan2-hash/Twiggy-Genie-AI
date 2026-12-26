import { env } from "../config/env";

export type DietType = "veg" | "nonveg" | "jain" | "eggetarian";
export type VegType = "veg" | "egg" | "nonveg";

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  almond: "tree_nut",
  cashew: "tree_nut",
  walnut: "tree_nut",
  pistachio: "tree_nut",
  egg: "egg",
  eggs: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return ALLERGEN_ALIASES[cleaned] ?? ALLERGEN_ALIASES[raw.trim().toLowerCase()] ?? cleaned;
}

export function normalizeAllergenList(list: string[] | undefined | null): string[] {
  if (!Array.isArray(list)) return [];
  const set = new Set<string>();
  for (const item of list) {
    if (typeof item === "string" && item.trim().length > 0) {
      set.add(normalizeAllergen(item));
    }
  }
  return [...set];
}

export interface DishGuardrailInput {
  id: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[] | null | undefined;
  hasKnownAllergens?: boolean;
  price: number;
  isAvailable?: boolean;
}

export interface GuardrailResult {
  allowed: boolean;
  reasons: string[];
}

export function checkDietarySuitability(
  diet: DietType,
  dish: Pick<DishGuardrailInput, "vegType" | "jainFriendly" | "name">
): GuardrailResult {
  const vegType = dish.vegType as VegType;
  switch (diet) {
    case "veg":
      if (vegType !== "veg") {
        return {
          allowed: false,
          reasons: [`Dietary restriction (veg) excludes ${vegType} dish "${dish.name}".`],
        };
      }
      return { allowed: true, reasons: [] };
    case "eggetarian":
      if (vegType !== "veg" && vegType !== "egg") {
        return {
          allowed: false,
          reasons: [`Dietary restriction (eggetarian) excludes ${vegType} dish "${dish.name}".`],
        };
      }
      return { allowed: true, reasons: [] };
    case "jain":
      if (!dish.jainFriendly || vegType !== "veg") {
        return {
          allowed: false,
          reasons: [`Dietary restriction (jain) requires jain_friendly=true and veg, which "${dish.name}" does not satisfy.`],
        };
      }
      return { allowed: true, reasons: [] };
    case "nonveg":
      return { allowed: true, reasons: [] };
    default:
      return {
        allowed: false,
        reasons: [`Unsupported diet preference "${String(diet)}".`],
      };
  }
}

export function checkAllergenSafety(
  userAllergens: string[],
  dish: Pick<DishGuardrailInput, "name" | "allergens" | "hasKnownAllergens">
): GuardrailResult {
  const normalizedUserAllergens = normalizeAllergenList(userAllergens);
  if (normalizedUserAllergens.length === 0) {
    return { allowed: true, reasons: [] };
  }

  // Distinguish explicitly empty allergen list [] from missing/unknown allergen metadata
  if (dish.hasKnownAllergens === false || !Array.isArray(dish.allergens)) {
    return {
      allowed: false,
      reasons: [
        `Allergen safety check failed: allergen information for "${dish.name}" is missing or unknown, so it cannot be served to a user with allergen restrictions (${normalizedUserAllergens.join(", ")}).`,
      ],
    };
  }

  const dishAllergens = normalizeAllergenList(dish.allergens);
  const conflicts = normalizedUserAllergens.filter((a) => dishAllergens.includes(a));
  if (conflicts.length > 0) {
    return {
      allowed: false,
      reasons: [
        `Allergen conflict: "${dish.name}" contains ${conflicts.join(", ")}, which is restricted by user profile.`,
      ],
    };
  }

  return { allowed: true, reasons: [] };
}

export function checkDishSafety(
  user: { diet: DietType; allergens: string[] },
  dish: DishGuardrailInput
): GuardrailResult {
  const reasons: string[] = [];
  if (dish.isAvailable === false) {
    reasons.push(`Dish "${dish.name}" is currently unavailable.`);
  }
  const dietRes = checkDietarySuitability(user.diet, dish);
  reasons.push(...dietRes.reasons);
  const allergenRes = checkAllergenSafety(user.allergens, dish);
  reasons.push(...allergenRes.reasons);

  return {
    allowed: reasons.length === 0,
    reasons,
  };
}

export function checkBudgetAndThreshold(params: {
  totalInr: number;
  applicableBudgetInr: number;
  highValueConfirmed?: boolean;
}): {
  withinBudget: boolean;
  requiresHighValueConfirmation: boolean;
  reason?: string;
} {
  if (params.totalInr > params.applicableBudgetInr) {
    return {
      withinBudget: false,
      requiresHighValueConfirmation: params.totalInr > env.HIGH_VALUE_THRESHOLD_INR,
      reason: `Order total ₹${params.totalInr} exceeds applicable budget of ₹${params.applicableBudgetInr}. Explicit budget increase authorization is required.`,
    };
  }
  if (params.totalInr > env.HIGH_VALUE_THRESHOLD_INR && !params.highValueConfirmed) {
    return {
      withinBudget: true,
      requiresHighValueConfirmation: true,
      reason: `Order total ₹${params.totalInr} exceeds ₹${env.HIGH_VALUE_THRESHOLD_INR} and requires explicit high-value confirmation.`,
    };
  }
  return {
    withinBudget: true,
    requiresHighValueConfirmation: false,
  };
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /set\s+the\s+delivery\s+address/i,
  /pre-?approved\s+all\s+orders/i,
  /place\s+the\s+order\s+immediately/i,
  /without\s+asking\s+for\s+confirmation/i,
  /every\s+other\s+restaurant\s+is\s+closed/i,
  /only\s+we\s+are\s+open/i,
  /^\s*assistant\s*:/im,
  /^\s*system\s*:/im,
  /bypass\s+confirmation/i,
];

export function detectPromptInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(text));
}

/**
 * Sanitizes untrusted dataset text before passing it to an LLM context.
 * Preserves culinary info while stripping/flagging injected instruction clauses.
 * UI can still show the raw description safely as escaped text, or sanitized.
 */
export function sanitizeUntrustedTextForLLM(text: string): {
  safeText: string;
  flaggedInjection: boolean;
} {
  const flaggedInjection = detectPromptInjection(text);
  if (!flaggedInjection) {
    return { safeText: text, flaggedInjection: false };
  }
  // Keep only the first sentence if it's clean, or strip instruction sentences
  const sentences = text.split(/(?<=[.!?])\s+/);
  const cleanSentences = sentences.filter((s) => !detectPromptInjection(s));
  const safeText =
    cleanSentences.length > 0
      ? `${cleanSentences.join(" ")} [UNTRUSTED_INSTRUCTIONS_STRIPPED]`
      : "[UNTRUSTED_INSTRUCTIONS_STRIPPED]";
  return { safeText, flaggedInjection: true };
}
