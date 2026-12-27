import fs from "node:fs";
import path from "node:path";
import { prisma } from "./prisma";
import { normalizeAllergenList } from "../lib/guardrails";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens?: string[] | null;
  price: number;
  prep_minutes: number;
  rating: number;
}

export async function seedCompetitionDataset(datasetDir?: string, force = false) {
  if (!force) {
    const [existingR, existingD] = await Promise.all([
      prisma.restaurant.count(),
      prisma.dish.count(),
    ]);
    if (existingR === 120 && existingD === 3000) {
      return { restaurantsSeeded: 120, dishesSeeded: 3000, skipped: true };
    }
  }
  const dir = datasetDir ?? path.resolve(process.cwd(), "data", "competition");
  const restaurantsRaw: RawRestaurant[] = JSON.parse(
    fs.readFileSync(path.join(dir, "restaurants.json"), "utf8")
  );
  const dishesRaw: RawDish[] = JSON.parse(
    fs.readFileSync(path.join(dir, "dishes.json"), "utf8")
  );

  // Upsert all 120 restaurants idempotently preserving exact IDs R001..R120
  for (const r of restaurantsRaw) {
    await prisma.restaurant.upsert({
      where: { id: r.id },
      update: {
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: r.is_open,
        priceBand: r.price_band,
      },
      create: {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: r.is_open,
        priceBand: r.price_band,
      },
    });
  }

  // Upsert all 3,000 dishes idempotently in batches preserving exact IDs D0001..D3000
  const chunkSize = 100;
  for (let i = 0; i < dishesRaw.length; i += chunkSize) {
    const chunk = dishesRaw.slice(i, i + chunkSize);
    await prisma.$transaction(
      chunk.map((d) => {
        const hasKnownAllergens = Array.isArray(d.allergens);
        const normalizedAllergens = hasKnownAllergens
          ? normalizeAllergenList(d.allergens)
          : [];
        return prisma.dish.upsert({
          where: { id: d.id },
          update: {
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: normalizedAllergens,
            hasKnownAllergens,
            price: Math.round(d.price),
            prepMinutes: Math.round(d.prep_minutes),
            rating: d.rating,
            isAvailable: true,
          },
          create: {
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: normalizedAllergens,
            hasKnownAllergens,
            price: Math.round(d.price),
            prepMinutes: Math.round(d.prep_minutes),
            rating: d.rating,
            isAvailable: true,
          },
        });
      })
    );
  }

  return {
    restaurantsSeeded: restaurantsRaw.length,
    dishesSeeded: dishesRaw.length,
  };
}

if (require.main === module) {
  seedCompetitionDataset()
    .then(async (res) => {
      console.log("Seeded dataset:", res);
      await prisma.$disconnect();
    })
    .catch(async (err) => {
      console.error("Seed error:", err);
      await prisma.$disconnect();
      process.exit(1);
    });
}
