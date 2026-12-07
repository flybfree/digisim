"""Recording and querying signal history (waveforms)."""

from __future__ import annotations


class WaveformRecorder:
    """Stores a snapshot of every output pin for each simulation step."""

    def __init__(self) -> None:
        self._samples: list[tuple[int, dict[str, bool]]] = []

    def record(self, time: int, snapshot: dict[str, bool]) -> None:
        self._samples.append((time, dict(snapshot)))

    def clear(self) -> None:
        self._samples.clear()

    @property
    def samples(self) -> list[tuple[int, dict[str, bool]]]:
        return list(self._samples)

    def signals(self) -> list[str]:
        """All recorded signal names, sorted."""
        names: set[str] = set()
        for _, snapshot in self._samples:
            names.update(snapshot)
        return sorted(names)

    def series(self, signal: str) -> list[tuple[int, bool]]:
        """[(time, value)] for one signal."""
        return [
            (time, snapshot[signal])
            for time, snapshot in self._samples
            if signal in snapshot
        ]