/**
 * Geofilter — Discovery Service §9.3.
 *
 * Pure functions: no DB, no clock, no side effects. Distance is the
 * Haversine great-circle distance in kilometres. The filter keeps only
 * events within maxDistanceKm of the nearest user location.
 */

export interface UserLocation {
  lat: number;
  lon: number;
  label?: string;
}

export interface GeoPoint {
  lat: number;
  lon: number;
}

/**
 * Great-circle distance between two points, in kilometres.
 * Uses the Haversine formula.
 */
export function haversineDistance(a: GeoPoint, b: GeoPoint): number {
  const R = 6371; // Earth radius in km
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const aHav =
    sinDLat * sinDLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinDLon * sinDLon;
  const c = 2 * Math.atan2(Math.sqrt(aHav), Math.sqrt(1 - aHav));
  return R * c;
}

/**
 * Returns the minimum distance from the event to any user location.
 * Returns Infinity if the event has no coordinates or no user locations.
 */
export function minDistance(
  event: GeoPoint | null,
  userLocations: UserLocation[],
): number {
  if (!event || userLocations.length === 0) return Infinity;
  let min = Infinity;
  for (const loc of userLocations) {
    const d = haversineDistance(event, loc);
    if (d < min) min = d;
  }
  return min;
}

/**
 * Filters events to those within maxDistanceKm of any user location.
 * Attaches `distance_km` to each surviving event's metadata.
 */
export function geofilter<
  T extends { location_lat: number | null; location_lon: number | null },
>(
  events: T[],
  userLocations: UserLocation[],
  maxDistanceKm: number,
): Array<T & { distance_km: number }> {
  return events
    .map((event) => {
      const hasCoords =
        event.location_lat !== null && event.location_lon !== null;
      const distance = hasCoords
        ? minDistance(
            { lat: event.location_lat!, lon: event.location_lon! },
            userLocations,
          )
        : Infinity;
      return { ...event, distance_km: distance };
    })
    .filter((e) => e.distance_km <= maxDistanceKm);
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}
