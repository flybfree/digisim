// tests/dom-stub.js — a minimal fake DOM + Canvas 2D context so the browser
// modules (editor.js, waves.js) can be imported and driven under Node with no
// dependencies. Not a real DOM: just enough surface for construction, hit-
// testing, edit operations and a non-throwing render pass.

function makeClassList(el) {
  const set = new Set();
  return {
    add: (...c) => c.forEach((x) => set.add(x)),
    remove: (...c) => c.forEach((x) => set.delete(x)),
    toggle: (c, on) => {
      const want = on === undefined ? !set.has(c) : !!on;
      want ? set.add(c) : set.delete(c);
      return want;
    },
    contains: (c) => set.has(c),
    _el: el,
  };
}

// A CanvasRenderingContext2D stand-in. Any method call is recorded and does
// nothing; property sets are recorded too. Lets render() run without throwing
// and lets tests assert on draw calls via `ctx.calls`.
export function makeContext() {
  const calls = [];
  const target = {};
  const special = {
    measureText: () => ({ width: 8 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({ setTransform() {} }),
  };
  return new Proxy(target, {
    get(t, prop) {
      if (prop === "calls") return calls;
      if (prop === "count") {
        return (name) => calls.filter(([n]) => n === name).length;
      }
      if (special[prop]) return special[prop];
      if (prop in t) return t[prop];
      return (...args) => {
        calls.push([prop, args]);
      };
    },
    set(t, prop, value) {
      t[prop] = value;
      calls.push(["set:" + String(prop), [value]]);
      return true;
    },
  });
}

export function makeElement(tag = "div") {
  const el = {
    tagName: String(tag).toUpperCase(),
    style: {},
    className: "",
    textContent: "",
    value: "",
    checked: false,
    hidden: false,
    type: "",
    dataset: {},
    _children: [],
    _innerHTML: "",
    classList: null,
    appendChild(c) {
      this._children.push(c);
      return c;
    },
    append(...cs) {
      for (const c of cs) this._children.push(c);
    },
    removeChild(c) {
      const i = this._children.indexOf(c);
      if (i >= 0) this._children.splice(i, 1);
      return c;
    },
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    focus() {},
    blur() {},
    select() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getContext() {
      return (this._ctx ||= makeContext());
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0 };
    },
  };
  el.classList = makeClassList(el);
  Object.defineProperty(el, "innerHTML", {
    get() {
      return this._innerHTML;
    },
    set(v) {
      this._innerHTML = v;
      this._children = [];
    },
  });
  return el;
}

export function makeCanvas({ width = 800, height = 600 } = {}) {
  const canvas = makeElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.clientWidth = width;
  canvas.clientHeight = height;
  canvas._ctx = makeContext();
  canvas.getContext = () => canvas._ctx;
  canvas.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    x: 0,
    y: 0,
  });
  return canvas;
}

class FakeStorage {
  constructor() {
    this._map = new Map();
  }
  getItem(k) {
    return this._map.has(k) ? this._map.get(k) : null;
  }
  setItem(k, v) {
    this._map.set(String(k), String(v));
  }
  removeItem(k) {
    this._map.delete(String(k));
  }
  clear() {
    this._map.clear();
  }
  get length() {
    return this._map.size;
  }
}

// Install the globals the modules touch at construction time. Idempotent.
export function installGlobals() {
  if (!globalThis.window) {
    globalThis.window = {
      devicePixelRatio: 1,
      addEventListener() {},
      removeEventListener() {},
    };
  }
  // Node ships an experimental global `localStorage` that warns without
  // --localstorage-file. Override it unconditionally (never read it) with an
  // in-memory store so tests are quiet and hermetic.
  try {
    Object.defineProperty(globalThis, "localStorage", {
      value: new FakeStorage(),
      configurable: true,
      writable: true,
    });
  } catch {
    globalThis.localStorage = new FakeStorage();
  }
  if (!globalThis.document) {
    globalThis.document = {
      body: makeElement("body"),
      createElement: (t) => makeElement(t),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
      addEventListener() {},
      removeEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
    };
  }
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
}
