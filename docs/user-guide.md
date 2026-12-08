# User guide

The web UI has four regions: the **palette** and **toolbar** on top, the
**canvas** in the middle, and **Outputs / Waveform / Truth table** panels at
the bottom.

## The canvas

| Action | How |
| --- | --- |
| Place a component | Click a palette button, then click the canvas |
| Wire pins | **Click a pin** — it lights up with a dashed lead and every compatible pin rings in blue; click one to connect. A classic pin-to-pin drag works too |
| Move | **Click a component** — it glows to show it's the active selection; drag it to move (snaps to the grid). A click alone never moves anything |
| Select | Click a component or wire |
| Multi-select | Drag on empty canvas to draw a **marquee**; Shift+click toggles parts in/out of the set |
| Group move | Drag any selected component — the whole selection moves together (one undo step) |
| Align / distribute | With 2+ components selected, the floating **align bar** (top-left) aligns edges/centers; `↔`/`↕` distribute needs 3+ |
| Delete | Select + `Delete` / `Backspace`, or the inspector's **Delete** (works on the whole multi-selection) |
| Pan | Space+drag or middle-button drag |
| Zoom | Mouse wheel (20%–300%). **Fit** may frame further out than the wheel's 20% floor — up to 10% — so a wide circuit stays whole |
| Cancel | Right-click or `Esc` — dismisses a pending wire first, then placement/selection |
| Undo / redo | `Ctrl+Z` / `Ctrl+Shift+Z` (or `Ctrl+Y`), or the toolbar buttons |

### Wiring, step by step

1. Click an **output** (on gates with a bubble, the whole bubble is the
   target) — it highlights and a dashed lead follows the mouse.
2. All pins that can accept the wire show a small **blue circle** — that
   circle *is* the capture zone. Move the cursor inside a circle and that
   pin fills in and the lead locks onto it.
3. Click it (or release, if you were dragging): the wire snaps in. Click the
   same pin again, press `Esc`, or right-click to cancel; click a *different*
   output to retarget the lead.

**What you see is what you get:** a pin only connects when the cursor is
*inside* its drawn circle — there is no invisible far-away magnet. The circles
are sized so neighbouring pins' circles don't overlap (a gate's `a`/`b` rows
stay a hair apart), so a click is never ambiguous; if two circles ever do
touch, the nearest pin wins and is the one shown filled. The armed bubble of a
complemented gate covers the whole bubble. While the lead is armed you can
press-drag from anywhere on the canvas — the marquee never hijacks a wire in
progress — and a drag that misses its target leaves the lead armed so you can
finish with a click.

Signal state is drawn live: wires and pins turn **green** when high, **blue**
( thicker ) for nonzero buses; squares mark multi-bit pins, circles 1-bit
pins. Unconnected inputs read low.

### Palette

- **Sources**: `Input`, `Const`, `Clock`
- **Gates**: `AND` `OR` `NOT` `XOR` `XNOR` `NAND` `NOR` `BUFF`
- **Memory**: `D FF` `T FF` `JK FF` `SR FF` — all rising-edge on `C`
- **Bus**: `Merge` `Split` bitwise gates (`AND▸` …), `Adder`, `Mux`, `DMux`
- **Sub**: one dashed button per subcircuit definition (click to place an
  instance)

## Toolbar

- **Run** advances N **Steps**; **Step** advances one; **Reset** returns to
  power-on state (inputs keep their values).
- **Fit** (`Shift+F`) reframes the canvas so the whole circuit is visible.
  Handy after growing the bottom panel, which takes height away from the
  canvas.
- **Truth table** enumerates the circuit's 1-bit inputs (max 6; bus inputs
  hold their current value).
- **New sub** creates a subcircuit definition and enters its editor.
- **Encapsulate** (enabled with a selection) moves the selected components into a
  new subcircuit, turns the wires crossing the boundary into named ports, and
  leaves one instance behind. See
  [Subcircuits](#subcircuits).
- **Shapes / ANSI boxes** toggles the ANSI/IEEE Std 91 gate symbol style
  (distinctive shapes vs rectangles labelled `&`, `≥1`, `=1`, `1`); the
  choice is remembered.
- **Delays off / on** toggles **propagation delay** modelling (see
  [Propagation delays](#propagation-delays)). Off is the default: the circuit
  settles instantly and every component's **Delay** field is ignored. The
  choice is remembered.
- **Export** downloads the circuit as JSON; **Import** loads a file.
- **Copy JSON** puts the current circuit on the clipboard as JSON; **Paste
  JSON** loads a circuit from the clipboard — or, when the clipboard is empty
  or blocked, opens a paste box to drop JSON into. Handy for sharing a circuit
  in chat or duplicating one, with no file round-trip. (Copy uses the async
  clipboard when the page has focus, falling back to a legacy copy on
  non-secure origins.)
- **Autosave**: your work — the circuit, its subcircuit definitions, and
  which subcircuit you have open — is saved to the browser
  (`localStorage`) automatically after every change, so a page **reload
  keeps exactly where you left off**. It's per-browser and local; **New
  circuit**, **Import**, or loading an **Example** replaces it.
- **Waveform / truth table** (bottom right): drag the strip between the canvas
  and the panel to resize it, or press **⤢** (or **Alt+W**) to expand it as far
  as it can go without starving the canvas. **Double-click** the strip resets
  it; with the strip focused, **arrow keys** nudge it (**Shift** for bigger
  steps, **Home** to reset). The height is remembered per browser. Expanding
  pays off on big circuits — the ALU records 80 signals, and the waveform shows
  only as many lanes as fit; **Fit rows** squeezes them all in. See
  [Waveforms](#waveforms).
- **Hide panels** (right end of that strip, or **Alt+B**): puts away both the
  I/O status panel and the waveform / truth table so the canvas gets the room. **Show
  panels** brings them back at the same size, as does asking for the **Truth
  table**. The input controls live in that panel too, so they hide with it. The
  choice is remembered per browser.
- **Quit** (top right): stops the digisim program. Closing the browser tab does
  not, and the Windows binary has no window of its own to close. The autosaved
  circuit comes back on the next launch. The button is absent under a bare `uvicorn`.
- **Examples** (bottom of canvas): half adder, SR latch, ripple counter,
  4-bit register, 4-bit adder, full adder, 4-bit ripple adder (built from
  subcircuits), DMUX router, 4-bit ALU, 4-bit
  comparator, barrel shifter, universal shift register, 7-segment decoder.
  With thirteen of them the bar wraps to two rows, so it collapses: click
  **▸ Examples** (anywhere on the text, or press **Alt+E**) and it shrinks to a
  small pill, giving back about 30px of canvas — press **Fit** afterwards and
  the circuit is drawn larger into the reclaimed space. The collapsed list also
  leaves the `Tab` order. Your choice is remembered per browser; the bar starts
  expanded for first-time visitors, so the examples stay discoverable.

The **universal shift register** takes two `Mode` bits:

| `Mode` | Behaviour on each clock edge |
| --- | --- |
| 0 | Hold (the clock is ignored) |
| 1 | Shift right — `Serial in (R)` enters at the MSB |
| 2 | Shift left — `Serial in (L)` enters at the LSB |
| 3 | Parallel load from `Parallel in` |

The **barrel shifter** shifts `Data` by `Shift` (0–3) in one step; `Dir` picks
the direction (1 = right). It shifts both ways with a single set of stages by
reversing the bit order, shifting left, and reversing back.

The **7-segment decoder** turns a BCD digit into segments `A`–`G`. It is wired
the way a ROM is — a literal bank, two 2-to-4 decoders, an AND array for the ten
minterms, then one OR plane per segment — and every segment is qualified by a
`valid` term, so the six inputs that are not BCD codes (10–15) blank the display
instead of showing a pattern.

The **4-bit ALU** picks its operation from the 4-bit `Sel` input. The top bit
selects the functional unit: `Sel` 0–7 is the logic and arithmetic mux tree,
`Sel` 8–15 the barrel shifter (direction from bit 2, amount 0–3 from bits 1–0).

| `Sel` | Operation | `Sel` | Operation | `Sel` | Operation | `Sel` | Operation |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | A & B | 4 | A (pass) | 8 | A << 0 | 12 | A >> 0 |
| 1 | A \| B | 5 | B (pass) | 9 | A << 1 | 13 | A >> 1 |
| 2 | A ^ B | 6 | A + B — sets **Cout** | 10 | A << 2 | 14 | A >> 2 |
| 3 | ~A | 7 | A − B — sets **A&lt;B** | 11 | A << 3 | 15 | A >> 3 |

Shifts are logical (zero-filled) and operate on A. Four flags, each honest about
when it applies:

- **Zero** is valid for every operation.
- **Cout** belongs to the adder and **A&lt;B** to the subtractor, so both are
  qualified by the selected opcode and read 0 for every other operation instead
  of leaking a stale flag. Subtraction is two's complement (`A + ~B + 1`), which
  is why `A<B` is simply the inverted carry out of that adder.
- **Ovf** is signed overflow, valid for the two arithmetic operations only. It is
  the classic rule — overflow when the operands agree in sign but the result
  disagrees with them — and it is a different thing from `Cout`: `0xF + 0xF`
  carries without overflowing, while `7 + 1` overflows without carrying.
- Because `Sel` is now four bits, opcode 14 shares its low three bits with the
  add opcode, so the flag decode is qualified by the unit bit as well; without
  that, the adder — which keeps computing in the background — would leak its
  carry into **Cout** while a shift is selected.

When a loaded circuit (example or imported JSON) has no `x`/`y` coordinates,
the editor **auto-lays it out**: sources on the left, logic in the middle,
outputs on the right, and feedback pairs — latches and other loops — stacked
vertically in one column so they stay together. Drag anything afterwards to
arrange freely; explicit coordinates are always respected.

## Driving inputs

The **I/O Status** panel lists every `Input` component above the output table.

- **1-bit input** — a checkbox.
- **Bus input** — one button per bit, MSB on the left, plus the numeric field.
  Click a `0` to make it a `1` and back again; the number follows, and typing a
  number re-lights the bits. A bit reads `bit 3 (place value 8) — high, click to
  toggle` on hover, and what is shown is the value the engine actually holds:
  the simulator masks an input to its width, so typing `20` into a 4-bit input
  settles at `4` (`0100`) and the row says so instead of showing `20`.
  Buses up to 32 bits are supported; the bit squares wrap inside the panel.
  A focused bit toggles with `Space`, and stays focused while you flip it.

Everything else in the row updates too: the canvas ghost of the input, the
outputs, and the waveform traces.

## Inspecting a component

Click a component to open the inspector. Available fields depend on type:

| Field | Components |
| --- | --- |
| Label | all |
| Width (1–32) | `input`, `constant`, `output` |
| Value | `input`, `constant` |
| Bits (1–32) | all bus components |
| Period | `clock` |
| Delay (0–64 steps) | anything that computes an output from an input |
| Subcircuit + **Edit subcircuit** | sub instances |

## Waveforms

Press **Run** to record. The waveform panel lists every output pin
(`comp.pin`, including sub internals like `ha1/sum`):

- Check/uncheck signals to show or hide their lanes.
- Wheel to zoom time, drag to pan.
- Bus lanes plot a value bar with `0x…` hex labels.

### Seeing all the traces at once

A big circuit records a lot of signals — the 4-bit ALU records 80 — and at the
comfortable 26px row height that is 2100px of canvas, so you see a handful of
traces and scroll for two thousand pixels to reach the rest. Three things fix
that:

- **Fit rows** (in the panel header) compresses the rows until every visible
  trace is on screen at once, and grows the panel if anything still hangs below
  the fold. Press it again to go back.
- **Ctrl+wheel** over the plot zooms rows up and down (4px to 48px), keeping the
  row under the cursor under the cursor. Plain wheel still zooms time.
- **Hovering** names a trace: the row is highlighted, a cursor marks the sample,
  and a badge reads `alu.add.sum = 0x5`. This matters when rows are too small to
  carry their labels — below 11px the name column goes away and the plot reclaims
  that space, and below 14px bus lanes drop their `0x…` labels.

Row height is remembered per browser. Rows stop at 4px because below that the
high and low levels land on the same pixel; measured at the floor they are still
three device pixels apart, which is the least that reads as a waveform. If even
that will not fit — 80 traces want about 350px of plot, and with the legend and
tabs row about 460px of panel — the panel says so rather than quietly leaving
traces below the fold: tick fewer signals, or make the window taller.

## Propagation delays

By default digisim settles in zero time: press **Run** and every gate's new
value is already there. Give a component a **Delay** (steps) in the inspector —
it then shows a `t+N` badge on canvas — and switch **Delays** on in the toolbar,
and its outputs appear that many steps *after* they change.

That unlocks the things instant settling hides:

- **Ripple timing** — a ripple counter's bits stop moving in the same step and
  stagger one after another, the way the real device does.
- **Hazards** — a static-1 hazard on `Y = A·B + Ā·C` becomes a visible glitch
  pulse while the two paths race each other.
- **Ring oscillators** — a NOT wired back to its own input is a combinational
  loop and raises *"circuit did not settle"*; with `Delay = 1` it toggles once
  per step instead.

Worth knowing:

- **Run enough steps.** A delayed output only appears once its delay has
  elapsed, so **Run** quietly extends the run to cover the slowest `Delay` in
  the circuit (a toast says when it does). **Step** still advances exactly one.
- **A pulse narrower than the delay never propagates**: if a signal changes and
  comes back before the delay elapses, the change is cancelled — like a real
  gate.
- Off is not just "delays of 0": with the toggle off the engine takes its
  original instant-settle path, so nothing about existing behaviour changes.
- The **truth table** always settles instantly — it asks what the circuit
  settles *to*, not when it gets there.
- On the command line, `--delays` does the same thing:
  `python -m digisim run circuit.json --steps 20 --delays --wave`.

## Subcircuits

Subcircuits are how a drawing becomes a design you can keep building on: build a
part once, place it as many times as you like, and every instance follows the
definition.

A definition is an ordinary circuit whose `input`/`output` components are its
pins. **The component's name is the port name** — what appears on every
instance — so naming ports is the first thing to get right.

1. **New sub** → name it → you're inside the definition's editor (blue
   "Editing subcircuit" bar). Or select some components you have already drawn
   and press **Encapsulate** (see below), which is usually faster.
2. Add `Input` / `Output` components to define ports, wire up the logic.
3. **Name the ports.** Select a port and type in the inspector's **Port** field.
   **Label** is only the text drawn inside the definition; **Port** is the pin
   name on every instance, and renaming it rewrites the wires inside the
   definition *and* every wire attached to every instance anywhere in the design.
   A name is `A–Z a–z 0–9 _`, starting with a letter or `_`, and must be unused
   in that definition — a name that is already taken is refused, not renamed.
4. **Arrange the ports to set the pin order.** Pins are ordered by where the
   ports sit: top to bottom, then left to right. Drag a port up or down and the
   pins on every instance follow. (Definitions with no coordinates at all, such
   as hand-written JSON, fall back to alphabetical.)
5. **Width** on a port makes it a bus port, drawn with a square pin marker. The
   width has to match the net and whatever it meets inside — a 4-bit port
   feeding a single-bit gate is refused with a width-mismatch error naming the
   wire. Use `Split` / `Merge` to cross between a bus and individual bits, and
   note that a *driven* input port simply hands its driver to the internals, so
   there the driver's width is what counts.
6. **Done** validates and returns to the top level; the definition now has a
   dashed button in the **Sub** palette.
7. Place instances; **double-click** any instance (or inspector → **Edit
   subcircuit**) to edit the definition again — all instances update.
8. **Rename** and **Duplicate** are on the definition bar. Renaming updates every
   instance; duplicating copies the definition (not its instances), which is the
   quickest way to start a variant — a 4-bit slice from a 1-bit one. **Delete
   subcircuit** removes the definition and every instance.

**Encapsulate** turns a piece of a drawing into a reusable part. Marquee-select
the components (Shift-click adds to the selection), press **Encapsulate** in the
toolbar, name the block: the selected components move into a new definition, the
wires that crossed the boundary become **ports named after the net that
crosses** — so encapsulating the guts of a full adder gives you ports called
`a`, `b`, `cin`, `sum` — and a single instance is left where they were. One net
becomes one port however many places it fans out to, and new ports land on the
block's edges at the height of the pin they serve, so the pins come out in a
sensible order. Everything is still editable afterwards: rename the ports, drag
them into the order you want. Encapsulating refuses to swallow the ports of the
definition you are editing, since other instances are wired to those.

Definitions may nest, to any depth: the **4-bit Ripple Adder** example is a half
adder, a full adder built from two of them, and four full adder slices with the
carry rippling between them — one definition each, no copied gates.

Instance ports appear in waveforms and outputs as `instance.port`, and nested
internals stay observable all the way down (`fa0/ha1/xg.out` is the XOR inside
the half adder inside slice 0). Renaming a port is a **single undo step** that
covers every scope at once, so `Ctrl+Z` inside a definition cannot leave an
instance wired to a port that no longer exists.

## Keyboard summary

| Key | Action |
| --- | --- |
| `Delete` / `Backspace` | delete selection (whole multi-selection) |
| `Esc` | dismiss pending wire / cancel placement / deselect |
| `Space` (hold) | next canvas drag pans instead of marquee-selecting |
| `Ctrl+Z` | undo |
| `Ctrl+Shift+Z`, `Ctrl+Y` | redo |
| `Shift+F` | fit the whole circuit in the canvas |
| `Alt+W` | expand / restore the bottom panel |
| `Alt+B` | hide / show the bottom panels |
| `Alt+E` | collapse / show the examples bar |
| `Ctrl+wheel` over the waveform | zoom rows (plain wheel zooms time) |
| double-click sub instance | edit its definition |

With the resize strip between the canvas and the bottom panel focused
(`Tab` reaches it): `↑` / `↓` resize, `Shift` for bigger steps, `Home` resets,
`Enter` toggles expanded.

## Error messages

Bad edits (width mismatches, dangling ports, oscillation) show as a red
banner and **revert** to the last valid circuit — nothing is ever lost, and
undo/redo covers the rest.
