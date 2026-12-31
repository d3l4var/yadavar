import { RegisterSchema } from '../../auth/auth.schemas';
import { SavePlaceSchema } from '../../places/places.service';
import { IanaTimezone } from './iana-timezone';

/**
 * F-002: the four create/edit paths that store a client-supplied timezone
 * (calendar create — service guard, user profile, registration, saved place)
 * must all reject an invalid IANA zone before it reaches the database.
 * Calendar keeps its service-level guard (`isValidTimeZone` in
 * calendar.service.createCalendar); the other three share this schema.
 */
describe('IanaTimezone (F-002 timezone entrypoints)', () => {
  const validZones = ['Asia/Tehran', 'UTC', 'America/Los_Angeles', 'Europe/Berlin', 'Etc/UTC'];
  const invalidZones = ['Not/AZone', '', 'Asia/Tehran ', 'FOO', 'Mars/Olympus', 'GMT+3:30', 'میدان/تهران'];

  it.each(validZones)('accepts the IANA zone %s', (zone) => {
    expect(IanaTimezone.parse(zone)).toBe(zone);
  });

  it.each(invalidZones)('rejects %j with the documented message', (zone) => {
    expect(() => IanaTimezone.parse(zone)).toThrow('timezone must be a valid IANA zone (e.g. Asia/Tehran)');
  });

  it('rejects a zone identifier longer than the stored column width', () => {
    const longZone = 'Asia/'.padEnd(51, 'x');
    expect(() => IanaTimezone.parse(longZone)).toThrow();
    expect(IanaTimezone.safeParse('Asia/'.padEnd(50, 'x')).success).toBe(false); // still an unknown zone
    expect(IanaTimezone.safeParse('Asia/Tehran').success).toBe(true);
  });

  it('rejects a non-string timezone before the Intl probe runs', () => {
    expect(IanaTimezone.safeParse(3.5).success).toBe(false);
    expect(IanaTimezone.safeParse(null).success).toBe(false);
  });

  it('register keeps rejecting an invalid timezone (auth entrypoint)', () => {
    const result = RegisterSchema.safeParse({
      email: 'user@example.com',
      password: 'correct-horse',
      timezone: 'Not/AZone',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain('valid IANA zone');
    }
    // Absent stays optional — the service defaults it to Asia/Tehran.
    expect(
      RegisterSchema.parse({ email: 'user@example.com', password: 'correct-horse' }).timezone,
    ).toBeUndefined();
  });

  it('saved place keeps rejecting an invalid timezone (places entrypoint)', () => {
    const base = { name: 'Home', latitude: 35.7, longitude: 51.4 };
    expect(SavePlaceSchema.safeParse({ ...base, timezone: 'Mars/Olympus' }).success).toBe(false);
    expect(SavePlaceSchema.parse({ ...base, timezone: 'Europe/Berlin' }).timezone).toBe('Europe/Berlin');
    expect(SavePlaceSchema.parse(base).timezone).toBeUndefined();
  });
});
