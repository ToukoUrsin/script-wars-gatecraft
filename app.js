// GateCraft — UI: SVG board, placing, dragging, wiring, deleting, simulation controls, timing diagram, save/load.
import { Circuit, TYPES, CELL, BOARD, PRESETS } from './engine.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const STORE = 'gatecraft.autosave.v1';
const $ = (id) => document.getElementById(id);
const board = $('board'), gatesLayer = $('gates'), wiresLayer = $('wires'), rubber = $('rubber');

let circuit = new Circuit();
let selected = null;          // selected part id
let pending = null;           // wiring in progress: { from: gateId, byDrag: bool }
let drag = null;              // moving a part: { id, dx, dy, startX, startY, moved, snapshot }
let wireDown = null;          // pointer went down on a wire: { id, x, y }
let running = true;
let tps = 8;
const undoStack = [], redoStack = [];
const history = [];           // timing diagram rows: { tick, v: Map(id -> 0/1) }

// ---------- svg helpers ----------
function el(tag, attrs, parent) {
  const n = document.createElementNS(SVGNS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(n);
  return n;
}
function toBoard(e) {
  const pt = board.createSVGPoint();
  pt.x = e.clientX; pt.y = e.clientY;
  const m = board.getScreenCTM();
  return m ? pt.matrixTransform(m.inverse()) : { x: 0, y: 0 };
}
function pinPos(g, kind, i) {
  const def = TYPES[g.type];
  const p = kind === 'out' ? def.output : def.inputs[i];
  return { x: g.x * CELL + p[0], y: g.y * CELL + p[1] };
}

// ---------- drawing parts ----------
const SHAPES = {
  AND: (g) => { el('path', { class: 'lead', d: 'M0 20H14M0 40H14M66 30H80' }, g); el('path', { class: 'body', d: 'M14 6H42A24 24 0 0 1 42 54H14Z' }, g); },
  NAND: (g) => { el('path', { class: 'lead', d: 'M0 20H14M0 40H14M76 30H80' }, g); el('path', { class: 'body', d: 'M14 6H42A24 24 0 0 1 42 54H14Z' }, g); el('circle', { class: 'body', cx: 71, cy: 30, r: 5 }, g); },
  OR: (g) => { el('path', { class: 'lead', d: 'M0 20H20M0 40H20M66 30H80' }, g); el('path', { class: 'body', d: 'M12 6Q44 6 66 30Q44 54 12 54Q24 30 12 6Z' }, g); },
  NOR: (g) => { el('path', { class: 'lead', d: 'M0 20H20M0 40H20M76 30H80' }, g); el('path', { class: 'body', d: 'M12 6Q44 6 66 30Q44 54 12 54Q24 30 12 6Z' }, g); el('circle', { class: 'body', cx: 71, cy: 30, r: 5 }, g); },
  XOR: (g) => { el('path', { class: 'lead', d: 'M0 20H16M0 40H16M68 30H80' }, g); el('path', { class: 'body', d: 'M18 6Q48 6 68 30Q48 54 18 54Q30 30 18 6Z' }, g); el('path', { class: 'body open', d: 'M10 6Q22 30 10 54' }, g); },
  NOT: (g) => { el('path', { class: 'lead', d: 'M0 20H12M54 20H60' }, g); el('path', { class: 'body', d: 'M12 6L44 20L12 34Z' }, g); el('circle', { class: 'body', cx: 49, cy: 20, r: 5 }, g); },
  SWITCH: (g) => { el('path', { class: 'lead', d: 'M50 20H60' }, g); el('rect', { class: 'body', x: 2, y: 6, width: 48, height: 28, rx: 14 }, g); el('circle', { class: 'knob', cx: 16, cy: 20, r: 9 }, g); },
  CLOCK: (g) => { el('path', { class: 'lead', d: 'M50 20H60' }, g); el('rect', { class: 'body', x: 2, y: 4, width: 48, height: 32, rx: 7 }, g); el('path', { class: 'wave', d: 'M9 26V14H17V26H25V14H33V26H41' }, g); },
  LED: (g) => { el('path', { class: 'lead', d: 'M0 20H10' }, g); el('circle', { class: 'lamp', cx: 22, cy: 20, r: 12 }, g); },
};
const TYPE_TEXT = { AND: [38, 34], NAND: [36, 34], OR: [36, 34], NOR: [36, 34], XOR: [40, 34] };

const gateEls = new Map();   // id -> <g>
const wireEls = new Map();   // id -> { g, path, hit }

function drawGate(g) {
  const def = TYPES[g.type];
  const node = el('g', { class: 'part t-' + g.type, 'data-id': g.id, transform: 'translate(' + g.x * CELL + ' ' + g.y * CELL + ')' }, gatesLayer);
  el('rect', { class: 'hitbox', x: -4, y: -4, width: def.w + 8, height: def.h + 8, rx: 8 }, node);
  SHAPES[g.type](node);
  if (TYPE_TEXT[g.type]) { const t = el('text', { class: 'tname', x: TYPE_TEXT[g.type][0], y: TYPE_TEXT[g.type][1] }, node); t.textContent = g.type; }
  if (g.label) {
    const pos = g.type === 'LED' ? { x: 40, y: 24, a: 'start' } : { x: 26, y: -6, a: 'middle' };
    const t = el('text', { class: 'label', x: pos.x, y: pos.y, 'text-anchor': pos.a }, node);
    t.textContent = g.label;
  }
  def.inputs.forEach((p, i) => {
    el('circle', { class: 'pin-hit in', cx: p[0], cy: p[1], r: 10, 'data-pin': i }, node);
    el('circle', { class: 'pin in', cx: p[0], cy: p[1], r: 4.5, 'data-pin': i }, node);
  });
  if (def.output) {
    el('circle', { class: 'pin-hit out', cx: def.output[0], cy: def.output[1], r: 10 }, node);
    el('circle', { class: 'pin out', cx: def.output[0], cy: def.output[1], r: 4.5 }, node);
  }
  const title = el('title', {}, node);
  title.textContent = (g.label ? g.label + ' · ' : '') + g.type + ' (' + g.id + ')';
  gateEls.set(g.id, node);
}

function wirePath(a, b) {
  if (b.x >= a.x + 20) {
    const dx = Math.max(30, (b.x - a.x) / 2);
    return 'M' + a.x + ' ' + a.y + 'C' + (a.x + dx) + ' ' + a.y + ' ' + (b.x - dx) + ' ' + b.y + ' ' + b.x + ' ' + b.y;
  }
  // backwards wire (feedback): loop out to the right, across, and in from the left
  const yb = Math.abs(a.y - b.y) > 60 ? (a.y + b.y) / 2 : Math.max(a.y, b.y) + 50;
  const mx = (a.x + b.x) / 2;
  return 'M' + a.x + ' ' + a.y + 'C' + (a.x + 60) + ' ' + a.y + ' ' + (a.x + 60) + ' ' + yb + ' ' + mx + ' ' + yb + 'S' + (b.x - 60) + ' ' + b.y + ' ' + b.x + ' ' + b.y;
}
function drawWire(w) {
  const g = el('g', { class: 'wire', 'data-wire': w.id }, wiresLayer);
  const hit = el('path', { class: 'wire-hit' }, g);
  const path = el('path', { class: 'wire-line' }, g);
  const t = el('title', {}, g);
  t.textContent = 'Click to delete this wire';
  wireEls.set(w.id, { g, path, hit });
  routeWire(w);
}
function routeWire(w) {
  const e = wireEls.get(w.id);
  if (!e) return;
  const d = wirePath(pinPos(circuit.gates.get(w.from), 'out'), pinPos(circuit.gates.get(w.to), 'in', w.pin));
  e.path.setAttribute('d', d);
  e.hit.setAttribute('d', d);
}

function redrawAll() {
  gatesLayer.textContent = '';
  wiresLayer.textContent = '';
  gateEls.clear();
  wireEls.clear();
  for (const g of circuit.gates.values()) drawGate(g);
  for (const w of circuit.wires.values()) drawWire(w);
  if (selected && !circuit.gates.has(selected)) selected = null;
  paintValues();
  updateSelection();
}

// Show HIGH/LOW on wires, pins, LEDs, switches.
function paintValues() {
  for (const w of circuit.wires.values()) {
    const e = wireEls.get(w.id);
    if (e) e.g.classList.toggle('hi', circuit.wireValue(w) === 1);
  }
  for (const g of circuit.gates.values()) {
    const node = gateEls.get(g.id);
    if (!node) continue;
    const def = TYPES[g.type];
    const out = def.output ? circuit.values.get(g.id) | 0 : 0;
    node.classList.toggle('hi', g.type === 'LED' ? circuit.inputValue(g.id, 0) === 1 : out === 1);
    def.inputs.forEach((_, i) => {
      const pin = node.querySelector('.pin.in[data-pin="' + i + '"]');
      if (pin) pin.classList.toggle('hi', circuit.inputValue(g.id, i) === 1);
    });
    if (g.type === 'SWITCH') node.classList.toggle('on', !!g.state);
  }
  $('tickOut').textContent = String(circuit.tick);
}

// ---------- undo / redo / autosave ----------
function snapshot() { return JSON.stringify(circuit.toJSON()); }
function remember(snap) {
  undoStack.push(snap || snapshot());
  if (undoStack.length > 100) undoStack.shift();
  redoStack.length = 0;
  updateUndo();
}
function restoreSnapshot(json) {
  circuit = Circuit.fromJSON(JSON.parse(json));
  cancelWiring();
  redrawAll();
  history.length = 0;
  drawTiming();
  autosave();
}
function undo() { if (!undoStack.length || drag) return; redoStack.push(snapshot()); restoreSnapshot(undoStack.pop()); updateUndo(); status('Undone'); }
function redo() { if (!redoStack.length || drag) return; undoStack.push(snapshot()); restoreSnapshot(redoStack.pop()); updateUndo(); status('Redone'); }
function updateUndo() { $('undoBtn').disabled = !undoStack.length; $('redoBtn').disabled = !redoStack.length; }
let saveTimer = 0;
function autosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
}
function saveNow() { try { localStorage.setItem(STORE, snapshot()); } catch { /* storage unavailable */ } }
window.addEventListener('pagehide', saveNow);
$('undoBtn').addEventListener('click', undo);
$('redoBtn').addEventListener('click', redo);

// ---------- selection & status ----------
function select(id) { selected = id; updateSelection(); }
function updateSelection() {
  for (const [id, node] of gateEls) node.classList.toggle('sel', id === selected);
  $('deleteBtn').hidden = !selected;
  if (selected) {
    const g = circuit.gates.get(selected);
    status((g.label ? g.label + ' · ' : '') + g.type + ' selected. Drag to move, Delete key or the button to remove' + (g.type === 'SWITCH' ? ', click to toggle.' : '.'));
  }
}
let statusTimer = 0;
const IDLE = 'Click an output pin (right side of a part), then an input pin, to connect them. Click a wire to delete it.';
function status(text, sticky) {
  $('statusText').textContent = text;
  clearTimeout(statusTimer);
  if (!sticky) statusTimer = setTimeout(() => { if (!pending && !selected) $('statusText').textContent = IDLE; }, 4000);
}
let toastTimer = 0;
function toast(text, bad) {
  const t = $('toast');
  t.textContent = text;
  t.classList.toggle('bad', !!bad);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- mutations ----------
function overlaps(type, x, y, ignore) {
  const d = TYPES[type];
  for (const g of circuit.gates.values()) {
    if (g.id === ignore) continue;
    const e = TYPES[g.type];
    if (x * CELL < g.x * CELL + e.w + CELL && x * CELL + d.w + CELL > g.x * CELL && y * CELL < g.y * CELL + e.h + CELL && y * CELL + d.h + CELL > g.y * CELL) return true;
  }
  return false;
}
function clampPos(type, x, y) {
  const d = TYPES[type];
  return { x: Math.max(0, Math.min(BOARD.cols - d.w / CELL, x)), y: Math.max(0, Math.min(BOARD.rows - d.h / CELL, y)) };
}
// New parts go into columns by role, like a schematic read left to right: inputs on the left, gates in the
// middle, LEDs on the right. Within its column a part takes the first free row, so wires mostly run forwards
// between columns instead of through other parts.
const COLUMNS = { SWITCH: [4], CLOCK: [4], AND: [16, 28], OR: [16, 28], XOR: [16, 28], NAND: [16, 28], NOR: [16, 28], NOT: [16, 28], LED: [42, 52] };
function freeSpot(type) {
  for (const x of COLUMNS[type] || [16]) {
    for (let y = 3; y < BOARD.rows - 2; y += 5) {
      const p = clampPos(type, x, y);
      if (!overlaps(type, p.x, p.y)) return p;
    }
  }
  for (let y = 2; y < BOARD.rows - 2; y += 3) for (let x = 2; x < BOARD.cols - 3; x += 5) {   // every column full: any free spot
    const p = clampPos(type, x, y);
    if (!overlaps(type, p.x, p.y)) return p;
  }
  return clampPos(type, 2, 2);
}
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
function autoLabel(type) {
  const used = new Set([...circuit.gates.values()].map((g) => g.label));
  if (type === 'SWITCH') { for (const L of LETTERS) if (!used.has(L)) return L; }
  if (type === 'LED') { for (let i = 1; i < 99; i++) if (!used.has('L' + i)) return 'L' + i; }
  if (type === 'CLOCK') { for (let i = 1; i < 99; i++) { const n = i === 1 ? 'CLK' : 'CLK' + i; if (!used.has(n)) return n; } }
  return '';
}
// Nearest free spot to a wanted position (used when a part is dropped on top of another one).
function nearestFree(type, want) {
  for (let r = 0; r < 40; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const p = clampPos(type, want.x + dx, want.y + dy);
      if (!overlaps(type, p.x, p.y)) return p;
    }
  }
  return freeSpot(type);
}
function addPart(type, pos) {
  remember();
  const p = pos ? nearestFree(type, clampPos(type, pos.x, pos.y)) : freeSpot(type);
  const g = circuit.addGate(type, p.x, p.y, { label: autoLabel(type) });
  drawGate(g);
  paintValues();
  select(g.id);
  autosave();
  return g;
}
function deletePart(id) {
  const g = circuit.gates.get(id);
  if (!g) return;
  remember();
  if (pending && pending.from === id) cancelWiring();
  const removedWires = circuit.removeGate(id);            // model: the part and every wire on it
  for (const wid of removedWires) { const e = wireEls.get(wid); if (e) e.g.remove(); wireEls.delete(wid); }
  const node = gateEls.get(id);
  if (node) node.remove();
  gateEls.delete(id);
  if (selected === id) selected = null;
  paintValues();
  updateSelection();
  status('Deleted ' + g.type + (removedWires.length ? ' and its ' + removedWires.length + ' wire' + (removedWires.length > 1 ? 's' : '') : '') + '. Ctrl+Z to undo.');
  autosave();
}
function deleteWire(id) {
  if (!circuit.wires.has(id)) return;
  remember();
  circuit.removeWire(id);
  const e = wireEls.get(id);
  if (e) e.g.remove();
  wireEls.delete(id);
  paintValues();
  status('Wire deleted. Ctrl+Z to undo.');
  autosave();
}
function connect(from, to, pin) {
  if (circuit.inputWire.get(to + ':' + pin) && circuit.wires.get(circuit.inputWire.get(to + ':' + pin)).from === from) { cancelWiring(); return; }
  remember();
  const { wire, replaced } = circuit.connect(from, to, pin);
  if (replaced) { const e = wireEls.get(replaced); if (e) e.g.remove(); wireEls.delete(replaced); }
  drawWire(wire);
  cancelWiring();
  paintValues();
  status(replaced ? 'Re-wired that input.' : 'Connected.');
  autosave();
}
function cancelWiring() {
  pending = null;
  rubber.setAttribute('d', '');
  board.classList.remove('wiring');
}

// ---------- pointer interaction on the board ----------
board.addEventListener('pointerdown', (e) => {
  if (e.button > 0) return;
  const t = e.target;
  const part = t.closest('.part');
  const p = toBoard(e);
  if (t.classList.contains('pin-hit') && t.classList.contains('out')) {          // start a wire
    e.preventDefault();
    if (pending && pending.from !== part.dataset.id) status('That is another output: the wire now starts here. Finish on an input pin (left side).', true);
    pending = { from: part.dataset.id, byDrag: true, x: e.clientX, y: e.clientY };
    board.classList.add('wiring');
    rubber.setAttribute('d', wirePath(pinPos(circuit.gates.get(pending.from), 'out'), p));
    status('Now click an input pin (left side of a part). Esc cancels.', true);
    board.setPointerCapture(e.pointerId);
    return;
  }
  if (t.classList.contains('pin-hit') && t.classList.contains('in')) {
    e.preventDefault();
    if (pending) connect(pending.from, part.dataset.id, Number(t.dataset.pin));
    else status('Start a wire at an output pin (right side), then click this input.');
    return;
  }
  if (t.classList.contains('wire-hit')) {
    if (pending) { cancelWiring(); status('Wire cancelled.'); return; }   // a click while wiring cancels; it never deletes
    wireDown = { id: t.parentNode.dataset.wire, x: e.clientX, y: e.clientY };
    return;
  }
  if (part) {
    e.preventDefault();
    if (pending) { cancelWiring(); }
    const g = circuit.gates.get(part.dataset.id);
    select(g.id);
    drag = { id: g.id, dx: p.x - g.x * CELL, dy: p.y - g.y * CELL, sx: e.clientX, sy: e.clientY, ox: g.x, oy: g.y, moved: false, snap: snapshot() };
    board.setPointerCapture(e.pointerId);
    return;
  }
  // empty board
  if (pending) cancelWiring();
  select(null);
  status(IDLE, true);
});

board.addEventListener('pointermove', (e) => {
  const p = toBoard(e);
  if (pending) {
    const a = pinPos(circuit.gates.get(pending.from), 'out');
    rubber.setAttribute('d', wirePath(a, p));
    const under = document.elementFromPoint(e.clientX, e.clientY);
    board.querySelectorAll('.pin-hit.target').forEach((n) => n.classList.remove('target'));
    if (under && under.classList.contains('pin-hit') && under.classList.contains('in')) under.classList.add('target');
  }
  if (drag) {
    if (!circuit.gates.has(drag.id)) { drag = null; return; }       // the part vanished (undo during a drag)
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
    drag.moved = true;
    const g = circuit.gates.get(drag.id);
    const pos = clampPos(g.type, Math.round((p.x - drag.dx) / CELL), Math.round((p.y - drag.dy) / CELL));
    if ((pos.x !== g.x || pos.y !== g.y) && !overlaps(g.type, pos.x, pos.y, g.id)) {   // parts never stack on each other
      g.x = pos.x; g.y = pos.y;
      gateEls.get(g.id).setAttribute('transform', 'translate(' + g.x * CELL + ' ' + g.y * CELL + ')');
      for (const w of circuit.wires.values()) if (w.from === g.id || w.to === g.id) routeWire(w);
    }
  }
});

board.addEventListener('pointerup', (e) => {
  if (pending && pending.byDrag) {
    const moved = Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > 6;
    pending.byDrag = false;
    if (moved) {                                                    // drag-to-connect: released over an input?
      const under = document.elementFromPoint(e.clientX, e.clientY);
      if (under && under.classList.contains('pin-hit') && under.classList.contains('in')) connect(pending.from, under.closest('.part').dataset.id, Number(under.dataset.pin));
      else { cancelWiring(); status('Wire cancelled: release it on an input pin.'); }
    }
    return;
  }
  if (drag) {
    const d = drag;
    drag = null;
    if (d.moved) { remember(d.snap); autosave(); }
    else {
      const g = circuit.gates.get(d.id);
      if (g && g.type === 'SWITCH') toggleSwitch(g);
    }
    return;
  }
  if (wireDown) {
    const w = wireDown;
    wireDown = null;
    if (Math.hypot(e.clientX - w.x, e.clientY - w.y) < 6) deleteWire(w.id);
  }
});
board.addEventListener('pointercancel', () => { if (drag && drag.moved) remember(drag.snap); drag = null; wireDown = null; });
board.addEventListener('contextmenu', (e) => {
  const part = e.target.closest('.part');
  if (part) { e.preventDefault(); deletePart(part.dataset.id); }
});

function toggleSwitch(g) {
  circuit.setSwitch(g.id, !g.state);
  paintValues();
  record();
  drawTiming();
  autosave();
}

// ---------- keyboard ----------
document.addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && (e.key === 'z' || e.key === 'Z') && !e.shiftKey) { e.preventDefault(); undo(); return; }
  if (mod && (e.key === 'y' || e.key === 'Y' || ((e.key === 'z' || e.key === 'Z') && e.shiftKey))) { e.preventDefault(); redo(); return; }
  if (mod) return;
  if (e.key === 'Escape') { cancelWiring(); select(null); status(IDLE, true); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); deletePart(selected); }
  else if (e.key === ' ' && e.target === document.body || (e.key === ' ' && e.target === board)) { e.preventDefault(); togglePlay(); }
  else if (e.key === 's' || e.key === 'S') { singleStep(); }
  else if (e.key === 't' || e.key === 'T') { if (selected && circuit.gates.get(selected).type === 'SWITCH') toggleSwitch(circuit.gates.get(selected)); }
});
$('deleteBtn').addEventListener('click', () => { if (selected) deletePart(selected); });

// ---------- palette: click to add, or drag onto the board ----------
const PARTS = [['SWITCH', 'Toggle input'], ['LED', 'LED output'], ['AND', 'AND'], ['OR', 'OR'], ['NOT', 'NOT'], ['XOR', 'XOR'], ['NAND', 'NAND'], ['NOR', 'NOR'], ['CLOCK', 'Clock']];
const partsBox = $('parts');
for (const [type, name] of PARTS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'part-btn';
  b.dataset.type = type;
  const icon = el('svg', { viewBox: '-4 -4 ' + (TYPES[type].w + 8) + ' ' + (TYPES[type].h + 8), class: 'picon t-' + type, 'aria-hidden': 'true' });
  SHAPES[type](icon);
  b.appendChild(icon);
  const s = document.createElement('span');
  s.textContent = name;
  b.appendChild(s);
  b.title = 'Add ' + name + ' (click, or drag onto the board)';
  partsBox.appendChild(b);
}
let paletteDrag = null;
partsBox.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('.part-btn');
  if (!b || e.button > 0) return;
  paletteDrag = { type: b.dataset.type, x: e.clientX, y: e.clientY, ghost: null, pointerId: e.pointerId };
  b.setPointerCapture(e.pointerId);
});
partsBox.addEventListener('pointermove', (e) => {
  if (!paletteDrag) return;
  if (!paletteDrag.ghost && Math.hypot(e.clientX - paletteDrag.x, e.clientY - paletteDrag.y) > 6) {
    const gh = document.createElement('div');
    gh.className = 'drag-ghost';
    const d = TYPES[paletteDrag.type];
    const icon = el('svg', { viewBox: '-4 -4 ' + (d.w + 8) + ' ' + (d.h + 8), width: d.w + 8, height: d.h + 8, class: 'picon t-' + paletteDrag.type }, gh);
    SHAPES[paletteDrag.type](icon);
    document.body.appendChild(gh);
    paletteDrag.ghost = gh;
  }
  if (paletteDrag.ghost) paletteDrag.ghost.style.transform = 'translate(' + (e.clientX - 20) + 'px,' + (e.clientY - 20) + 'px)';
});
partsBox.addEventListener('pointerup', (e) => {
  if (!paletteDrag) return;
  const pd = paletteDrag;
  paletteDrag = null;
  if (pd.ghost) {
    pd.ghost.remove();
    const r = board.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
      const p = toBoard(e);
      const d = TYPES[pd.type];
      addPart(pd.type, { x: Math.round((p.x - d.w / 2) / CELL), y: Math.round((p.y - d.h / 2) / CELL) });
    }
  } else addPart(pd.type);
  if (document.activeElement && document.activeElement.classList.contains('part-btn')) document.activeElement.blur();   // so Space goes back to Play/Pause
});
partsBox.addEventListener('pointercancel', () => { if (paletteDrag && paletteDrag.ghost) paletteDrag.ghost.remove(); paletteDrag = null; });
partsBox.addEventListener('click', (e) => { if (e.detail === 0) { const b = e.target.closest('.part-btn'); if (b) addPart(b.dataset.type); } });  // keyboard Enter/Space

// ---------- simulation loop ----------
function stepSimulation() {
  circuit.stepSimulation();
  record();
}
function record() {
  const v = new Map();
  for (const g of circuit.gates.values()) {
    if (g.type === 'SWITCH' || g.type === 'CLOCK') v.set(g.id, circuit.values.get(g.id) | 0);
    else if (g.type === 'LED') v.set(g.id, circuit.inputValue(g.id, 0));
  }
  const last = history[history.length - 1];
  if (last && last.tick === circuit.tick) last.v = v; else history.push({ tick: circuit.tick, v });
  if (history.length > 64) history.shift();
}
function singleStep() {
  if (running) togglePlay();
  stepSimulation();
  paintValues();
  drawTiming();
  autosave();
}
function togglePlay() {
  running = !running;
  $('playLabel').textContent = running ? 'Pause' : 'Play';
  $('playIcon').setAttribute('d', running ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M7 5v14l12-7z');
  $('playBtn').classList.toggle('on', running);
  if (!running) autosave();
}
$('playBtn').addEventListener('click', togglePlay);
$('stepBtn').addEventListener('click', singleStep);
function setSpeed(v) {
  tps = Math.max(1, Math.min(30, Number(v) || 8));
  $('speed').value = String(tps);
  $('speedOut').textContent = tps + ' tick/s';
}
$('speed').addEventListener('input', () => { setSpeed($('speed').value); try { localStorage.setItem('gatecraft.speed', String(tps)); } catch { /* ignore */ } });
try { setSpeed(localStorage.getItem('gatecraft.speed') || 8); } catch { setSpeed(8); }

let acc = 0, lastT = performance.now();
function loop(t) {
  const dt = Math.min((t - lastT) / 1000, 0.25);
  lastT = t;
  if (running) {
    acc += dt * tps;
    let n = 0;
    while (acc >= 1 && n < 8) { stepSimulation(); acc -= 1; n++; }
    if (n) { paintValues(); drawTiming(); }
    if (acc > 8) acc = 0;
  }
  requestAnimationFrame(loop);
}

// ---------- timing diagram ----------
const tc = $('timing');
const tctx = tc.getContext('2d');
function drawTiming() {
  const tracked = [...circuit.gates.values()].filter((g) => g.type === 'SWITCH' || g.type === 'CLOCK' || g.type === 'LED').sort((a, b) => a.y - b.y || a.x - b.x);
  const rowH = 22, labelW = 64;
  const w = tc.clientWidth || 600, h = Math.max(1, tracked.length) * rowH + 12;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (tc.width !== Math.round(w * dpr) || tc.height !== Math.round(h * dpr)) { tc.width = Math.round(w * dpr); tc.height = Math.round(h * dpr); tc.style.height = h + 'px'; }
  tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  tctx.clearRect(0, 0, w, h);
  tctx.font = '600 11px ui-monospace, Menlo, Consolas, monospace';
  if (!tracked.length) { tctx.fillStyle = '#6b7280'; tctx.fillText('Add a toggle input, clock or LED to see its signal here.', 8, 18); return; }
  const n = 64, stepX = (w - labelW - 8) / n;
  tracked.forEach((g, r) => {
    const y0 = 6 + r * rowH, hiY = y0 + 3, loY = y0 + rowH - 6;
    tctx.fillStyle = g.type === 'LED' ? '#34d399' : g.type === 'CLOCK' ? '#fbbf24' : '#93c5fd';
    tctx.fillText((g.label || g.id).slice(0, 7), 6, y0 + 13);
    tctx.strokeStyle = 'rgba(255,255,255,.06)';
    tctx.beginPath(); tctx.moveTo(labelW, loY + 0.5); tctx.lineTo(w - 8, loY + 0.5); tctx.stroke();
    tctx.strokeStyle = tctx.fillStyle;
    tctx.lineWidth = 1.6;
    tctx.beginPath();
    const start = n - history.length;
    let prev = null;
    history.forEach((hrow, i) => {
      const v = hrow.v.has(g.id) ? hrow.v.get(g.id) : 0;
      const x = labelW + (start + i) * stepX, y = v ? hiY : loY;
      if (prev === null) tctx.moveTo(x, y); else { if (prev !== y) tctx.lineTo(x, y); }
      tctx.lineTo(x + stepX, y);
      prev = y;
    });
    tctx.stroke();
  });
}
window.addEventListener('resize', drawTiming);

// ---------- save / load ----------
$('exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(circuit.toJSON(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'gatecraft-circuit.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Exported gatecraft-circuit.json (' + circuit.gates.size + ' parts, ' + circuit.wires.size + ' wires)');
});
$('importFile').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 2e6) throw new Error('File is larger than 2 MB');
    const loaded = Circuit.fromJSON(JSON.parse(await file.text()));
    remember();
    circuit = loaded;
    selected = null;
    cancelWiring();
    history.length = 0;
    redrawAll();
    record();
    drawTiming();
    autosave();
    toast('Imported ' + file.name + ': ' + circuit.gates.size + ' parts, ' + circuit.wires.size + ' wires');
  } catch (err) {
    toast('Could not import: ' + (err instanceof SyntaxError ? 'not valid JSON' : err.message), true);
  }
});
$('clearBtn').addEventListener('click', () => {
  if (!circuit.gates.size) return;
  remember();
  circuit = new Circuit();
  selected = null;
  cancelWiring();
  history.length = 0;
  redrawAll();
  drawTiming();
  autosave();
  toast('Board cleared. Ctrl+Z brings it back.');
});
document.querySelectorAll('.preset').forEach((b) => b.addEventListener('click', (e) => { loadPreset(b.dataset.preset); if (e.detail > 0) b.blur(); }));
function loadPreset(name, quiet) {
  if (!quiet) remember();
  circuit = Circuit.fromJSON(JSON.parse(JSON.stringify(PRESETS[name])));
  selected = null;
  cancelWiring();
  history.length = 0;
  redrawAll();
  record();
  drawTiming();
  autosave();
  status(IDLE, true);
  if (!quiet) toast('Loaded preset: ' + document.querySelector('[data-preset="' + name + '"]').textContent);
}

// ---------- boot ----------
(function boot() {
  let restored = false;
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) { circuit = Circuit.fromJSON(JSON.parse(raw)); restored = true; }
  } catch { circuit = new Circuit(); }
  if (restored) { redrawAll(); record(); drawTiming(); }           // a saved empty board stays empty
  else loadPreset('halfAdder', true);                              // first visit: open on a working circuit
  updateUndo();
  togglePlay(); togglePlay();      // sync the play button with 'running'
  status(IDLE, true);
  requestAnimationFrame(loop);
})();

window.GateCraft = { get circuit() { return circuit; }, get selected() { return selected; }, get running() { return running; }, step: singleStep, loadPreset };
