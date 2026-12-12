/**
 * The five neutral colours a label may NOT use.
 *
 * A block or an event without a label is drawn in a neutral colour — graphite
 * for a plain block, graphite-blue for an event — so the interface can say
 * "this item has no colour of its own" without also having to say "…or its
 * label happens to be grey". Everything below is measured against those
 * neutrals: a colour that lands near one of them would blur that distinction,
 * so it is refused when a label is created or edited.
 *
 * The neutral palette itself (graphite → ash, warm → cold) is what unlabelled
 * items wear. `UNLABELED_COLOR` is the block's; `UNLABELED_EVENT_COLOR` is the
 * event's.
 */

/** The neutral palette: five simple, calm colours. */
export const FIVE_NEUTRAL_COLORS = ['#374151', '#4B5563', '#6B7280', '#78716C', '#64748B'] as const;

/** A block with no label. */
export const UNLABELED_COLOR = '#6B7280';
/** An event with no label — set apart from a block by a cooler hue. */
export const UNLABELED_EVENT_COLOR = '#64748B';

/**
 * How close a colour may come to the neutral palette before it is refused.
 *
 * In RGB distance terms 60 is roughly a tenth of the cube's diagonal: a light
 * grey, a blue-grey and a warm taupe all land inside it, while a clearly tinted
 * colour (a blue, a red, a mustard) does not.
 */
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

function distance(a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }): number {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}

/** Which neutral is `color` indistinguishable from, if any. */
export function reservedNeutral(color: string | null | undefined): string | null {
  if (!color) return null;
  const value = toRgb(color);
  if (!value) return null;
  for (const neutral of FIVE_NEUTRAL_COLORS) {
    const candidate = toRgb(neutral);
    if (candidate && distance(value, candidate) < NEUTRAL_DISTANCE) return neutral;
  }
  return null;
}

/** Why a label colour is refused, or null when it is allowed. */
export function labelColorProblem(color: string | null | undefined): string | null {
  if (!color) return null;
  if (!toRgb(color)) return 'invalid';
  if (reservedNeutral(color)) return 'reserved_neutral';
  return null;
}

/** A colour a label is offered: neutral, readable, and clearly tinted. */
export const LABEL_PRESET_COLORS = [
  '#2563EB',
  '#0D9488',
  '#B45309',
  '#7C3AED',
  '#DB2777',
] as const;
