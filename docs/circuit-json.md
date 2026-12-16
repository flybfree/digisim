# Circuit JSON format

A circuit is one JSON object. The server and CLI accept it at **POST
/api/circuit** (body) and as the positional file argument of
**`digisim run <circuit.json>`**; the web editor exports this exact shape.

## Top level

```json
{
  "name": "My circuit",
  "components": [ … ],
  "wires": [ … ],
  "subcircuits": { "name": { "components": [ … ], "wires": [ … ] }, … }
}
```

| Key | Required | Meaning |
| --- | --- | --- |
| `name` | no | Display name |
| `components` | yes | Array of component objects |
| `wires` | yes | Array of connections |
| `subcircuits` | no | Map of subcircuit definitions (see below) |

Every component has at least:

```json
{ "id": "a1", "type": "and", "x": 4, "y": 2, "label": "U1" }
```

- `id` — unique within the circuit (or definition); also becomes the pin's
  wire name `id.pin`
- `type` — one of the table below
- `x`, `y` — grid position for the editor; the simulator ignores them
- `label` — optional display name (falls back to `id`, then `type`)
- `delay` — optional, any component that computes outputs from inputs: a
  non-negative count of **steps** its outputs lag. Ignored unless delays are
  enabled (`Simulation(delays=True)`, `"delays": true` on `/api/simulate`,
  `--delays`, or the toolbar **Delays** button)
- extra per-type fields, listed below

## Wires

```json
{ "from": ["a1", "out"], "to": ["b2", "a"] }
```

`from` is a **driver** pin, `to` a **receiver** pin — both as
`[componentId, pinName]`. Pin names come from the tables below: gates expose
inputs `a`/`b` and output `out`; flip-flops `C`/`D`/… and `Q`; sub instances
use their port ids; subcircuit ports use the port component's `id`.

Rules enforced when the circuit loads:

- both endpoints must exist and the direction must be driver → receiver
- no component drives the same pin twice
- a receiver pin accepts at most one wire
- **widths must match**: every pin declares a width (1 for scalars, `width`
  for primary I/O, `bits` for bus parts); mismatched endpoints are rejected

Unconnected input pins read **low**.

## Sources & sinks

| `type` | Pins | Extra fields | Notes |
| --- | --- | --- | --- |
| `input` | out | `width` (int ≥ 1, default 1) | Primary input; the web Inputs panel (checkbox, or per-bit buttons plus a number for a bus) or `POST /api/simulate`'s `inputs` map drive `id.out`. Width > 1 makes it a bus input, and values are masked to `width` like a `constant` |
| `constant` | out | `value` (int or bool, default 0), `width` | Always this value. Values are **masked to `width`**, so `value: 20` at `width: 4` reads 4, not an error |
| `switch_8` | `b7`–`b0` (out) | `value` | Eight toggle switches, one 1-bit pin each. Click them on the canvas or in I/O Status |
| `led_8` | `b7`–`b0` (in) | — | Eight LEDs, one 1-bit pin each; shown on the canvas and in I/O Status |
| `output` | in | `width` | Observable sink; appears in I/O Status panel / waveforms / truth table |
| `seven_seg` | `a`–`g`, `dp` | — | Raw seven-segment LED display, one 1-bit input per LED, active high (`a` top, clockwise to `f`, `g` middle, `dp` decimal point). **Needs a decoder circuit** to show numbers |
| `seven_seg_hex` | `in` (4-bit), `dp` | — | Seven-segment display with a **built-in decoder**: shows `in` as a hex digit 0–F. Display parts have no output pins; they appear on the canvas and in I/O Status, not in waveforms or truth tables |
| `clock` | out | `period` (int ≥ 2, default 2) | Square wave, starts low; high for the second half of each `period`-step cycle (`(time // (period//2)) % 2 == 1`) |

## Combinational gates

Scalar (1-bit). Inputs `a` (and `b` where binary), output `out`.

| `type` | Function |
| --- | --- |
| `and` | `a && b` |
| `or` | `a || b` |
| `not` | `!a` |
| `nand` | `!(a && b)` |
| `nor` | `!(a || b)` |
| `xor` | `a != b` |
| `xnor` | `a == b` |
| `buff` | `a` |

## Flip-flops

All are **rising-edge triggered on their own `C` pin** — clock `C` from a
clock or from another flop's `Q` to build ripple circuits. `Q` holds the
state between edges. Output `Q`; `reset()` (the Reset button) clears state.

| `type` | Inputs | Behaviour at rising `C` |
| --- | --- | --- |
| `d_ff` | `C`, `D` | `Q = D` |
| `t_ff` | `C`, `T` | `T ? Q = !Q : hold` |
| `jk_ff` | `C`, `J`, `K` | `10→1`, `01→0`, `11→toggle`, `00→hold` |
| `sr_ff` | `C`, `S`, `R` | `S` sets, `R` resets, both → `Q = 0` |

## Bus components (multi-bit)

All take **`bits`** (int ≥ 1, default 4). Pins listed as bus-valued carry
`bits`-wide values; scalar pins are 1-bit. Values are MSB-first; the editor
shows hex. The engine only requires ≥ 1; the editor's inspector clamps
**Width** and **Bits** to 1–32.

| `type` | Pins (bus) | Pins (scalar) | Function |
| --- | --- | --- | --- |
| `merge` | `b0…b{bits-1}` → `out` | — | Pack bits, `b0` = LSB |
| `split` | `in` → `b0…b{bits-1}` | — | Unpack, `b0` = LSB |
| `not_n` | `a` → `out` | — | Bitwise NOT |
| `and_n` / `or_n` / `xor_n` | `a`, `b` → `out` | — | Bitwise |
| `adder` | `a`, `b`, `sum` | `cin`, `cout` | `sum = a + b + cin`, `cout` carry-out |
| `mux` | `a`, `b` → `out` | `sel` | `out = sel ? b : a` |
| `dmux` | `in` → `a`, `b` | `sel` | `sel ? (a=0, b=in) : (a=in, b=0)` |

## Subcircuits (`sub`)

`subcircuits` maps a definition name to its circuit body:

```json
{
  "name": "full_adder",
  "components": [
    { "id": "ha1", "type": "sub", "def": "half_adder", "x": 1, "y": 0 }
  ],
  "wires": [ { "from": ["ha1", "sum"], "to": ["s", "in"] } ],
  "subcircuits": {
    "half_adder": {
      "components": [
        { "id": "a",  "type": "input",  "x": 0, "y": 0 },
        { "id": "b",  "type": "input",  "x": 0, "y": 2 },
        { "id": "x1", "type": "xor",    "x": 3, "y": 0 },
        { "id": "a1", "type": "and",    "x": 3, "y": 3 },
        { "id": "sum", "type": "output", "x": 7, "y": 0 },
        { "id": "cout", "type": "output", "x": 7, "y": 3 }
      ],
      "wires": [
        { "from": ["a", "out"], "to": ["x1", "a"] },
        { "from": ["b", "out"], "to": ["x1", "b"] },
        { "from": ["x1", "out"], "to": ["sum", "in"] },
        { "from": ["a", "out"], "to": ["a1", "a"] },
        { "from": ["b", "out"], "to": ["a1", "b"] },
        { "from": ["a1", "out"], "to": ["cout", "in"] }
      ]
    }
  }
}
```

- **Ports are `input` / `output` components inside the definition**; the pin
  name is the component **id** (`ha1` above has pins `a`, `b`, `sum`, `cout`).
- **Port order comes from position**: an instance's pins are ordered by the
  ports' `y` then `x`, then `id`, so the coordinates decide the layout (the
  editor's `hierarchy.js:portsOf` and the server's `hierarchy.py:def_ports` sort
  identically). Two ports with one `id` are rejected: they would be one pin.
- A port's `width` makes it a bus port; the width must match the net at the
  boundary and what it drives inside, like any other wire.
- Instances reference the definition: `{"type": "sub", "def": "half_adder"}`.
- A driven port becomes a wire passthrough during flattening; undriven input
  ports read low. Output ports stay observable as `instance.port`
  (`ha1/sum` in waveforms and the I/O Status panel).
- Definitions may nest (a definition's body may itself have `subcircuits`).
- Errors at load: unknown `def` name, recursive definitions
  (`subcircuit cycle: a -> b -> a`), wires touching nonexistent pins, and a
  port pin driven by more than one wire.

The simulator works on the **flattened** circuit; component ids inside
instances are prefixed `name1/port`, which is what appears in snapshots.

## Validation summary

The server returns **422** with `{"detail": "message"}` when:

- ids are not unique, or `type` is unknown
- `width` / `bits` < 1, a `clock` `period` < 2, or a `delay` that is not a
  non-negative integer
- a wire references a missing component/pin or the wrong pin kind, or a
  receiver pin gets two drivers
- widths mismatch across a wire
- a subcircuit `def` is unknown, definitions are recursive, or a port pin is
  wired wrongly

Range checks are floor-only: the engine rejects `< 1` (and a `period` below 2)
but imposes no upper bound on `width`/`bits`, and out-of-range `value`s are
masked rather than rejected. The 1–32 limit is a **UI** constraint in the
inspector, not a rule of the file format.
