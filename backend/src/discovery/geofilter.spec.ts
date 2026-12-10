import {
  haversineDistance,
  minDistance,
  geofilter,
  type UserLocation,
} from './geofilter';

describe('geofilter', () => {
  describe('haversineDistance', () => {
    it('returns 0 for the same point', () => {
      const d = haversineDistance(
        { lat: 35.7, lon: 51.4 },
        { lat: 35.7, lon: 51.4 },
      );
      expect(d).toBeCloseTo(0, 5);
    });

    it('computes a known distance correctly (Tehran to Isfahan ≈ 340km)', () => {
      const tehran = { lat: 35.6892, lon: 51.389 };
      const isfahan = { lat: 32.6539, lon: 51.666 };
      const d = haversineDistance(tehran, isfahan);
      expect(d).toBeGreaterThan(330);
      expect(d).toBeLessThan(350);
    });

    it('is symmetric: dist(a,b) === dist(b,a)', () => {
      const a = { lat: 35.7, lon: 51.4 };
      const b = { lat: 36.0, lon: 51.0 };
      expect(haversineDistance(a, b)).toBeCloseTo(
        haversineDistance(b, a),
        10,
      );
    });

    it('handles antipodal points (max distance ≈ 20015km)', () => {
      const north = { lat: 90, lon: 0 };
      const south = { lat: -90, lon: 0 };
      const d = haversineDistance(north, south);
      // Half the Earth's circumference
      expect(d).toBeGreaterThan(19900);
      expect(d).toBeLessThan(20100);
    });
  });

  describe('minDistance', () => {
    it('returns Infinity when the event has no coordinates', () => {
      const d = minDistance(null, [
        { lat: 35.7, lon: 51.4 },
      ]);
      expect(d).toBe(Infinity);
    });

    it('returns Infinity when there are no user locations', () => {
      const d = minDistance(
        { lat: 35.7, lon: 51.4 },
        [],
      );
      expect(d).toBe(Infinity);
    });

    it('returns the distance to the single location', () => {
      const d = minDistance(
        { lat: 35.7, lon: 51.4 },
        [{ lat: 35.8, lon: 51.5 }],
      );
      expect(d).toBeGreaterThan(0);
      expect(d).toBeLessThan(20); // within Tehran
    });

    it('returns the minimum distance across multiple locations', () => {
      const d = minDistance(
        { lat: 35.7, lon: 51.4 }, // event near home
        [
          { lat: 35.8, lon: 51.5, label: 'home' }, // ~12km
          { lat: 36.0, lon: 51.0, label: 'work' }, // ~40km
        ],
      );
      // Should be the distance to home, not work
      expect(d).toBeLessThan(15);
    });
  });

  describe('geofilter', () => {
    const events = [
      { id: '1', location_lat: 35.7, location_lon: 51.4 }, // near home
      { id: '2', location_lat: 35.8, location_lon: 51.5 }, // ~12km
      { id: '3', location_lat: 36.0, location_lon: 51.0 }, // ~40km
      { id: '4', location_lat: null, location_lon: null }, // no coords
    ];

    const userLocations: UserLocation[] = [
      { lat: 35.7, lon: 51.4, label: 'home' },
    ];

    it('keeps events within maxDistanceKm', () => {
      const result = geofilter(events, userLocations, 20);
      expect(result).toHaveLength(2); // events 1 and 2
      expect(result.map((e) => e.id)).toEqual(['1', '2']);
    });

    it('removes events beyond maxDistanceKm', () => {
      const result = geofilter(events, userLocations, 5);
      expect(result).toHaveLength(1); // only event 1
      expect(result[0].id).toBe('1');
    });

    it('removes events with no coordinates', () => {
      const result = geofilter(events, userLocations, 100);
      // event 4 has no coords → distance = Infinity → filtered out
      expect(result.find((e) => e.id === '4')).toBeUndefined();
    });

    it('attaches distance_km to each surviving event', () => {
      const result = geofilter(events, userLocations, 20);
      expect(result[0].distance_km).toBeCloseTo(0, 5); // event 1 at home
      expect(result[1].distance_km).toBeGreaterThan(10); // event 2 ~12km
      expect(result[1].distance_km).toBeLessThan(15);
    });

    it('keeps an event that sits exactly at the user location, even with a tiny radius', () => {
      // distance 0 <= 0.1 km: a radius never excludes the point it is centred on.
      const result = geofilter(events, userLocations, 0.1);
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('1');
    });

    it('returns an empty array when there are no user locations', () => {
      const result = geofilter(events, [], 100);
      expect(result).toHaveLength(0);
    });

    it('returns an empty array when there are no events', () => {
      const result = geofilter([], userLocations, 100);
      expect(result).toHaveLength(0);
    });

    it('uses the nearest of multiple user locations', () => {
      const multiLocations: UserLocation[] = [
        { lat: 35.8, lon: 51.5, label: 'home' },
        { lat: 36.0, lon: 51.0, label: 'work' },
      ];
      // event 3 is near work (36.0, 51.0)
      const result = geofilter(
        [events[2]], // event 3
        multiLocations,
        5, // 5km from either location
      );
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('3');
      expect(result[0].distance_km).toBeLessThan(5);
    });
  });
});
