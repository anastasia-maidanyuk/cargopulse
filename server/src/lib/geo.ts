export interface GeoPoint {
  latitude: number;
  longitude: number;
}

const EARTH_RADIUS_KM = 6371.0088;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance between two points (haversine formula), km. */
export function haversineKm(a: GeoPoint, b: GeoPoint) {
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Round trip: depot -> points in the given order -> depot, km rounded to 0.01. */
export function roundTripKm(depot: GeoPoint, points: GeoPoint[]) {
  if (points.length === 0) return 0;
  const path = [depot, ...points, depot];
  let total = 0;
  for (let i = 1; i < path.length; i++) total += haversineKm(path[i - 1], path[i]);
  return Math.round(total * 100) / 100;
}
