// layout.js — pure circuit auto-layout. No DOM, so it can be unit-tested
// under Node (`node --test`). Imported by app.js.

// Assign grid coordinates (in cell units) to any component missing x/y,
// using longest-path layering over the wire graph's *strongly connected
// components* so feedback loops (latches, counters) collapse to one column
// instead of drifting arbitrarily far apart. Mutates `circuit` in place.
// A no-op when every component already has coordinates.
export function autoLayout(circuit) {
  const needs = circuit.components.some((c) => c.x == null || c.y == null);
  if (!needs) return;
  const wires = circuit.wires || [];
  const ids = circuit.components.map((c) => c.id);
  const adj = new Map(ids.map((id) => [id, []]));
  const radj = new Map(ids.map((id) => [id, []]));
  for (const w of wires) {
    adj.get(w.from[0])?.push(w.to[0]);
    radj.get(w.to[0])?.push(w.from[0]);
  }
  // Strongly connected components (Kosaraju, iterative DFS). Latches and
  // other feedback loops must collapse to one node, or longest-path
  // layering would push cyclic partners arbitrarily far apart.
  const visited = new Set();
  const order = [];
  for (const start of ids) {
    if (visited.has(start)) continue;
    visited.add(start);
    const stack = [[start, 0]];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = adj.get(top[0])?.[top[1]];
      if (next === undefined) {
        order.push(top[0]);
        stack.pop();
        continue;
      }
      top[1] += 1;
      if (!visited.has(next)) {
        visited.add(next);
        stack.push([next, 0]);
      }
    }
  }
  const sccOf = new Map();
  let sccCount = 0;
  for (let i = order.length - 1; i >= 0; i--) {
    if (sccOf.has(order[i])) continue;
    const stack = [order[i]];
    sccOf.set(order[i], sccCount);
    while (stack.length) {
      for (const u of radj.get(stack.pop()) || []) {
        if (!sccOf.has(u)) {
          sccOf.set(u, sccCount);
          stack.push(u);
        }
      }
    }
    sccCount += 1;
  }
  // Longest-path layering of the condensation DAG (acyclic: converges in
  // at most sccCount passes).
  const edges = [];
  for (const w of wires) {
    const a = sccOf.get(w.from[0]);
    const b = sccOf.get(w.to[0]);
    if (a !== undefined && b !== undefined && a !== b) edges.push([a, b]);
  }
  const colS = new Array(sccCount).fill(0);
  for (let pass = 0; pass < sccCount; pass++) {
    let changed = false;
    for (const [a, b] of edges) {
      if (colS[a] + 1 > colS[b]) {
        colS[b] = colS[a] + 1;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const col = new Map(
    circuit.components.map((c) => [c.id, colS[sccOf.get(c.id)] ?? 0])
  );
  const byCol = new Map();
  for (const c of circuit.components) {
    const k = col.get(c.id) ?? 0;
    if (!byCol.has(k)) byCol.set(k, []);
    byCol.get(k).push(c);
  }
  for (const [cx, list] of byCol) {
    list.forEach((c, i) => {
      c.x = cx * 8;
      c.y = i * 4;
    });
  }
}

// Pan/zoom needed to show a world-space bounds inside a viewport, in the same
// coordinate convention as Editor (screen = (world - camera) * zoom). Pure, so
// the arithmetic is unit-testable under Node.
//
// `insets` are screen-space pixels already claimed at each edge of the canvas
// by floating panels (the examples bar, the align bar, the inspector). Content
// is fitted into what is left, not the full canvas, because a click on a panel
// never reaches the canvas underneath: anything parked there would be visible
// but unreachable.
export function fitView(bounds, viewport, insets = {}, options = {}) {
  const { minX, minY, maxX, maxY } = bounds;
  const pad = options.pad ?? 60;
  const maxZoom = options.maxZoom ?? 2;
  const minZoom = options.minZoom ?? 0.1;
  const top = insets.top || 0;
  const bottom = insets.bottom || 0;
  const left = insets.left || 0;
  const right = insets.right || 0;

  const bw = maxX - minX + pad * 2;
  const bh = maxY - minY + pad * 2;
  const usableW = Math.max(40, (viewport.width || 800) - left - right);
  const usableH = Math.max(40, (viewport.height || 600) - top - bottom);
  const zoom = Math.min(maxZoom, Math.max(minZoom, Math.min(usableW / bw, usableH / bh)));

  // Centre the padded box in the usable band. When even minZoom is too much
  // for a huge circuit, do *not* centre: that would clip the start off the top
  // and left, hiding the beginning of the schematic. Pin it to the band's
  // start instead, so the overflow falls off the bottom-right where panning
  // can reach it.
  const offX = Math.max(0, (usableW - bw * zoom) / 2);
  const offY = Math.max(0, (usableH - bh * zoom) / 2);
  return {
    zoom,
    x: minX - pad - (left + offX) / zoom,
    y: minY - pad - (top + offY) / zoom,
  };
}
