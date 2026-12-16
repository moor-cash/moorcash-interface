/**
 * Icon slot sizes in px, named after the row they sit in. Icons are drawn bare (no tile), so each slot maps to the
 * glyph actually drawn, always a whole step of Solar's 24px grid so edges stay sharp.
 */
export type ChipSize = 24 | 28 | 32 | 40 | 48;

export const CHIP_GLYPH: Record<ChipSize, number> = { 24: 20, 28: 20, 32: 24, 40: 24, 48: 32 };
