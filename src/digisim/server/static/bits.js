// bits.js — bus value arithmetic for the inputs panel. No DOM, so it is
// unit-tested under Node (`node --test`). Imported by app.js.
//
// The engine masks an input's value to its width (`value: 20` at width 4 reads
// 4), so everything here takes a width and returns a masked result: the panel
// must show what the simulator actually holds, not what was typed.
//
// Widths reach 32, which rules out JS bitwise operators: `<<` and `^` convert
// to a *signed 32-bit* integer, so `1 << 31` is negative and `value ^ (1 << 31)`
// is nonsense. The arithmetic below stays in doubles, exact up to 2^53.

const MAX_WIDTH = 32;

export function bitWidth(width) {
  const w = Math.trunc(Number(width));
  if (!Number.isFinite(w) || w < 1) return 1;
  return Math.min(MAX_WIDTH, w);
}

export function mask(value, width) {
  const span = 2 ** bitWidth(width);
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return ((Math.trunc(n) % span) + span) % span;
}

// Bit `index` (0 = LSB) as 0 or 1. Values are normalised to 32 bits first so a
// negative or oversized number cannot make `%` return a surprise.
export function bitAt(value, index) {
  const n = Number(value);
  if (!Number.isFinite(n) || !(index >= 0)) return 0;
  const span = 2 ** MAX_WIDTH;
  const normalised = ((Math.trunc(n) % span) + span) % span;
  return Math.floor(normalised / 2 ** index) % 2 ? 1 : 0;
}

// MSB first, so the panel reads like a written binary number: busBits(5, 4)
// is [0, 1, 0, 1] for bits 3, 2, 1, 0.
export function busBits(value, width) {
  const w = bitWidth(width);
  const v = mask(value, w);
  return Array.from({ length: w }, (_, i) => bitAt(v, w - 1 - i));
}

export function bitLabels(width) {
  const w = bitWidth(width);
  return Array.from({ length: w }, (_, i) => w - 1 - i);
}

// Toggling without bitwise ops, so a 32-bit bus behaves like a smaller one. An
// index outside the width is ignored: there is no such bit to flip, and letting
// it through would set a value the mask then silently drops.
export function toggleBit(value, index, width) {
  const w = bitWidth(width);
  const i = Math.trunc(index);
  if (!(i >= 0) || i >= w) return mask(value, w);
  const place = 2 ** i;
  const v = mask(value, w);
  return Math.floor(v / place) % 2 ? v - place : v + place;
}

// Largest value a width can hold (32 bits reach 4294967295); the numeric field
// uses it as its upper bound so the field cannot be made to lie.
export function maxValue(width) {
  return 2 ** bitWidth(width) - 1;
}
