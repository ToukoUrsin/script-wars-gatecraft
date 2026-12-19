# GateCraft (Lite) — digital logic simulator

**Live:** https://toukoursin.github.io/script-wars-gatecraft/

![SR latch: set, hold, reset, hold; then the NOT-loop oscillator and clock running, with the timing diagram.](docs/demo.gif)

*SR latch: set, hold, reset, hold; then the NOT-loop oscillator and clock running, with the timing diagram. (recorded from the live site.)*

Place logic gates on a fixed grid, wire outputs to inputs, and run a double-buffered tick simulation that handles feedback circuits (an SR latch, a NOT gate feeding itself) without recursion. Save and load circuits as JSON; the board auto-saves. Opens on a working half adder.

Script Wars 2026, Task 05 (Difficult, 3 checkpoints). Vanilla HTML, CSS and JavaScript with SVG; no graph, canvas or UI library.

![SR latch built from two NOR gates, Q latched high, with the timing diagram below](docs/sr-latch.png)

| Half adder (preset, opens by default) | Oscillator + clock, timing diagram | Full adder | Phone |
|---|---|---|---|
| ![half adder](docs/half-adder.png) | ![oscillator](docs/oscillator.png) | ![full adder](docs/full-adder.png) | ![phone](docs/mobile.png) |

## How to use
- **Add parts:** click a part in the left panel (it lands in its column, inputs left, gates middle, LEDs right, so wires run forwards) or drag it onto the board. Parts: Toggle input, LED output, AND, OR, NOT, XOR, NAND, NOR, Clock. Everything snaps to a 20 px grid on a fixed 64 × 36 board.
- **Move:** drag a part. Parts never land on top of each other: a move stops before it would overlap, and a part dropped from the panel onto another one goes to the nearest free spot. **Toggle an input:** click it (or select it and press T).
- **Wire:** click an output pin (right side of a part), then an input pin (left side). Dragging from output to input works too. Esc, or a click on empty board or on another wire, cancels. Wiring into an input that already has a wire replaces it.
- **Delete:** click a wire to delete it (it turns red and dashed on hover). Select a part and press Delete, or right-click it, or use **Delete selected**: its wires go with it. **Ctrl+Z / Ctrl+Y** undo and redo every change to the circuit (adding, moving, wiring, deleting, clearing, loading). Flipping a switch is not a step of its own; an undo restores the whole circuit as it was before the last edit, switch positions included.
- **Simulate:** **Play/Pause** (Space), **Step** (S) one tick, **Speed** 1–30 ticks per second (remembered). Green = HIGH (1), grey = LOW (0) on wires, pins and LEDs.
- **Files:** **Export JSON** downloads the circuit; **Import JSON** loads one (invalid files are rejected with a message and the board is left as it was). The board auto-saves to `localStorage` (an emptied board stays empty after a reload; only a first visit opens on the half adder). **Presets:** Half adder, SR latch (2 NOR), Full adder, Oscillator + clock.

## Checkpoints and user stories
**Checkpoint 1 — workspace & wiring**
- [x] Fixed-grid workspace in SVG (no libraries).
- [x] Place, drag and delete AND, OR, NOT, XOR, Toggle Input and LED Output (plus NAND, NOR and Clock).
- [x] Connect output → input with a visible wire; delete individual wires by clicking them.
- [x] HIGH / LOW shown live on wires, pins, LEDs and switches.

**Checkpoint 2 — feedback-safe tick engine**
- [x] Double-buffered tick loop with Play, Pause, Single-Step and tick speed.
- [x] SR latch from 2 NOR gates: set, hold, reset, hold all work; the NOT-loop oscillator flips every tick; runs continuously at 30 ticks/s with no recursion anywhere.
- [x] Deleting a part removes all of its wires (model, input index and SVG), so nothing dangles.

**Checkpoint 3 — save, load & presets**
- [x] Export / import as JSON files with a validated schema, auto-save to `localStorage`, and four one-click presets.
- [x] Optional: Clock component, Undo/Redo (100 steps) and a live square-wave **timing diagram** of every input, clock and LED over the last 64 ticks.
- [x] `index.html` and `style.css` pass the W3C Nu validator with 0 errors and 0 warnings (checked 19.12.2026; reproduce with `curl -s -H "Content-Type: text/html; charset=utf-8" --data-binary @index.html "https://validator.w3.org/nu/?out=json"`, and the same with `text/css` for `style.css`: both return an empty `messages` list).
- [x] Zero console errors across wiring, moving, deleting, stepping, import (valid and invalid) and export.
- [x] This README: tick loop, JSON schema, screenshots, live deploy.

Tested end to end with Playwright on the built page: half adder truth table (1+0 → Sum 1, 1+1 → Carry 1, 0+1 → Sum 1), SR latch set/hold/reset/hold, oscillator 0,1,0,1 per step, building a circuit by clicks and by drag, moving a part (its wires re-route), deleting a wire by click, undo, deleting a part with 3 wires (0 dangling), export → clear → import round trip (10 parts, 12 wires), new id after import (`g23`, no clash), a bad file rejected, reload restores the board, 390 px width.

## The tick-based simulation (`engine.js`)
```js
stepSimulation() {
  const next = new Map();                       // buffer B
  const t = this.tick + 1;
  for (const g of this.gates.values()) {
    const def = TYPES[g.type];
    if (!def.output) continue;                  // LEDs only display
    const inputs = def.inputs.map((_, i) => this.inputValue(g.id, i));   // read buffer A
    next.set(g.id, evaluateGate(g.type, inputs, g, t));
  }
  for (const [id, v] of next) this.values.set(id, v);                    // commit B -> A
  this.tick = t;
}
```
- `values` (buffer A) holds every gate's committed output. A wire has no stored value: its value is `values.get(wire.from)`. `inputValue(gate, pin)` looks the wire up in `inputWire` (`"gateId:pin" → wireId`) and returns 0 for an unconnected input.
- Every gate is evaluated **once per tick, from the previous tick's values**, and the results are committed together. Each gate is therefore exactly one tick of delay, nothing is ever called recursively, and the order the gates were placed in does not matter.
- Toggle inputs are sources: clicking one changes its own output at once; the change then travels one gate per tick. A clock flips every 4 ticks.
- The animation loop ([app.js](app.js#L515)) runs `stepSimulation` at the chosen ticks per second (at most 8 per frame, so a slow tab never freezes).

## JSON schema (version 1)
```json
{
  "format": "gatecraft", "version": 1,
  "grid": { "cell": 20, "cols": 64, "rows": 36 },
  "nextId": 23, "tick": 412,
  "gates": [
    { "id": "g1", "type": "SWITCH", "x": 4, "y": 6, "label": "A", "state": true },
    { "id": "g4", "type": "XOR", "x": 15, "y": 6 },
    { "id": "g9", "type": "LED", "x": 54, "y": 9, "label": "Sum" }
  ],
  "wires": [ { "id": "w11", "from": "g1", "to": "g4", "pin": 0 } ],
  "values": { "g4": 1 }
}
```
- `type`: AND, OR, XOR, NAND, NOR, NOT, SWITCH, CLOCK, LED. `x`, `y`: grid cells (top-left). `state`: switches only. `label`: up to 12 characters.
- `wires`: from a part's single output to input `pin` (0 or 1) of `to`. One wire per input.
- `values`: gate outputs that are 1, so a latch keeps what it stores across save and load.
- `Circuit.fromJSON` ([engine.js](engine.js#L144)) rejects anything else with a readable message: unknown types, duplicate ids, wires to missing parts, two wires into one input, non-integer positions. A full example is in [docs/full-adder.json](docs/full-adder.json).

## README questions

### Q1. Walk through two ticks of an SR latch in `stepSimulation`. What breaks if wire values are updated directly instead of using a second buffer?
The preset: `g1` = switch R, `g2` = switch S, `g3` = NOR(R, Q̅) whose output is Q, `g4` = NOR(S, Q) whose output is Q̅. It starts stable with `values = { g3: 0, g4: 1 }` (Q = 0, Q̅ = 1). Click S: `setSwitch` makes `values.g2 = 1`.
- **Tick 1.** `next` is empty. g1 → 0, g2 → 1. g3 reads `inputValue(g3, 0) = values.g1 = 0` and `inputValue(g3, 1) = values.g4 = 1` → NOR = **0**. g4 reads `values.g2 = 1` and `values.g3 = 0` → NOR = **0**. Commit: `values.g3 = 0, values.g4 = 0`.
- **Tick 2.** g3 reads `values.g1 = 0, values.g4 = 0` → **1**. g4 reads `values.g2 = 1, values.g3 = 0` → **0**. Commit: Q = 1, Q̅ = 0. From tick 3 on both NORs give the same result again: the latch is set and stays set when S is released.

Updating `values` in place inside the loop would make each result depend on **iteration order**: a gate later in the Map would read its neighbour's *new* value from the same tick, a gate earlier would read the *old* one. The same latch would then behave differently depending on which NOR was placed first, a signal could run through several gates in one tick in one direction but not the other, and the timing diagram would no longer mean "one gate = one tick". The naive alternative, asking each gate for `getOutput()` of its inputs recursively, never ends on a feedback loop and throws `Maximum call stack size exceeded`. The second buffer is what makes every gate see the same snapshot.

### Q2. Deleting a gate that has 3 wires: what is cleaned up? After importing a JSON file and placing a new gate, how is an id clash prevented?
`deletePart` ([app.js](app.js#L255)) calls `circuit.removeGate(id)` ([engine.js](engine.js#L63)), which
1. finds every wire whose `from` or `to` is the gate and calls `removeWire` for each: deletes it from `wires` and its key from `inputWire` (so the input it fed is free again),
2. deletes the gate from `gates` and its output from `values`.

Back in the UI it removes each returned wire's `<g>` from the SVG and from `wireEls`, removes the part's `<g>` from `gateEls`, cancels a wire that was being drawn from that gate, clears the selection, repaints and auto-saves. An undo snapshot is taken first. In the test a NOT gate with 3 wires was deleted: 0 dangling wires, the model and the SVG both had 1 wire left, and `inputWire` had 1 entry.

Ids are `g<n>` and `w<n>` from one counter, `nextId`. On import, `fromJSON` sets `nextId = max(file.nextId, highest number found in any id + 1)` ([engine.js](engine.js#L177)), so even a hand-edited file without `nextId` cannot make a clash, and `newId` ([engine.js](engine.js#L46)) also skips any id that already exists. In the test the imported full adder used ids up to `w22`; the next part placed became `g23`, and all ids stayed unique.

## Tests
`tests/e2e.py` drives the app in headless Chromium and prints a JSON report (every user story above plus the console log). Development only, the page never loads it: `pip install playwright && playwright install chromium`, then `python3 tests/e2e.py . /tmp/out` (or add the live URL as a third argument).

## Limits
- The SR latch's forbidden state is real: setting S and R to 1 together and then releasing both in the same tick makes the two NOR gates flip together forever, as an ideal latch with equal delays would. Release one first.
- Each gate has a one-tick delay; there are no per-gate propagation times.
- The board is a fixed 64 × 36 grid. On a phone it is scaled down to fit the screen, so pins are small: wiring is easier on a larger screen.

Built by Touko Ursin with AI agents (Claude).
