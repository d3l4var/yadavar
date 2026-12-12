/**
 * The five neutral colours that belong to *unlabelled* items.
 *
 * A block or an event without a label is drawn in one of these, which is how the
 * interface says "this item has no colour of its own". If a label could take the
 * same colour the distinction would disappear, so the label contract refuses
 * anything within `NEUTRAL_DISTANCE` of the palette.
 *
 * The frontend mirrors this list in `frontend/src/lib/palette.ts`; the API is the
 * authority, the UI only explains the refusal before it happens.
 */

export const NEUTRAL_COLORS = ['#374151', '#4B5563', '#6B7280', '#78716C', '#64748B'] as const;

/** RGB distance below which a colour counts as one of the neutrals. */
const NEUTRAL_DISTANCE = 60;

function toRgb(input: string): { r: number; g: number; b: number } | null {
  const value = input.trim();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const d = hex[1];
    if (d.length === 3) {
      return { r: parseInt(d[0] + d[0], 16), g: parseInt(d[1] + d[1], 16), b: parseInt(d[2] + d[2], 16) };
    }
    return { r: parseInt(d.slice(0, 2), 16), g: parseInt(d.slice(2, 4), 16), b: parseInt(d.slice(4, 6), 16) };
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})/i.exec(value);
  return rgb ? { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) } : null;
}

/** The neutral `color` is indistinguishable from, or null. */
export function reservedNeutral(color: string | null | undefined): string | null {
  if (!color) return null;
  const value = toRgb(color);
  if (!value) return null;
  for (const neutral of NEUTRAL_COLORS) {
    const candidate = toRgb(neutral);
    if (!candidate) continue;
    const d = Math.sqrt((value.r - candidate.r) ** 2 + (value.g - candidate.g) ** 2 + (value.b - candidate.b) ** 2);
    if (d < NEUTRAL_DISTANCE) return neutral;
  }
  return null;
}

/** True when a label may use this colour. */
export function isLabelColorAllowed(color: string | null | undefined): boolean {
  if (!color) return true;
  return !!toRgb(color) && !reservedNeutral(color);
}
