// engine.js — circuit model, double-buffered tick simulation and JSON schema for GateCraft. No DOM in here.

export const CELL = 20;                    // grid size in px; every pin sits on a grid point
export const BOARD = { cols: 64, rows: 36 };  // fixed board: 1280 x 720 px

// Geometry in px, relative to the part's top-left corner.
export const TYPES = {
  AND:    { w: 80, h: 60, inputs: [[0, 20], [0, 40]], output: [80, 30] },
  OR:     { w: 80, h: 60, inputs: [[0, 20], [0, 40]], output: [80, 30] },
  XOR:    { w: 80, h: 60, inputs: [[0, 20], [0, 40]], output: [80, 30] },
  NAND:   { w: 80, h: 60, inputs: [[0, 20], [0, 40]], output: [80, 30] },
  NOR:    { w: 80, h: 60, inputs: [[0, 20], [0, 40]], output: [80, 30] },
  NOT:    { w: 60, h: 40, inputs: [[0, 20]], output: [60, 20] },
  SWITCH: { w: 60, h: 40, inputs: [], output: [60, 20] },
  CLOCK:  { w: 60, h: 40, inputs: [], output: [60, 20] },
  LED:    { w: 40, h: 40, inputs: [[0, 20]], output: null },
};
export const CLOCK_HALF_PERIOD = 4;        // a clock flips every 4 ticks

// Pure gate logic. inputs are 0/1 read from the PREVIOUS tick's buffer.
export function evaluateGate(type, inputs, gate, tick) {
  const a = inputs[0] | 0, b = inputs[1] | 0;
  switch (type) {
    case 'AND': return a & b;
    case 'OR': return a | b;
    case 'XOR': return a ^ b;
    case 'NAND': return 1 - (a & b);
    case 'NOR': return 1 - (a | b);
    case 'NOT': return 1 - a;
    case 'SWITCH': return gate.state ? 1 : 0;
    case 'CLOCK': return Math.floor(tick / CLOCK_HALF_PERIOD) % 2 === 1 ? 1 : 0;
    default: return 0;
  }
}

export class Circuit {
  constructor() {
    this.gates = new Map();     // id -> { id, type, x, y (grid cells), label, state? }
    this.wires = new Map();     // id -> { id, from: gateId, to: gateId, pin: inputIndex }
    this.inputWire = new Map(); // "gateId:pin" -> wireId (an input takes at most one wire)
    this.values = new Map();    // gateId -> 0/1, the committed output of every gate (buffer A)
    this.tick = 0;
    this.nextId = 1;
  }

  newId(prefix) {
    let id;
    do { id = prefix + this.nextId++; } while (this.gates.has(id) || this.wires.has(id));
    return id;
  }

  addGate(type, x, y, extra = {}) {
    if (!TYPES[type]) throw new Error('Unknown part ' + type);
    const id = extra.id || this.newId('g');
    const g = { id, type, x, y, label: extra.label || '' };
    if (type === 'SWITCH') g.state = !!extra.state;
    this.gates.set(id, g);
    this.values.set(id, type === 'SWITCH' && g.state ? 1 : 0);
    return g;
  }

  // Removes a part and every wire touching it. Returns the removed wire ids.
  removeGate(id) {
    if (!this.gates.has(id)) return [];
    const removed = [];
    for (const w of [...this.wires.values()]) if (w.from === id || w.to === id) { this.removeWire(w.id); removed.push(w.id); }
    this.gates.delete(id);
    this.values.delete(id);
    return removed;
  }

  // Output of 'from' into input 'pin' of 'to'. An input already wired is re-wired (old wire returned as replaced).
  connect(from, to, pin, id) {
    const src = this.gates.get(from), dst = this.gates.get(to);
    if (!src || !dst) throw new Error('Both ends must exist');
    if (!TYPES[src.type].output) throw new Error('That part has no output');
    if (pin < 0 || pin >= TYPES[dst.type].inputs.length) throw new Error('No such input pin');
    const key = to + ':' + pin;
    let replaced = null;
    if (this.inputWire.has(key)) { replaced = this.inputWire.get(key); this.removeWire(replaced); }
    const w = { id: id || this.newId('w'), from, to, pin };
    this.wires.set(w.id, w);
    this.inputWire.set(key, w.id);
    return { wire: w, replaced };
  }

  removeWire(id) {
    const w = this.wires.get(id);
    if (!w) return false;
    this.wires.delete(id);
    const key = w.to + ':' + w.pin;
    if (this.inputWire.get(key) === id) this.inputWire.delete(key);
    return true;
  }

  wireValue(w) { return this.values.get(w.from) | 0; }
  inputValue(gateId, pin) {
    const wid = this.inputWire.get(gateId + ':' + pin);
    return wid ? this.wireValue(this.wires.get(wid)) : 0;
  }

  // One tick, double-buffered: every gate reads the values committed by the previous tick (this.values),
  // results go to a second buffer (next), and only after ALL gates are evaluated is next copied over.
  // No recursion, so feedback loops (SR latch, NOT feeding itself) cannot overflow the stack.
  stepSimulation() {
    const next = new Map();
    const t = this.tick + 1;
    for (const g of this.gates.values()) {
      const def = TYPES[g.type];
      if (!def.output) continue;                       // LEDs have no output
      const inputs = def.inputs.map((_, i) => this.inputValue(g.id, i));
      next.set(g.id, evaluateGate(g.type, inputs, g, t));
    }
    for (const [id, v] of next) this.values.set(id, v);
    this.tick = t;
  }

  setSwitch(id, on) {
    const g = this.gates.get(id);
    if (!g || g.type !== 'SWITCH') return;
    g.state = !!on;
    this.values.set(id, on ? 1 : 0);                   // a switch is a source: its own output changes at once
  }

  toJSON() {
    return {
      format: 'gatecraft',
      version: 1,
      grid: { cell: CELL, cols: BOARD.cols, rows: BOARD.rows },
      nextId: this.nextId,
      tick: this.tick,
      gates: [...this.gates.values()].map((g) => {
        const o = { id: g.id, type: g.type, x: g.x, y: g.y };
        if (g.label) o.label = g.label;
        if (g.type === 'SWITCH') o.state = !!g.state;
        return o;
      }),
      wires: [...this.wires.values()].map((w) => ({ id: w.id, from: w.from, to: w.to, pin: w.pin })),
      values: Object.fromEntries([...this.values].filter(([, v]) => v === 1)),
    };
  }

  // Strict loader: throws a readable Error on anything that is not a valid circuit.
  static fromJSON(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Not a circuit file (expected a JSON object)');
    if (data.format !== undefined && data.format !== 'gatecraft') throw new Error('Not a GateCraft file');
    if (data.version !== undefined && data.version !== 1) throw new Error('Unsupported version ' + data.version);
    if (!Array.isArray(data.gates) || !Array.isArray(data.wires)) throw new Error('Missing "gates" or "wires" array');
    if (data.gates.length > 600 || data.wires.length > 2000) throw new Error('Circuit too large');
    const c = new Circuit();
    const idOk = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(id);
    let maxNum = 0;
    const track = (id) => { const m = /(\d+)$/.exec(id); if (m) maxNum = Math.max(maxNum, Number(m[1])); };
    for (const g of data.gates) {
      if (!g || !TYPES[g.type]) throw new Error('Unknown part type: ' + (g && g.type));
      if (!idOk(g.id) || c.gates.has(g.id)) throw new Error('Bad or duplicate part id: ' + (g && g.id));
      if (!Number.isInteger(g.x) || !Number.isInteger(g.y)) throw new Error('Part ' + g.id + ' needs integer x and y (grid cells)');
      const def = TYPES[g.type];
      const x = Math.max(0, Math.min(BOARD.cols - def.w / CELL, g.x));
      const y = Math.max(0, Math.min(BOARD.rows - def.h / CELL, g.y));
      c.addGate(g.type, x, y, { id: g.id, label: typeof g.label === 'string' ? g.label.slice(0, 12) : '', state: g.state === true });
      track(g.id);
    }
    for (const w of data.wires) {
      if (!w || !idOk(w.id) || c.wires.has(w.id) || c.gates.has(w.id)) throw new Error('Bad or duplicate wire id: ' + (w && w.id));
      if (!c.gates.has(w.from) || !c.gates.has(w.to)) throw new Error('Wire ' + w.id + ' points to a missing part');
      if (!Number.isInteger(w.pin)) throw new Error('Wire ' + w.id + ' needs an integer pin');
      if (c.inputWire.has(w.to + ':' + w.pin)) throw new Error('Two wires go into the same input (' + w.to + ' pin ' + w.pin + ')');
      c.connect(w.from, w.to, w.pin, w.id);
      track(w.id);
    }
    if (data.values && typeof data.values === 'object') {
      for (const [id, v] of Object.entries(data.values)) if (c.gates.has(id) && TYPES[c.gates.get(id).type].output && c.gates.get(id).type !== 'SWITCH') c.values.set(id, v === 1 ? 1 : 0);
    }
    c.tick = Number.isInteger(data.tick) && data.tick >= 0 ? data.tick : 0;
    // New ids continue after the highest id in the file, so a part placed after import never clashes.
    c.nextId = Math.max(Number.isInteger(data.nextId) ? data.nextId : 1, maxNum + 1);
    return c;
  }
}

// ---------- presets (grid cells) ----------
const P = (gates, wires, values) => ({ format: 'gatecraft', version: 1, gates, wires, values: values || {} });
export const PRESETS = {
  halfAdder: P(
    [
      { id: 'g1', type: 'SWITCH', x: 8, y: 9, label: 'A', state: true },
      { id: 'g2', type: 'SWITCH', x: 8, y: 17, label: 'B' },
      { id: 'g3', type: 'XOR', x: 22, y: 8 },
      { id: 'g4', type: 'AND', x: 22, y: 16 },
      { id: 'g5', type: 'LED', x: 34, y: 9, label: 'Sum' },
      { id: 'g6', type: 'LED', x: 34, y: 17, label: 'Carry' },
    ],
    [
      { id: 'w7', from: 'g1', to: 'g3', pin: 0 }, { id: 'w8', from: 'g2', to: 'g3', pin: 1 },
      { id: 'w9', from: 'g1', to: 'g4', pin: 0 }, { id: 'w10', from: 'g2', to: 'g4', pin: 1 },
      { id: 'w11', from: 'g3', to: 'g5', pin: 0 }, { id: 'w12', from: 'g4', to: 'g6', pin: 0 },
    ],
  ),
  srLatch: P(
    [
      { id: 'g1', type: 'SWITCH', x: 6, y: 8, label: 'R' },
      { id: 'g2', type: 'SWITCH', x: 6, y: 20, label: 'S' },
      { id: 'g3', type: 'NOR', x: 20, y: 8 },
      { id: 'g4', type: 'NOR', x: 20, y: 19 },
      { id: 'g5', type: 'LED', x: 34, y: 9, label: 'Q' },
      { id: 'g6', type: 'LED', x: 34, y: 20, label: 'Q̅' },
    ],
    [
      { id: 'w7', from: 'g1', to: 'g3', pin: 0 }, { id: 'w8', from: 'g4', to: 'g3', pin: 1 },
      { id: 'w9', from: 'g3', to: 'g4', pin: 0 }, { id: 'w10', from: 'g2', to: 'g4', pin: 1 },
      { id: 'w11', from: 'g3', to: 'g5', pin: 0 }, { id: 'w12', from: 'g4', to: 'g6', pin: 0 },
    ],
    { g4: 1 },   // start in a stable state: Q = 0, Q-bar = 1
  ),
  fullAdder: P(
    [
      { id: 'g1', type: 'SWITCH', x: 4, y: 6, label: 'A', state: true },
      { id: 'g2', type: 'SWITCH', x: 4, y: 12, label: 'B', state: true },
      { id: 'g3', type: 'SWITCH', x: 4, y: 22, label: 'Cin' },
      { id: 'g4', type: 'XOR', x: 15, y: 6 },
      { id: 'g5', type: 'XOR', x: 29, y: 8 },
      { id: 'g6', type: 'AND', x: 29, y: 15 },
      { id: 'g7', type: 'AND', x: 15, y: 20 },
      { id: 'g8', type: 'OR', x: 42, y: 17 },
      { id: 'g9', type: 'LED', x: 54, y: 9, label: 'Sum' },
      { id: 'g10', type: 'LED', x: 54, y: 18, label: 'Cout' },
    ],
    [
      { id: 'w11', from: 'g1', to: 'g4', pin: 0 }, { id: 'w12', from: 'g2', to: 'g4', pin: 1 },
      { id: 'w13', from: 'g4', to: 'g5', pin: 0 }, { id: 'w14', from: 'g3', to: 'g5', pin: 1 },
      { id: 'w15', from: 'g4', to: 'g6', pin: 0 }, { id: 'w16', from: 'g3', to: 'g6', pin: 1 },
      { id: 'w17', from: 'g1', to: 'g7', pin: 0 }, { id: 'w18', from: 'g2', to: 'g7', pin: 1 },
      { id: 'w19', from: 'g6', to: 'g8', pin: 0 }, { id: 'w20', from: 'g7', to: 'g8', pin: 1 },
      { id: 'w21', from: 'g5', to: 'g9', pin: 0 }, { id: 'w22', from: 'g8', to: 'g10', pin: 0 },
    ],
  ),
  oscillator: P(
    [
      { id: 'g1', type: 'NOT', x: 14, y: 9 },
      { id: 'g2', type: 'LED', x: 26, y: 9, label: 'OSC' },
      { id: 'g3', type: 'CLOCK', x: 12, y: 19, label: 'CLK' },
      { id: 'g4', type: 'LED', x: 26, y: 19, label: 'CLK' },
      { id: 'g5', type: 'AND', x: 32, y: 13 },
      { id: 'g6', type: 'LED', x: 44, y: 14, label: 'BOTH' },
    ],
    [
      { id: 'w7', from: 'g1', to: 'g1', pin: 0 },
      { id: 'w8', from: 'g1', to: 'g2', pin: 0 },
      { id: 'w9', from: 'g3', to: 'g4', pin: 0 },
      { id: 'w10', from: 'g1', to: 'g5', pin: 0 },
      { id: 'w11', from: 'g3', to: 'g5', pin: 1 },
      { id: 'w12', from: 'g5', to: 'g6', pin: 0 },
    ],
  ),
};
