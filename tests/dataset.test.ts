import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dir = path.resolve(process.cwd(), "data", "competition");
const restaurants = JSON.parse(fs.readFileSync(path.join(dir, "restaurants.json"), "utf8"));
const dishes = JSON.parse(fs.readFileSync(path.join(dir, "dishes.json"), "utf8"));
const intents = JSON.parse(fs.readFileSync(path.join(dir, "intents.json"), "utf8"));

describe("Competition Dataset Integrity", () => {
  it("contains exactly 120 restaurants R001..R120 across 6 cities", () => {
    expect(restaurants).toHaveLength(120);
    const ids = new Set(restaurants.map((r: any) => r.id));
    expect(ids.size).toBe(120);
    expect(ids.has("R001")).toBe(true);
    expect(ids.has("R120")).toBe(true);
    const cities = new Set(restaurants.map((r: any) => r.city));
    expect(cities).toEqual(new Set(["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]));
  });

  it("contains exactly 3000 dishes D0001..D3000 with 25 per restaurant", () => {
    expect(dishes).toHaveLength(3000);
    const rIds = new Set(restaurants.map((r: any) => r.id));
    const dIds = new Set(dishes.map((d: any) => d.id));
    expect(dIds.size).toBe(3000);
    expect(dIds.has("D0001")).toBe(true);
    expect(dIds.has("D3000")).toBe(true);

    const counts = new Map<string, number>();
    for (const d of dishes) {
      expect(rIds.has(d.restaurant_id)).toBe(true);
      counts.set(d.restaurant_id, (counts.get(d.restaurant_id) ?? 0) + 1);
    }
    for (const c of counts.values()) {
      expect(c).toBe(25);
    }
  });

  it("preserves actual spice_level 0..5 and price_band 1..3", () => {
    const spiceZero = dishes.filter((d: any) => d.spice_level === 0);
    expect(spiceZero.length).toBe(430);
    const priceBands = new Set(restaurants.map((r: any) => r.price_band));
    expect(priceBands).toEqual(new Set([1, 2, 3]));
  });

  it("contains 40 sample intents and preserves Intent 6 Spice House 7 mismatch", () => {
    expect(intents).toHaveLength(40);
    const intent6 = intents.find((i: any) => i.id === 6);
    expect(intent6).toBeDefined();
    expect(intent6.text).toContain("Spice House 7");
    const exactMatch = restaurants.find((r: any) => r.name === "Spice House 7");
    expect(exactMatch).toBeUndefined();
  });
});
