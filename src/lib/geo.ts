import { env } from "../config/env";

export interface Coordinates {
  lat: number;
  lng: number;
}

/**
 * Deterministic city-level fallback coordinates (city center approximations)
 * used ONLY when a user (such as an evaluation-token user) provides a city
 * without explicit delivery lat/lng coordinates.
 * Never claimed to be the user's exact street address.
 */
export const CITY_FALLBACK_COORDS: Record<string, Coordinates> = {
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  bangalore: { lat: 12.9716, lng: 77.5946 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  delhi: { lat: 28.6139, lng: 77.209 },
  hyderabad: { lat: 17.385, lng: 78.4867 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  pune: { lat: 18.5204, lng: 73.8567 },
};

export function resolveUserCoordinates(user: {
  city: string;
  lat?: number | null;
  lng?: number | null;
}): { coords: Coordinates; source: "user_coordinates" | "city_fallback"; note: string } {
  if (typeof user.lat === "number" && typeof user.lng === "number" && Number.isFinite(user.lat) && Number.isFinite(user.lng)) {
    return {
      coords: { lat: user.lat, lng: user.lng },
      source: "user_coordinates",
      note: "Calculated from stored user delivery coordinates.",
    };
  }
  const key = user.city.trim().toLowerCase();
  const fallback = CITY_FALLBACK_COORDS[key] ?? CITY_FALLBACK_COORDS.bengaluru;
  return {
    coords: fallback,
    source: "city_fallback",
    note: `Estimated using deterministic city-level fallback for ${user.city} (exact user coordinates not provided).`,
  };
}

/**
 * Haversine great-circle distance in kilometers.
 */
export function haversineDistanceKm(a: Coordinates, b: Coordinates): number {
  const R = 6371; // Earth radius in km
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return R * c;
}

/**
 * Deterministic delivery ETA model:
 * travel_minutes = ceil(distance_km / assumed_speed_kmph * 60)
 * ETA = prep_minutes + travel_minutes
 */
export function calculateDeliveryEta(params: {
  restaurantCoords: Coordinates;
  userCoords: Coordinates;
  prepMinutes: number;
  assumedSpeedKmph?: number;
}): { distanceKm: number; travelMinutes: number; prepMinutes: number; etaMinutes: number } {
  const speed = params.assumedSpeedKmph ?? env.ASSUMED_RIDER_SPEED_KMPH;
  const distanceKm = haversineDistanceKm(params.restaurantCoords, params.userCoords);
  const travelMinutes = Math.max(1, Math.ceil((distanceKm / speed) * 60));
  const prepMinutes = Math.max(0, Math.round(params.prepMinutes));
  return {
    distanceKm: Number(distanceKm.toFixed(2)),
    travelMinutes,
    prepMinutes,
    etaMinutes: prepMinutes + travelMinutes,
  };
}
