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
