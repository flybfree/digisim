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

Propagation delay is opt-in: ``Simulation(circuit, delays=True)`` makes a
component's output changes appear ``comp.delay`` steps *after* they are
computed instead of instantly, which is what makes ripple timing and hazards
visible. See :meth:`Simulation._settle_timed`. With ``delays=False`` (the
default) the loop is exactly the instant one, and a component's ``delay``
field is ignored entirely.
"""

from __future__ import annotations

import heapq
from collections import deque

from digisim.core import OscillationError
from digisim.sequential import FlipFlop
from digisim.waveforms import WaveformRecorder

MAX_SETTLE_ITERS = 100_000


class Simulation:
    def __init__(self, circuit, delays: bool = False) -> None:
        self.circuit = circuit
        # When False, every component is instant regardless of its ``delay``
        # field and settling runs the classic run-to-fixed-point loop.
        self.delays = bool(delays)
        self.time = 0
        self.recorder = WaveformRecorder()
        # Clock-pin values as of the last settled state, used to detect
        # rising edges. Initialized from the power-on settle so that a
        # clock which starts high does not register a phantom edge.
        self._clock_baseline: dict[str, bool] = {}
        # Delayed publications waiting to become visible: a heap of
        # (due_time, sequence, comp_id, pin, value). The sequence keeps the
        # order deterministic for events scheduled in the same step.
        self._pending: list[tuple[int, int, str, str, object]] = []
        self._sequence = 0
        # (comp_id, pin) -> the value the pin is *headed for*, i.e. the
        # payload of its newest scheduled event. A queued event whose value
        # no longer matches has been superseded and is dropped when popped,
        # so a change that reverses itself before the delay elapses never
        # publishes.
        self._scheduled: dict[tuple[str, str], object] = {}
        self.settle()
        self._sync_clock_baseline()

    def set_delays(self, enabled: bool) -> None:
        """Switch delay modelling on or off, dropping any in-flight events.

        Turning it off mid-run is safe: the next settle recomputes every
        output from the current inputs, so the circuit snaps straight to its
        instant-settle state rather than freezing with unpublished changes.
        """
        enabled = bool(enabled)
        if enabled == self.delays:
            return
        self.delays = enabled
        self._pending.clear()
        self._scheduled.clear()

    @property
    def flip_flops(self) -> list[FlipFlop]:
        return [c for c in self.circuit.components if isinstance(c, FlipFlop)]

    def _sync_clock_baseline(self) -> None:
        self._clock_baseline = {
            ff.id: ff.inputs.get("C", False) for ff in self.flip_flops
        }

    def settle(self) -> None:
        """Propagate signals until every component is stable."""
        if self.delays:
            self._settle_timed()
        else:
            self._settle_instant()

    def _settle_instant(self) -> None:
        """The classic settle: every output change is published at once."""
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

    def _settle_timed(self) -> None:
        """Settle with propagation delays modelled.

        A component with ``delay == 0`` behaves exactly as in the instant
        loop: its new outputs publish now and its dependents are re-queued, so
        zero-delay combinational cones still reach a fixed point and a
        zero-delay loop still raises :class:`OscillationError`.

        A component with ``delay > 0`` instead schedules each changed output
        to become visible at ``time + delay``. This settle leaves it
        unpublished — downstream keeps reading the old value — and a later
        step picks the event up once it is due. Feedback through a delayed
        component therefore toggles from step to step instead of never
        settling, which is how a real ring oscillator behaves.
        """
        queue = deque(comp.id for comp in self.circuit.components)
        pending = set(queue)
        iters = 0

        def enqueue(comp_id: str) -> None:
            if comp_id not in pending:
                pending.add(comp_id)
                queue.append(comp_id)

        def fire_due() -> bool:
            """Publish every scheduled change that has become due."""
            fired = False
            while self._pending and self._pending[0][0] <= self.time:
                _, _, comp_id, pin, value = heapq.heappop(self._pending)
                if self._scheduled.get((comp_id, pin)) != value:
                    continue  # superseded while in flight: never publishes
                comp = self.circuit.component(comp_id)
                if comp.outputs.get(pin) == value:
                    continue
                comp.outputs[pin] = value
                for dep_id in self.circuit.dependents.get((comp_id, pin), ()):
                    enqueue(dep_id)
                fired = True
            return fired

        # Changes scheduled by an earlier step can be due by now; publishing
        # them may make further components want to change.
        fire_due()

        while True:
            while queue:
                if iters >= MAX_SETTLE_ITERS:
                    raise OscillationError(
                        "circuit did not settle; check for a combinational "
                        "loop or an unstable latch (a loop built only of "
                        "zero-delay components never settles; give one of "
                        "its components a delay to model an oscillator)"
                    )
                iters += 1
                comp_id = queue.popleft()
                if comp_id not in pending:
                    continue
                pending.discard(comp_id)
                comp = self.circuit.component(comp_id)
                self.circuit.apply_input_wires(comp_id)
                for pin, value in comp.evaluate(self.time).items():
                    key = (comp_id, pin)
                    if self._scheduled.get(key, comp.outputs.get(pin)) == value:
                        continue  # already there, or already heading there
                    if comp.delay > 0:
                        self._scheduled[key] = value
                        self._sequence += 1
                        heapq.heappush(
                            self._pending,
                            (
                                self.time + comp.delay,
                                self._sequence,
                                comp_id,
                                pin,
                                value,
                            ),
                        )
                    else:
                        # Published immediately, so the pin has arrived: drop any
                        # in-flight marker to keep it from going stale.
                        self._scheduled.pop(key, None)
                        comp.outputs[pin] = value
                        for dep_id in self.circuit.dependents.get(
                            (comp_id, pin), ()
                        ):
                            enqueue(dep_id)
            if not fire_due():
                return

    def step(self) -> None:
        """Advance one simulation step (one clock evaluation).

        Settling at the new time first publishes whatever delayed output
        changes have become due, which is what turns a component's ``delay``
        into a visible lag in the waveform. Then every flip-flop whose clock
        input ``C`` rose since the last settled state fires :meth:`on_edge`.
        Edges can cascade within one step (e.g. a ripple counter), so this
        repeats until no further rising edges appear.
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
        # A reset must also drop changes still waiting to become visible,
        # otherwise an old delayed publication would land on the fresh state.
        self._pending.clear()
        self._scheduled.clear()
        self.settle()
        self._sync_clock_baseline()