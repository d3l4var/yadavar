import { z } from 'zod';

/**
 * A timezone is only accepted if the runtime can actually format with it.
 *
 * F-002 (CAPABILITY_STATUS_REGISTRY_v1.0.md): every create/edit path that
 * stores a client-supplied timezone must validate it, not just the calendar.
 * An invalid zone persisted today silently degrades every daily/aggregate
 * read tomorrow (rank, planning, proactive, weather all fall back).
 *
 * Keep the message in sync with the calendar service validation
 * (`timezone must be a valid IANA timezone identifier`) — e2e asserts on
 * Zod messages for the auth/places/users paths.
 */
export const IanaTimezone = z
  .string()
  .max(50)
  .refine(
    (zone) => {
      try {
        new Intl.DateTimeFormat('en-GB', { timeZone: zone }).format(0);
        return true;
      } catch {
        return false;
      }
    },
    { message: 'timezone must be a valid IANA zone (e.g. Asia/Tehran)' },
  );
