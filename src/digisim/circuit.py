"""Circuit assembly, validation, and JSON (de)serialization."""

from __future__ import annotations

import copy
import json
from pathlib import Path

from digisim.core import (
    CircuitError,
    Component,
    Constant,
    HexDisplay,
    Input,
    LedBank,
    Output,
    SevenSegment,
    SwitchBank,
    Wire,
    _bits_to_int,
)
from digisim.core import Clock as ClockComponent
from digisim.buses import BUS_TYPES
from digisim.gates import GATE_TYPES
from digisim.hierarchy import flatten_json, has_hierarchy
from digisim.sequential import FLIP_FLOP_TYPES

COMPONENT_TYPES: dict[str, type[Component]] = {
    **GATE_TYPES,
    **FLIP_FLOP_TYPES,
    **BUS_TYPES,
    "input": Input,
    "switch_8": SwitchBank,
    "led_8": LedBank,
    "output": Output,
    "seven_seg": SevenSegment,
    "seven_seg_hex": HexDisplay,
    "constant": Constant,
    "clock": ClockComponent,
}


def _spec_value(spec: dict) -> int:
    """Read a component ``value`` field, accepting legacy booleans."""
    value = spec.get("value", 0)
    if isinstance(value, bool):
        return 1 if value else 0
    return int(value)


def _spec_delay(spec: dict) -> int:
    """Read a component ``delay`` field: a non-negative count of steps.

    Delays only take effect when the simulation is run with ``delays=True``;
    the default of 0 keeps a component instant.
    """
    value = spec.get("delay", 0)
    if isinstance(value, bool) or not isinstance(value, int):
        raise CircuitError(
            f"component delay must be an integer number of steps, got {value!r}"
        )
    if value < 0:
        raise CircuitError(f"component delay must be >= 0, got {value}")
    return value


def build_component(spec: dict) -> Component:
    """Instantiate one component from a JSON spec dict."""
    if not isinstance(spec, dict):
        raise CircuitError("each component must be an object")
    type_name = spec.get("type")
    cls = COMPONENT_TYPES.get(type_name)
    if cls is None:
        raise CircuitError(f"unknown component type: {type_name!r}")
    comp_id = spec.get("id")
    if not isinstance(comp_id, str) or not comp_id:
        raise CircuitError(f"component {type_name!r} needs a non-empty string id")
    label = spec.get("label")
    if type_name in ("input", "constant"):
        comp: Component = cls(
            comp_id,
            label,
            value=_spec_value(spec),
            width=int(spec.get("width", 1)),
        )
    elif type_name == "switch_8":
        comp = cls(comp_id, label, value=_spec_value(spec))
    elif type_name == "output":
        comp = cls(comp_id, label, width=int(spec.get("width", 1)))
    elif type_name == "clock":
        comp = cls(comp_id, label, period=int(spec.get("period", 2)))
    elif type_name in BUS_TYPES:
        comp = cls(comp_id, label, bits=int(spec.get("bits", 4)))
    else:
        comp = cls(comp_id, label)
    if spec.get("x") is not None:
        comp.x = float(spec["x"])
    if spec.get("y") is not None:
        comp.y = float(spec["y"])
    comp.delay = _spec_delay(spec)
    return comp


class Circuit:
    """A list of components plus the wires connecting them.

    Always flat (no ``sub`` components): :meth:`from_json` expands
    subcircuit instances via :func:`digisim.hierarchy.flatten_json` and
    keeps the original payload as :attr:`source` for round-tripping.
    """

    def __init__(
        self,
        components: list[Component],
        wires: list[Wire],
        name: str = "circuit",
        source: dict | None = None,
    ) -> None:
        self.name = name
        self.components = list(components)
        self.wires = list(wires)
        self.source = source
        self._by_id = {c.id: c for c in self.components}
        # Reverse index: (source comp, source pin) -> target comp ids.
        self.dependents: dict[tuple[str, str], list[str]] = {}
        # Wires driving each component's input pins, keyed by target comp id.
        self._input_wires: dict[str, list[Wire]] = {}
        self._validate()
        for wire in self.wires:
            self.dependents.setdefault((wire.from_comp, wire.from_pin), []).append(
                wire.to_comp
            )
            self._input_wires.setdefault(wire.to_comp, []).append(wire)

    def _validate(self) -> None:
        if len(self._by_id) != len(self.components):
            raise CircuitError("duplicate component ids")
        driven: set[tuple[str, str]] = set()
        for wire in self.wires:
            src = self._by_id.get(wire.from_comp)
            if src is None:
                raise CircuitError(
                    f"wire source component not found: {wire.from_comp!r}"
                )
            if wire.from_pin not in src.output_pins:
                raise CircuitError(
                    f"component {wire.from_comp!r} has no output pin "
                    f"{wire.from_pin!r}"
                )
            dst = self._by_id.get(wire.to_comp)
            if dst is None:
                raise CircuitError(
                    f"wire target component not found: {wire.to_comp!r}"
                )
            if wire.to_pin not in dst.input_pins:
                raise CircuitError(
                    f"component {wire.to_comp!r} has no input pin "
                    f"{wire.to_pin!r}"
                )
            key = (wire.to_comp, wire.to_pin)
            if key in driven:
                raise CircuitError(
                    f"input pin {wire.to_comp}.{wire.to_pin} is driven by "
                    "more than one wire"
                )
            src_width = src.pin_width("out", wire.from_pin)
            dst_width = dst.pin_width("in", wire.to_pin)
            if src_width != dst_width:
                raise CircuitError(
                    f"width mismatch on wire {wire.from_comp}.{wire.from_pin} "
                    f"({src_width}-bit) -> {wire.to_comp}.{wire.to_pin} "
                    f"({dst_width}-bit)"
                )
            driven.add(key)

    # -- accessors -------------------------------------------------------

    @property
    def by_id(self) -> dict[str, Component]:
        return dict(self._by_id)

    @property
    def input_components(self) -> list[Input]:
        return [c for c in self.components if isinstance(c, Input)]

    @property
    def output_components(self) -> list[Output]:
        return [c for c in self.components if isinstance(c, Output)]

    @property
    def display_components(self) -> list[SevenSegment]:
        return [c for c in self.components if isinstance(c, SevenSegment)]

    @property
    def led_components(self) -> list[LedBank]:
        return [c for c in self.components if isinstance(c, LedBank)]

    def component(self, comp_id: str) -> Component:
        try:
            return self._by_id[comp_id]
        except KeyError:
            raise CircuitError(f"unknown component: {comp_id!r}") from None

    def set_input(self, comp_id: str, value: int | bool) -> None:
        comp = self.component(comp_id)
        if not isinstance(comp, Input):
            raise CircuitError(f"{comp_id!r} is not an input component")
        comp.set(value)

    # -- signal propagation ----------------------------------------------

    def apply_input_wires(self, comp_id: str) -> None:
        """Refresh one component's inputs from its wired sources."""
        comp = self._by_id[comp_id]
        for wire in self._input_wires.get(comp_id, ()):
            comp.inputs[wire.to_pin] = self._by_id[
                wire.from_comp
            ].outputs[wire.from_pin]

    def apply_wires(self) -> None:
        """Refresh every component's inputs (full pass)."""
        for comp_id in self._by_id:
            self.apply_input_wires(comp_id)

    def signal_snapshot(self) -> dict[str, bool | int]:
        """Current value of every output pin, keyed ``comp.pin``.

        Bus pins are reported as ints; 1-bit pins as booleans.
        """
        snapshot: dict[str, bool | int] = {}
        for comp in self.components:
            for pin, value in comp.outputs.items():
                snapshot[f"{comp.id}.{pin}"] = (
                    _bits_to_int(value) if isinstance(value, tuple) else value
                )
        return snapshot

    # -- serialization -----------------------------------------------------

    def to_json(self) -> dict:
        if self.source is not None:
            return copy.deepcopy(self.source)
        return {
            "name": self.name,
            "components": [c.to_json() for c in self.components],
            "wires": [w.to_json() for w in self.wires],
        }

    @classmethod
    def from_json(cls, data: dict) -> Circuit:
        if not isinstance(data, dict):
            raise CircuitError("circuit JSON must be an object")
        hierarchical = has_hierarchy(data)
        flat = flatten_json(data) if hierarchical else data
        components = [build_component(spec) for spec in flat.get("components", [])]
        wires = [Wire.from_json(spec) for spec in flat.get("wires", [])]
        return cls(
            components,
            wires,
            name=flat.get("name", "circuit"),
            source=copy.deepcopy(data) if hierarchical else None,
        )

    @classmethod
    def from_file(cls, path: str | Path) -> Circuit:
        return cls.from_json(json.loads(Path(path).read_text()))