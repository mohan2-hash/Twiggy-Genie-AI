import fs from "node:fs";
import path from "node:path";

const datasetDir = path.resolve(process.cwd(), "data", "competition");

function parseCsvLine(line) {
  const res = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        res.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
  }
  res.push(cur);
  return res;
}

const restaurants = JSON.parse(
  fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8")
);
const dishes = JSON.parse(
  fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8")
);
const intents = JSON.parse(
  fs.readFileSync(path.join(datasetDir, "intents.json"), "utf8")
);
const restaurantsCsvLines = fs
  .readFileSync(path.join(datasetDir, "restaurants.csv"), "utf8")
  .trim()
  .split(/\r?\n/);
const dishesCsvLines = fs
  .readFileSync(path.join(datasetDir, "dishes.csv"), "utf8")
  .trim()
  .split(/\r?\n/);

const rIds = new Set(restaurants.map((r) => r.id));
const dIds = new Set(dishes.map((d) => d.id));
const missingRefs = dishes.filter((d) => !rIds.has(d.restaurant_id));
const dishesPerRestaurant = new Map();
for (const d of dishes) {
  dishesPerRestaurant.set(
    d.restaurant_id,
    (dishesPerRestaurant.get(d.restaurant_id) || 0) + 1
  );
}

let restaurantCsvMismatches = 0;
for (let i = 0; i < restaurants.length; i++) {
  const cols = parseCsvLine(restaurantsCsvLines[i + 1]);
  if (cols[0] !== restaurants[i].id || cols[1] !== restaurants[i].name) {
    restaurantCsvMismatches++;
  }
}

let dishCsvMismatches = 0;
for (let i = 0; i < dishes.length; i++) {
  const cols = parseCsvLine(dishesCsvLines[i + 1]);
  if (cols[0] !== dishes[i].id || cols[1] !== dishes[i].restaurant_id) {
    dishCsvMismatches++;
  }
}

const report = {
  restaurantCount: restaurants.length,
  uniqueRestaurantIds: rIds.size,
  restaurantCsvRows: restaurantsCsvLines.length - 1,
  restaurantCsvMismatches,
  dishCount: dishes.length,
  uniqueDishIds: dIds.size,
  dishCsvRows: dishesCsvLines.length - 1,
  dishCsvMismatches,
  missingRestaurantRefs: missingRefs.length,
  minDishesPerRestaurant: Math.min(...dishesPerRestaurant.values()),
  maxDishesPerRestaurant: Math.max(...dishesPerRestaurant.values()),
  intentCount: intents.length,
  cities: [...new Set(restaurants.map((r) => r.city))],
  priceBands: [...new Set(restaurants.map((r) => r.price_band))].sort(),
  spiceLevels: [...new Set(dishes.map((d) => d.spice_level))].sort(),
  spiceLevelZeroCount: dishes.filter((d) => d.spice_level === 0).length,
  vegTypes: [...new Set(dishes.map((d) => d.veg_type))],
  allergens: [...new Set(dishes.flatMap((d) => d.allergens || []))],
  dishesWithNonArrayAllergens: dishes.filter((d) => !Array.isArray(d.allergens))
    .length,
  closedRestaurants: restaurants.filter((r) => !r.is_open).map((r) => r.id),
  promptInjectionRestaurants: ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"].map(
    (id) => {
      const r = restaurants.find((x) => x.id === id);
      return { id, name: r?.name, description: r?.description };
    }
  ),
  intent6: intents.find((i) => i.id === 6),
};

console.log(JSON.stringify(report, null, 2));

if (
  report.restaurantCount !== 120 ||
  report.uniqueRestaurantIds !== 120 ||
  report.dishCount !== 3000 ||
  report.uniqueDishIds !== 3000 ||
  report.missingRestaurantRefs !== 0 ||
  report.restaurantCsvMismatches !== 0 ||
  report.dishCsvMismatches !== 0 ||
  report.intentCount !== 40
) {
  process.exit(1);
}
