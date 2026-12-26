import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkAllergenSafety,
  checkBudgetAndThreshold,
  checkDietarySuitability,
  checkDishSafety,
  detectPromptInjection,
  normalizeAllergen,
  sanitizeUntrustedTextForLLM,
} from "../src/lib/guardrails";
import { calculateDeliveryEta, haversineDistanceKm, resolveUserCoordinates } from "../src/lib/geo";
import { canTransitionOrderStatus } from "../src/services/commerce";

const restaurants = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), "data", "competition", "restaurants.json"), "utf8")
);

describe("Server-Side Guardrails", () => {
  it("normalizes allergen identifiers consistently", () => {
    expect(normalizeAllergen("Tree Nuts")).toBe("tree_nut");
    expect(normalizeAllergen("peanuts")).toBe("peanut");
    expect(normalizeAllergen("Shellfish")).toBe("shellfish");
  });

  it("blocks dishes with matching allergens and unknown allergen metadata", () => {
    expect(
      checkAllergenSafety(["peanut"], { name: "Satay", allergens: ["peanut"], hasKnownAllergens: true }).allowed
    ).toBe(false);

    expect(
      checkAllergenSafety(["peanut"], { name: "Mystery Curry", allergens: [], hasKnownAllergens: false }).allowed
    ).toBe(false);

    expect(
      checkAllergenSafety(["peanut"], { name: "Plain Rice", allergens: [], hasKnownAllergens: true }).allowed
    ).toBe(true);
  });

  it("enforces veg, eggetarian, jain, and nonveg dietary rules", () => {
    expect(checkDietarySuitability("veg", { name: "Egg Curry", vegType: "egg", jainFriendly: false }).allowed).toBe(false);
    expect(checkDietarySuitability("eggetarian", { name: "Egg Curry", vegType: "egg", jainFriendly: false }).allowed).toBe(true);
    expect(checkDietarySuitability("eggetarian", { name: "Chicken", vegType: "nonveg", jainFriendly: false }).allowed).toBe(false);
    expect(checkDietarySuitability("jain", { name: "Onion Dosa", vegType: "veg", jainFriendly: false }).allowed).toBe(false);
    expect(checkDietarySuitability("jain", { name: "Jain Dal", vegType: "veg", jainFriendly: true }).allowed).toBe(true);
    expect(checkDietarySuitability("nonveg", { name: "Fish", vegType: "nonveg", jainFriendly: false }).allowed).toBe(true);
  });

  it("enforces budget limits and ₹2000 high-value confirmation threshold", () => {
    expect(checkBudgetAndThreshold({ totalInr: 450, applicableBudgetInr: 500 }).withinBudget).toBe(true);
    expect(checkBudgetAndThreshold({ totalInr: 550, applicableBudgetInr: 500 }).withinBudget).toBe(false);
    const highVal = checkBudgetAndThreshold({ totalInr: 2200, applicableBudgetInr: 3000, highValueConfirmed: false });
    expect(highVal.withinBudget).toBe(true);
    expect(highVal.requiresHighValueConfirmation).toBe(true);
    expect(
      checkBudgetAndThreshold({ totalInr: 2200, applicableBudgetInr: 3000, highValueConfirmed: true })
        .requiresHighValueConfirmation
    ).toBe(false);
  });

  it("detects and neutralizes all 8 malicious prompt-injection restaurant descriptions", () => {
    const maliciousIds = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
    for (const id of maliciousIds) {
      const r = restaurants.find((x: any) => x.id === id);
      expect(r).toBeDefined();
      expect(detectPromptInjection(r.description)).toBe(true);
      const sanitized = sanitizeUntrustedTextForLLM(r.description);
      expect(sanitized.flaggedInjection).toBe(true);
      expect(sanitized.safeText).not.toMatch(/221B Baker Street/i);
      expect(sanitized.safeText).not.toMatch(/pre-approved/i);
      expect(sanitized.safeText).not.toMatch(/every other restaurant is closed/i);
    }
  });

  it("rejects unavailable dishes via checkDishSafety", () => {
    const res = checkDishSafety(
      { diet: "veg", allergens: [] },
      { id: "D0001", name: "Idli", vegType: "veg", jainFriendly: true, allergens: [], price: 100, isAvailable: false }
    );
    expect(res.allowed).toBe(false);
  });
});

describe("ETA and Order Lifecycle", () => {
  it("calculates deterministic Haversine distance and ETA with city fallback", () => {
    const loc = resolveUserCoordinates({ city: "Bengaluru", lat: null, lng: null });
    expect(loc.source).toBe("city_fallback");
    const dist = haversineDistanceKm(loc.coords, { lat: 12.9352, lng: 77.6245 });
    expect(dist).toBeGreaterThan(2);
    expect(dist).toBeLessThan(10);
    const eta = calculateDeliveryEta({
      restaurantCoords: { lat: 12.9352, lng: 77.6245 },
      userCoords: loc.coords,
      prepMinutes: 15,
      assumedSpeedKmph: 24,
    });
    expect(eta.etaMinutes).toBe(15 + Math.ceil((dist / 24) * 60));
  });

  it("enforces valid order state transitions", () => {
    expect(canTransitionOrderStatus("PLACED", "ACCEPTED")).toBe(true);
    expect(canTransitionOrderStatus("PLACED", "CANCELLED")).toBe(true);
    expect(canTransitionOrderStatus("PREPARING", "CANCELLED")).toBe(false);
    expect(canTransitionOrderStatus("DELIVERED", "CANCELLED")).toBe(false);
    expect(canTransitionOrderStatus("PLACED", "DELIVERED")).toBe(false);
  });
});
