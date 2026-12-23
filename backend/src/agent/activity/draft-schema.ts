import { z } from 'zod';

/**
 * The client-held draft of an unfinished one-line activity request.
 *
 * Shape only: the server recomputes `missing` with `missingFor` when it merges
 * the draft, so a stale list from an older client cannot smuggle anything in.
 */
export const ActivityDraftSchema = z.object({
  kind: z.enum(['task', 'event', 'note']),
  title: z.string().max(120),
  activity: z.enum(['meeting', 'call', 'errand', 'focus', 'exercise', 'personal']).nullable(),
  when: z.object({ start: z.string(), end: z.string(), all_day: z.boolean(), date: z.string() }).nullable(),
  where: z.string().max(200).nullable(),
  duration_minutes: z.number().nullable(),
});
