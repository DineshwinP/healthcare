import type { GeoCoordinates, MapsRoutingPort, RouteETAResult } from '@aarogyatwin/contracts';

const LANDMARK_COORDS: Record<string, GeoCoordinates> = {
  'banjara hills': { lat: 17.4156, lon: 78.4347 },
  'jubilee hills': { lat: 17.4319, lon: 78.4071 },
  'charminar': { lat: 17.3616, lon: 78.4747 },
  'secunderabad': { lat: 17.4399, lon: 78.4983 },
  'hitech city': { lat: 17.4435, lon: 78.3772 },
};

function haversineMeters(a: GeoCoordinates, b: GeoCoordinates): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371_000;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s1 = Math.sin(dLat / 2) ** 2;
  const s2 = Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(s1 + s2)));
}

export class MockMapsAdapter implements MapsRoutingPort {
  public failGeocode = false;
  public failRouting = false;
  public readonly sourceName: string;

  constructor(sourceName = 'mock_mappls_corridor') {
    this.sourceName = sourceName;
  }

  async geocode(landmark: string, _locale: string): Promise<GeoCoordinates | null> {
    if (this.failGeocode) {
      return null;
    }
    const lower = landmark.toLowerCase();
    for (const [key, coords] of Object.entries(LANDMARK_COORDS)) {
      if (lower.includes(key)) {
        return coords;
      }
    }
    return { lat: 17.385, lon: 78.4867 };
  }

  async routeETA(origin: GeoCoordinates, dest: GeoCoordinates): Promise<RouteETAResult | null> {
    if (this.failRouting) {
      return null;
    }
    const straight = haversineMeters(origin, dest);
    const roadMeters = Math.round(straight * 1.25);
    const avgSpeedMps = 8.33; // ~30 km/h urban pilot corridor
    return {
      distance_m: roadMeters,
      eta_s: Math.max(60, Math.round(roadMeters / avgSpeedMps)),
      source: this.sourceName,
      as_of: new Date().toISOString(),
    };
  }
}
