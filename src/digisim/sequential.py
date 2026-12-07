"""Edge-triggered sequential logic: flip-flops.

A flip-flop samples its data inputs on the rising edge of its ``C`` (clock)
input pin. The simulation calls :meth:`on_edge` at that moment; between edges
:meth:`evaluate` simply reports the stored state on ``Q``.
"""

from __future__ import annotations

from digisim.core import Component


class FlipFlop(Component):
    """Base class for edge-triggered flip-flops."""

    type = "flip_flop"
    input_pins = ("C",)
    output_pins = ("Q",)

    def __init__(self, id: str, label: str | None = None) -> None:
        super().__init__(id, label)
        self.state = False

    def evaluate(self, time: int) -> dict[str, bool]:
        return {"Q": self.state}

    def on_edge(self) -> None:
        """Sample inputs and update state. Called on a rising clock edge."""
        raise NotImplementedError

    def reset(self) -> None:
        self.state = False


class DFF(FlipFlop):
    """D flip-flop: Q follows D on the rising clock edge."""

    type = "d_ff"
    input_pins = ("C", "D")

    def on_edge(self) -> None:
        self.state = bool(self.inputs["D"])


class TFF(FlipFlop):
    """T flip-flop: toggles Q when T is high at the rising clock edge."""

    type = "t_ff"
    input_pins = ("C", "T")

    def on_edge(self) -> None:
        if self.inputs["T"]:
            self.state = not self.state


class JKFF(FlipFlop):
    """JK flip-flop: the classic set/reset/toggle/hold device."""

    type = "jk_ff"
    input_pins = ("C", "J", "K")

    def on_edge(self) -> None:
        j, k = bool(self.inputs["J"]), bool(self.inputs["K"])
        if j and not k:
            self.state = True
        elif k and not j:
            self.state = False
        elif j and k:
            self.state = not self.state
        # J = K = 0: hold


class SRFF(FlipFlop):
    """Edge-triggered SR flip-flop.

    ``S=R=1`` is an invalid combination; this implementation resolves it to
    the reset state (Q = 0).
    """

    type = "sr_ff"
    input_pins = ("C", "S", "R")

    def on_edge(self) -> None:
        s, r = bool(self.inputs["S"]), bool(self.inputs["R"])
        if s and not r:
            self.state = True
        elif r and not s:
            self.state = False
        elif s and r:
            self.state = False  # invalid: resolve to reset
        # S = R = 0: hold


FLIP_FLOP_TYPES: dict[str, type[Component]] = {
    "d_ff": DFF,
    "t_ff": TFF,
    "jk_ff": JKFF,
    "sr_ff": SRFF,
}