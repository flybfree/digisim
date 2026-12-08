"""Subcircuits (hierarchy): definitions, ports, and flattening.

A circuit JSON may include ``"subcircuits": {name: {components, wires}}``.
Definitions are ordinary circuits whose boundary is formed by ``input`` and
``output`` components: their ids become the subcircuit's port names, and their
positions set the order of an instance's pins (see :func:`def_ports`). A
component of type ``"sub"`` with a ``def`` field instantiates one, e.g.::

    { "id": "ha1", "type": "sub", "def": "half_adder" }

:func:`flatten_json` expands instances into a plain, engine-ready circuit:

* Components are cloned with instance-prefixed ids (``ha1/x1``).
* An output port's ``output`` component is kept (so the port stays
  observable in snapshots/waveforms); external wires that were driven by
  the instance are rewired to that component's output pin.
* A *driven* input port's ``input`` component is dropped and its internal
  consumers are rewired to the external driver. An undriven port stays as
  a (tied-low) input component.

Definitions may nest (a definition may instantiate another definition);
cycles between definitions raise :class:`CircuitError`.
"""

from __future__ import annotations

import copy

from digisim.core import CircuitError

SUB_TYPE = "sub"


def has_hierarchy(data: dict) -> bool:
    """True if the circuit dict uses subcircuit features."""
    return bool(data.get("subcircuits")) or any(
        isinstance(c, dict) and c.get("type") == SUB_TYPE
        for c in data.get("components", [])
    )


def def_ports(def_data: dict) -> tuple[list[str], list[str]]:
    """Port names of a definition: ids of its input/output components.

    Ports are ordered by where they sit in the definition — top to bottom, then
    left to right — rather than by the order they were written, so dragging a
    port in the editor reorders the pins of every instance. The browser's
    ``hierarchy.js:portsOf`` sorts identically; the two must agree, because the
    canvas numbers pins in one order while wires reference them by name.

    A definition cannot have two ports with the same name: they would be one
    pin on every instance, and wires could not say which was meant.
    """
    ports: dict[str, list[dict]] = {"input": [], "output": []}
    for comp in def_data.get("components", []):
        if not isinstance(comp, dict):
            raise CircuitError("each component must be an object")
        if comp.get("type") in ports:
            ports[comp["type"]].append(comp)

    def ordered(kind: str) -> list[str]:
        names: list[str] = []
        for comp in sorted(
            ports[kind], key=lambda c: (c.get("y") or 0, c.get("x") or 0, str(c.get("id")))
        ):
            name = comp.get("id")
            if name in names:
                raise CircuitError(f"duplicate port {name!r} in subcircuit")
            names.append(name)
        return names

    return ordered("input"), ordered("output")


def _wire_endpoints(spec: dict) -> tuple[str, str, str, str]:
    try:
        fc, fp = spec["from"]
        tc, tp = spec["to"]
    except (KeyError, TypeError, ValueError):
        raise CircuitError(f"malformed wire: {spec!r}") from None
    return fc, fp, tc, tp


def flatten_json(data: dict) -> dict:
    """Return a deep-copied circuit dict with all sub instances expanded."""
    if not has_hierarchy(data):
        return copy.deepcopy(data)
    subs = data.get("subcircuits") or {}
    components, wires = _expand(data, "", subs, [])
    return {
        "name": data.get("name", "circuit"),
        "components": components,
        "wires": wires,
    }


def _expand(
    scope: dict,
    prefix: str,
    subs: dict,
    stack: list[str],
) -> tuple[list[dict], list[dict]]:
    """Expand one scope; returns (components, wires) with ids prefixed."""
    components: list[dict] = []
    # Per sub instance: (child comps, child wires, child prefix, ports).
    instances: dict[str, tuple[list, list, str, tuple]] = {}
    for spec in scope.get("components", []):
        if not isinstance(spec, dict):
            raise CircuitError("each component must be an object")
        if spec.get("type") == SUB_TYPE:
            inst_id = spec.get("id")
            def_name = spec.get("def")
            if def_name not in subs:
                raise CircuitError(
                    f"subcircuit not found: {def_name!r} (instance {inst_id!r})"
                )
            if def_name in stack:
                raise CircuitError(
                    "subcircuit cycle: " + " -> ".join([*stack, def_name])
                )
            child_prefix = f"{prefix}{inst_id}/"
            child_comps, child_wires = _expand(
                subs[def_name], child_prefix, subs, [*stack, def_name]
            )
            instances[inst_id] = (
                child_comps,
                child_wires,
                child_prefix,
                def_ports(subs[def_name]),
            )
        else:
            clone = copy.deepcopy(spec)
            clone["id"] = prefix + clone["id"]
            components.append(clone)

    wires: list[dict] = []
    for spec in scope.get("wires", []):
        fc, fp, tc, tp = _wire_endpoints(spec)
        wires.append(
            {"from": [prefix + fc, fp], "to": [prefix + tc, tp]}
        )

    for inst_id, (child_comps, child_wires, child_prefix, (ports_in, ports_out)) in (
        instances.items()
    ):
        _bind_instance(
            prefix + inst_id, child_comps, child_wires, child_prefix,
            ports_in, ports_out, wires, inst_id,
        )
        components.extend(child_comps)
        wires.extend(child_wires)

    return components, wires


def _bind_instance(
    inst_key: str,
    child_comps: list[dict],
    child_wires: list[dict],
    child_prefix: str,
    ports_in: list[str],
    ports_out: list[str],
    wires: list[dict],
    inst_id: str,
) -> None:
    """Rewire a sub instance's boundary in its parent scope."""
    # Validate port names used by this scope's wires.
    for w in wires:
        if w["to"][0] == inst_key and w["to"][1] not in ports_in:
            raise CircuitError(f"instance {inst_id!r} has no input port {w['to'][1]!r}")
        if w["from"][0] == inst_key and w["from"][1] not in ports_out:
            raise CircuitError(
                f"instance {inst_id!r} has no output port {w['from'][1]!r}"
            )

    # Input ports: a driven port drops its internal Input component and
    # hands the external driver to the internal consumers.
    for port in ports_in:
        port_id = child_prefix + port
        drivers = [w for w in wires if w["to"] == [inst_key, port]]
        if len(drivers) > 1:
            raise CircuitError(
                f"input pin {inst_key}.{port} is driven by more than one wire"
            )
        if not drivers:
            continue  # undriven: the Input component stays as a tied input
        driver = drivers[0]
        for w in child_wires:
            if w["from"] == [port_id, "out"]:
                w["from"] = list(driver["from"])
        wires.remove(driver)
        child_comps[:] = [c for c in child_comps if c["id"] != port_id]

    # Output ports: external loads read from the (kept) Output component.
    for port in ports_out:
        port_id = child_prefix + port
        for w in wires:
            if w["from"] == [inst_key, port]:
                w["from"] = [port_id, "out"]
