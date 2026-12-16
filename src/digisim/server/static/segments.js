// segments.js — seven-segment display geometry, shared by the canvas editor and
// the I/O Status panel. DOM-free.

export const SEGMENT_NAMES = ["a", "b", "c", "d", "e", "f", "g"];

// The two display parts: raw LEDs (needs a decoder) and built-in hex decoding.
export const RAW_DISPLAY = "seven_seg";
export const HEX_DISPLAY = "seven_seg_hex";
export const isDisplay = (type) => type === RAW_DISPLAY || type === HEX_DISPLAY;

export const DISPLAY_TAG = {
  [RAW_DISPLAY]: "NEEDS DECODER",
  [HEX_DISPLAY]: "AUTO DECODE",
};

export const DISPLAY_NOTE = {
  [RAW_DISPLAY]:
    "No decoding: each input lights one LED. Build a decoder to show numbers.",
  [HEX_DISPLAY]:
    "Built-in decoder: the 4-bit input is shown as a hex digit, 0–F.",
};

// Segments lit for each hex digit; must match HEX_SEGMENTS in core.py.
export const HEX_SEGMENTS = [
  "abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc",
  "abcdefg", "abcdfg", "abcefg", "cdefg", "adef", "bcdeg", "adefg", "aefg",
];

// Each segment as a line [x1, y1, x2, y2] in a 10 x 18 box: a on top, then
// clockwise to f, with g across the middle.
export const SEGMENT_LINES = {
  a: [2, 1, 8, 1],
  b: [9, 2, 9, 8],
  c: [9, 10, 9, 16],
  d: [2, 17, 8, 17],
  e: [1, 10, 1, 16],
  f: [1, 2, 1, 8],
  g: [2, 9, 8, 9],
};

// The decimal point, bottom right of the digit: centre x, y and radius.
export const DP_DOT = { x: 11.5, y: 17, r: 1 };

export const SEGMENT_BOX = { w: 13, h: 18 };
export const SEGMENT_ON = "#ff5252";
export const SEGMENT_OFF = "#3a2a2d";
