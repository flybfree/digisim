"""The simulation loop.

Settling is event-driven: a work queue holds components whose inputs (or
outputs, for clock/FF state) may have changed. Each component is evaluated
once per queue visit; when its outputs change, its dependents are scheduled.
The queue draining means combinational logic has reached a fixed point,
while a component that keeps getting re-scheduled forever indicates a
combinational loop or an unstable latch, which raises :class:`OscillationError`.

Sequential behavior: after each settle, every flip-flop whose clock input
``C`` rose since the previous step has :meth:`on_edge` called, then the
circuit settles again.
"""

from __future__ import annotations

from collections import deque

from digisim.core import OscillationError
from digisim.sequential import FlipFlop
from digisim.waveforms import WaveformRecorder

MAX_SETTLE_ITERS = 100_000


class Simulation:
    def __init__(self, circuit) -> None:
        self.circuit = circuit
        self.time = 0
        self.recorder = WaveformRecorder()
        # Clock-pin values as of the last settled state, used to detect
        # rising edges. Initialized from the power-on settle so that a
        # clock which starts high does not register a phantom edge.
        self._clock_baseline: dict[str, bool] = {}
        self.settle()
        self._sync_clock_baseline()

    @property
    def flip_flops(self) -> list[FlipFlop]:
        return [c for c in self.circuit.components if isinstance(c, FlipFlop)]

    def _sync_clock_baseline(self) -> None:
        self._clock_baseline = {
            ff.id: ff.inputs.get("C", False) for ff in self.flip_flops
        }

    def settle(self) -> None:
        """Propagate signals until every component is stable."""
        queue = deque(comp.id for comp in self.circuit.components)
        pending = set(queue)
        iters = 0
        while pending:
            if iters >= MAX_SETTLE_ITERS:
                raise OscillationError(
                    "circuit did not settle; check for a combinational "
                    "loop or an unstable latch"
                )
            iters += 1
            comp_id = queue.popleft()
            if comp_id not in pending:
                continue
            pending.discard(comp_id)
            comp = self.circuit.component(comp_id)
            self.circuit.apply_input_wires(comp_id)
            old = comp.outputs
            new = comp.evaluate(self.time)
            if new != old:
                comp.outputs = new
                for pin, value in new.items():
                    if old.get(pin) != value:
                        for dep_id in self.circuit.dependents.get(
                            (comp_id, pin), ()
                        ):
                            if dep_id not in pending:
                                pending.add(dep_id)
                                queue.append(dep_id)

    def step(self) -> None:
        """Advance one simulation step (one clock evaluation).

        After settling, every flip-flop whose clock input ``C`` rose since
        the last settled state fires :meth:`on_edge`. Edges can cascade
        within one step (e.g. a ripple counter), so this repeats until no
        further rising edges appear.
        """
        self.settle()
        while True:
            rising = [
                ff
                for ff in self.flip_flops
                if ff.inputs.get("C", False)
                and not self._clock_baseline.get(ff.id, False)
            ]
            if not rising:
                break
            for ff in rising:
                ff.on_edge()
                # Consume this edge; a full re-sync happens after the loop
                # so cascaded rises (ripple counters) are still detected.
                self._clock_baseline[ff.id] = True
            self.settle()
        self._sync_clock_baseline()
        self.recorder.record(self.time, self.circuit.signal_snapshot())
        self.time += 1

    def run(self, steps: int) -> None:
        for _ in range(steps):
            self.step()

    def reset(self) -> None:
        """Return to the power-on state, keeping externally set inputs."""
        for ff in self.flip_flops:
            ff.reset()
        for comp in self.circuit.components:
            comp.outputs = {pin: comp._zero("out", pin) for pin in comp.output_pins}
        self.time = 0
        self.recorder.clear()
        self.settle()
        self._sync_clock_baseline()