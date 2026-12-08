// session.js — autosave session format + validation. Pure (no DOM/
// localStorage) so it can be unit-tested under Node. Imported by app.js,
// which owns the localStorage read/write around these functions.

export const SESSION_KEY = "digisim-session";
export const SESSION_VERSION = 1;

// Serialize the current edit state to the stored string.
export function serializeSession(circuit, defStack) {
  return JSON.stringify({
    v: SESSION_VERSION,
    savedAt: Date.now(),
    circuit,
    defStack: [...(defStack || [])],
  });
}

// Parse a stored string back into { v, savedAt, circuit, defStack }, or
// return null for anything unusable (absent, corrupt JSON, wrong version,
// or a circuit missing its components/wires arrays) so the caller can
// safely start from a clean slate.
export function parseSession(raw) {
  if (!raw) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || data.v !== SESSION_VERSION || !data.circuit) return null;
  const c = data.circuit;
  if (!Array.isArray(c.components) || !Array.isArray(c.wires)) return null;
  if (!Array.isArray(data.defStack)) return null;
  return data;
}

// -- bottom panel geometry -----------------------------------------------------
// The waveform / truth-table panel can be dragged taller or collapsed, and the
// choice is remembered between sessions. Pure helpers live here (no DOM, no
// localStorage) so the parsing and clamping are unit-testable; app.js owns the
// reading, writing and the actual resizing.

export const PANEL_KEY = "digisim-panel";
export const PANEL_VERSION = 1;
export const PANEL_MIN_HEIGHT = 120; // below this the panel is useless
export const PANEL_DEFAULT_HEIGHT = 230; // the height it shipped with
export const PANEL_MAX_FRACTION = 0.72; // never starve the canvas completely

// Allowed heights for a given viewport. The ceiling is a fraction of the
// window so a tall panel can always leave the canvas something to work with.
// Callers may pass maxOverride (measured from the live page) to impose a
// tighter ceiling — the fraction alone cannot know how much chrome is above
// the panel.
export function panelLimits(viewportHeight, maxOverride) {
  const vh = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  const min = PANEL_MIN_HEIGHT;
  const fractionMax = Math.max(min, Math.floor(vh * PANEL_MAX_FRACTION));
  const cap = Number.isFinite(maxOverride) ? Math.max(min, Math.min(fractionMax, maxOverride)) : fractionMax;
  return { min, max: cap };
}

export function clampPanelHeight(height, viewportHeight, maxOverride) {
  const { min, max } = panelLimits(viewportHeight, maxOverride);
  const want = Number.isFinite(height) ? Math.round(height) : PANEL_DEFAULT_HEIGHT;
  return Math.min(max, Math.max(min, want));
}

// "Expanded" is not a stored height: it means the ceiling for the current
// window, so it stays sensible when the browser is resized or maximised.
export function expandedPanelHeight(viewportHeight, maxOverride) {
  return panelLimits(viewportHeight, maxOverride).max;
}

export function serializePanel(prefs) {
  return JSON.stringify({
    v: PANEL_VERSION,
    height: clampPanelHeight(prefs?.height),
    expanded: !!prefs?.expanded,
    collapsed: !!prefs?.collapsed,
  });
}

// Parse a stored string into { v, height, expanded, collapsed }, or null for anything
// unusable (absent, corrupt, wrong version, junk fields) so the caller can
// fall back to the shipped defaults rather than trusting the store.
export function parsePanel(raw) {
  if (!raw) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || data.v !== PANEL_VERSION) return null;
  if (!Number.isFinite(data.height)) return null;
  if (typeof data.expanded !== "boolean") return null;
  // collapsed arrived later: a store without it means "showing", not junk.
  const collapsed = data.collapsed === true;
  return { v: PANEL_VERSION, height: data.height, expanded: data.expanded, collapsed };
}

// -- examples bar --------------------------------------------------------------
// The examples list floats over the canvas and, with a dozen bundled examples,
// wraps to two rows: a lot of canvas for something you use occasionally. It can
// be collapsed to a small pill, and the choice is remembered per browser.

export const EXAMPLES_KEY = "digisim-examples";
export const EXAMPLES_VERSION = 1;

export function serializeExamples(prefs) {
  return JSON.stringify({ v: EXAMPLES_VERSION, collapsed: !!prefs?.collapsed });
}

// Parse a stored string into { v, collapsed }, or null for anything unusable so
// the caller falls back to the default (expanded) rather than trusting the store.
export function parseExamples(raw) {
  if (!raw) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || data.v !== EXAMPLES_VERSION) return null;
  if (typeof data.collapsed !== "boolean") return null;
  return { v: EXAMPLES_VERSION, collapsed: data.collapsed };
}

// -- waveform rows -------------------------------------------------------------
// Eighty signals at 26px a row is 2100px of canvas, so rows can be compressed —
// manually (Ctrl+wheel) or to fit the panel exactly. Which one is remembered.
// The row height is validated here (a finite number) and clamped to a usable
// range by waves.js when it is applied.

export const WAVE_KEY = "digisim-wave";
export const WAVE_VERSION = 1;
export const WAVE_LANE_H_DEFAULT = 26;

export function serializeWave(prefs) {
  return JSON.stringify({
    v: WAVE_VERSION,
    laneH: Number.isFinite(prefs?.laneH) ? Math.round(prefs.laneH) : WAVE_LANE_H_DEFAULT,
    fitted: !!prefs?.fitted,
  });
}

// Parse a stored string into { v, laneH, fitted }, or null for anything unusable
// so the caller falls back to the default rows rather than trusting the store.
export function parseWave(raw) {
  if (!raw) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || data.v !== WAVE_VERSION) return null;
  if (!Number.isFinite(data.laneH)) return null;
  if (typeof data.fitted !== "boolean") return null;
  return { v: WAVE_VERSION, laneH: data.laneH, fitted: data.fitted };
}
