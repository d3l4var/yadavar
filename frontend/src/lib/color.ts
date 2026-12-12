import type { CSSProperties } from 'react';

/**
 * Colour helpers for user-chosen label colours.
 *
 * The palette lives in CSS custom properties, but a label colour comes from the
 * database — it cannot be a token. So it is applied as a *tint*: the surface and
 * border are the colour at low alpha and the text keeps an ink token. That is
 * what lets any colour (a pale yellow included) stay readable in both light and
 * dark mode, and what keeps the contrast gate green.
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})/i;

function clamp(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

/**
 * Parse `#rgb`, `#rrggbb`, `rgb()` or `rgba()` into channels.
 *
 * Anything else returns null: a label colour is user input, and an unparsable
 * value must fall back to the entry type's colour rather than reach the DOM as
 * an arbitrary CSS string.
 */
export function parseColor(input?: string | null): Rgb | null {
  if (!input) return null;
  const value = input.trim();

  const hex = HEX.exec(value);
  if (hex) {
    const digits = hex[1];
    if (digits.length === 3) {
      return {
        r: parseInt(digits[0] + digits[0], 16),
        g: parseInt(digits[1] + digits[1], 16),
        b: parseInt(digits[2] + digits[2], 16),
      };
    }
    return {
      r: parseInt(digits.slice(0, 2), 16),
      g: parseInt(digits.slice(2, 4), 16),
      b: parseInt(digits.slice(4, 6), 16),
    };
  }

  const rgb = RGB.exec(value);
  if (rgb) {
    return { r: clamp(Number(rgb[1])), g: clamp(Number(rgb[2])), b: clamp(Number(rgb[3])) };
  }

  return null;
}

/** The colour at `alpha`, as an `rgba()` string. Null when unparsable. */
export function tint(input: string | null | undefined, alpha: number): string | null {
  const rgb = parseColor(input);
  if (!rgb) return null;
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${a})`;
}

/** The colour at full strength — for bars and dots, never for text. */
export function solid(input: string | null | undefined): string | null {
  const rgb = parseColor(input);
  if (!rgb) return null;
  return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
}

/**
 * A tinted chip: surface + border at low alpha, plus a solid accent bar on the
 * inline-start edge so the colour is still identifiable when the tint is faint.
 *
 * `borderInlineStart` is logical, so the bar sits on the right in Persian and on
 * the left in English without a second rule.
 */
export function chipTint(input: string | null | undefined): CSSProperties | undefined {
  const surface = tint(input, 0.12);
  const border = tint(input, 0.34);
  const accent = solid(input);
  if (!surface || !border || !accent) return undefined;
  return {
    backgroundColor: surface,
    borderColor: border,
    borderInlineStartWidth: 3,
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: accent,
  };
}

/** A card's inline-start edge in the colour, for list rows that are not chips. */
export function edgeTint(input: string | null | undefined): CSSProperties | undefined {
  const accent = solid(input);
  if (!accent) return undefined;
  return {
    borderInlineStartWidth: 3,
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: accent,
  };
}

/** The first label that actually carries a colour — the one the user picked. */
export function labelColor(labels?: Array<{ color?: string | null }> | null): string | null {
  if (!labels?.length) return null;
  for (const label of labels) {
    if (label.color && parseColor(label.color)) return label.color;
  }
  return null;
}
