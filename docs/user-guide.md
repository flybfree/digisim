# User guide

The web UI has four regions: the **palette** and **toolbar** on top, the
**canvas** in the middle, and **Outputs / Waveform / Truth table** panels at
the bottom.

## The canvas

| Action | How |
| --- | --- |
| Place a component | Click a palette button, then click the canvas |
| Wire pins | Drag from any pin dot to a pin dot on another component |
| Select | Click a component or wire |
| Multi-select | Drag on empty canvas to draw a **marquee**; Shift+click toggles parts in/out of the set |
| Group move | Drag any selected component — the whole selection moves together (one undo step) |
| Align / distribute | With 2+ components selected, the floating **align bar** (top-left) aligns edges/centers; `↔`/`↕` distribute needs 3+ |
| Move | Drag a component (snaps to the grid) |
| Delete | Select + `Delete` / `Backspace`, or the inspector's **Delete** (works on the whole multi-selection) |
| Pan | Space+drag or middle-button drag |
| Zoom | Mouse wheel (20%–300%) |
| Cancel placement | Right-click or `Esc` |
| Undo / redo | `Ctrl+Z` / `Ctrl+Shift+Z` (or `Ctrl+Y`), or the toolbar buttons |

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
- **Truth table** enumerates the circuit's 1-bit inputs (max 6; bus inputs
  hold their current value).
- **New sub** creates a subcircuit definition and enters its editor.
- **Shapes / ANSI boxes** toggles the ANSI/IEEE Std 91 gate symbol style
  (distinctive shapes vs rectangles labelled `&`, `≥1`, `=1`, `1`); the
  choice is remembered.
- **Export** downloads the circuit as JSON; **Import** loads a file.
- **Examples** (bottom of canvas): half adder, SR latch, ripple counter,
  4-bit register, 4-bit adder, full adder, DMUX router.

When a loaded circuit (example or imported JSON) has no `x`/`y` coordinates,
the editor **auto-lays it out**: sources on the left, logic in the middle,
outputs on the right, and feedback pairs — latches and other loops — stacked
vertically in one column so they stay together. Drag anything afterwards to
arrange freely; explicit coordinates are always respected.

## Inspecting a component

Click a component to open the inspector. Available fields depend on type:

| Field | Components |
| --- | --- |
| Label | all |
| Width (1–32) | `input`, `constant`, `output` |
| Value | `input`, `constant` |
| Bits (1–32) | all bus components |
| Period | `clock` |
| Subcircuit + **Edit subcircuit** | sub instances |

The Inputs panel lets you toggle primary inputs while simulating: checkboxes
for 1-bit, number fields for buses (accept decimal).

## Waveforms

Press **Run** to record. The waveform panel lists every output pin
(`comp.pin`, including sub internals like `ha1/sum`):

- Check/uncheck signals to show or hide their lanes.
- Wheel to zoom time, drag to pan.
- Bus lanes plot a value bar with `0x…` hex labels.

## Subcircuits

A definition is an ordinary circuit whose `input`/`output` components are its
pins (pin name = component id).

1. **New sub** → name it → you're inside the definition's editor (blue
   "Editing subcircuit" bar).
2. Add `Input` / `Output` components to define ports, wire up the logic.
3. **Done** validates and returns to the top level; the definition now has a
   dashed button in the **Sub** palette.
4. Place instances; **double-click** any instance (or inspector → **Edit
   subcircuit**) to edit the definition again — all instances update.
5. **Delete subcircuit** removes the definition and every instance.

Definitions may nest. Instance ports appear in waveforms/outputs as
`instance.port`.

## Keyboard summary

| Key | Action |
| --- | --- |
| `Delete` / `Backspace` | delete selection (whole multi-selection) |
| `Esc` | cancel placement / deselect |
| `Space` (hold) | next canvas drag pans instead of marquee-selecting |
| `Ctrl+Z` | undo |
| `Ctrl+Shift+Z`, `Ctrl+Y` | redo |
| double-click sub instance | edit its definition |

## Error messages

Bad edits (width mismatches, dangling ports, oscillation) show as a red
banner and **revert** to the last valid circuit — nothing is ever lost, and
undo/redo covers the rest.
