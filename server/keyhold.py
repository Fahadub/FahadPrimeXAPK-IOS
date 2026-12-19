"""Keys held down from the phone's game pad.

A game needs a key to stay down while a button is held (walk while W is down), so the phone sends
"down" and "up" separately. A touch can end without its "up" ever arriving (the phone locks, the
network drops), so the phone repeats "down" every second or two while a button is held, and any key
that has not been repeated for STALE seconds is let go. A key can never stay stuck for long.
"""

from __future__ import annotations

import string
import threading
import time

import winapi

# what a game pad may hold: letters, digits and the usual game keys. Nothing that opens menus or runs things.
ALLOWED = frozenset(string.ascii_lowercase) | frozenset(string.digits) | frozenset(
    {"space", "shift", "ctrl", "alt", "tab", "esc", "enter", "backspace", "up", "down", "left", "right"})
STALE = 4.0


class HeldKeys:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._held: dict[str, float] = {}
        self._watcher: threading.Thread | None = None

    def held(self) -> list[str]:
        with self._lock:
            return sorted(self._held)

    def down(self, name: str) -> bool:
        name = name.lower()
        if name not in ALLOWED:
            return False
        with self._lock:
            new = name not in self._held
            self._held[name] = time.monotonic()
            if self._watcher is None or not self._watcher.is_alive():
                self._watcher = threading.Thread(target=self._watch, daemon=True)
                self._watcher.start()
        if new:
            winapi.key_down(name, scancode=True)
        return True

    def up(self, name: str) -> bool:
        name = name.lower()
        with self._lock:
            had = self._held.pop(name, None) is not None
        if had:
            winapi.key_up(name, scancode=True)
        return had

    def release_all(self) -> None:
        with self._lock:
            names = list(self._held)
            self._held.clear()
        for name in names:
            winapi.key_up(name, scancode=True)

    def release_stale(self, now: float | None = None) -> list[str]:
        now = time.monotonic() if now is None else now
        with self._lock:
            stale = [k for k, t in self._held.items() if now - t > STALE]
            for k in stale:
                del self._held[k]
        for k in stale:
            winapi.key_up(k, scancode=True)
        return stale

    def _watch(self) -> None:
        while True:
            time.sleep(0.5)
            self.release_stale()
            with self._lock:
                if not self._held:
                    self._watcher = None
                    return


HELD = HeldKeys()
