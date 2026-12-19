"""Watch the screen until a long task (IDE agent, install, render…) goes quiet, then alert the phone."""

from __future__ import annotations

import threading
import time
from typing import Any

import ai
import i18n
import screen
from events import EVENTS
from i18n import t as tr

SAMPLE_W = 192          # tiny frames are enough to notice activity
CHANGE_RATIO = 0.005    # >0.5% of sampled pixels changed = still working
START_GRACE = 90        # seconds to wait for any activity at all
MAX_AI_CHECKS = 4

JUDGE_PROMPT = """A long-running task was being watched on this Windows screen: "{label}".
The screen has stopped changing. Look at the screenshot and answer with ONE JSON object only:
{{"done": true|false, "summary": "<one short sentence in {language}: the outcome, or what it is waiting for>"}}
"done" is false only if it is clearly still working (spinner, progress bar, "generating", "running")."""


def clean_region(region: Any) -> tuple[float, float, float, float] | None:
    """[x, y, w, h] as fractions of the screen, or None for the whole screen."""
    try:
        x, y, w, h = (min(1.0, max(0.0, float(v))) for v in region)
    except (TypeError, ValueError):
        return None
    w, h = min(w, 1.0 - x), min(h, 1.0 - y)
    if w < 0.02 or h < 0.02 or (w > 0.98 and h > 0.98):
        return None
    return x, y, w, h


def crop_green(w: int, h: int, bgra: bytes, region: tuple[float, float, float, float] | None) -> bytes:
    """The green channel of every other pixel, inside the region only."""
    if not region:
        return bgra[1::8]
    rx, ry, rw, rh = region
    x0, y0 = int(rx * w), int(ry * h)
    x1, y1 = max(x0 + 1, min(w, int((rx + rw) * w))), max(y0 + 1, min(h, int((ry + rh) * h)))
    out = bytearray()
    for y in range(y0, y1):
        out += bgra[(y * w + x0) * 4 + 1:(y * w + x1) * 4:8]
    return bytes(out)


def _grab(region: tuple[float, float, float, float] | None = None) -> bytes:
    w, h, bgra = screen.capture_bgra(SAMPLE_W, draw_cursor=False)
    return crop_green(w, h, bgra, region)


def _changed(a: bytes, b: bytes) -> float:
    n = min(len(a), len(b))
    if n == 0:
        return 1.0
    diff = sum(1 for x, y in zip(a[:n], b[:n]) if abs(x - y) > 24)
    return diff / n


class ScreenWatch:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.state: dict[str, Any] = {"running": False, "label": ""}

    def status(self) -> dict[str, Any]:
        with self._lock:
            st = dict(self.state)
        if st.get("running") and st.get("started"):
            st["elapsed"] = int(time.time() - st["started"])  # the phone's clock may differ from this PC's
        return st

    def start(self, label: str, minutes: float = 45, quiet: float = 20, region: Any = None, mode: str = "quiet") -> dict[str, Any]:
        """mode "quiet": alert when the screen (or the region) stops changing; "change": alert when it changes."""
        self.stop()
        self._stop.clear()
        minutes = max(1.0, min(float(minutes or 45), 240.0))
        quiet = max(8.0, min(float(quiet or 20), 300.0))
        area = clean_region(region) if region else None
        mode = mode if mode in ("quiet", "change") else "quiet"
        with self._lock:
            self.state = {"running": True, "label": label, "started": time.time(), "mode": mode, "region": list(area) if area else None}
        self._thread = threading.Thread(target=i18n.bound(self._loop), args=(label, minutes * 60, quiet, area, mode), daemon=True)
        self._thread.start()
        print(f"[watch] watching: {label}")
        return self.status()

    def stop(self) -> None:
        self._stop.set()
        t = self._thread
        if t and t.is_alive() and t is not threading.current_thread():
            t.join(timeout=3)
        with self._lock:
            self.state["running"] = False

    def _loop(self, label: str, max_seconds: float, quiet: float, region: Any = None, mode: str = "quiet") -> None:
        t0 = time.time()
        try:
            prev = _grab(region)
            active = False
            last_change = time.time()
            ai_checks = 0
            while not self._stop.wait(2.0):
                now = time.time()
                if now - t0 > max_seconds:
                    if mode == "change":
                        EVENTS.push("watch_timeout", tr(f"ما تغيّر شي: {label}", f"Nothing changed: {label}"),
                                    tr(f"مرّت {int(max_seconds // 60)} دقيقة والمنطقة على حالها",
                                       f"{int(max_seconds // 60)} minutes passed and the area looks the same"))
                        return
                    EVENTS.push("watch_timeout", tr(f"ما زال يعمل: {label}", f"Still working: {label}"),
                                tr(f"مرّت {int(max_seconds // 60)} دقيقة ولم يتوقف التغيير على الشاشة",
                                   f"{int(max_seconds // 60)} minutes passed and the screen is still changing"))
                    return
                cur = _grab(region)
                if mode == "change":
                    if _changed(prev, cur) > CHANGE_RATIO * 2:
                        mins = int((time.time() - t0) // 60)
                        EVENTS.push("watch_done", tr(f"تغيّرت: {label}", f"Changed: {label}"),
                                    tr("تغيّرت المنطقة اللي تراقبها", "The area you were watching changed") + f" ({mins} " + tr("د", "min") + ")")
                        return
                    continue
                if _changed(prev, cur) > CHANGE_RATIO:
                    active = True
                    last_change = now
                prev = cur
                if not active:
                    if now - t0 > START_GRACE:
                        EVENTS.push("watch_done", label, tr("لم ألاحظ أي نشاط على الشاشة — ربما انتهى بسرعة",
                                                           "No activity seen on the screen — it may have finished quickly"))
                        return
                    continue
                if now - last_change < quiet:
                    continue
                verdict = self._judge(label) if ai_checks < MAX_AI_CHECKS else None
                ai_checks += 1
                if verdict and verdict.get("done") is False:
                    last_change = time.time()  # the model sees it still working: keep watching
                    continue
                summary = (verdict or {}).get("summary") or tr("توقفت الشاشة عن التغيّر", "The screen stopped changing")
                mins = int((time.time() - t0) // 60)
                EVENTS.push("watch_done", tr(f"✓ انتهى: {label}", f"✓ Finished: {label}"), f"{summary} ({mins} " + tr("د", "min") + ")")
                return
        except Exception as exc:
            EVENTS.push("watch_error", tr(f"تعذرت مراقبة: {label}", f"Could not watch: {label}"), str(exc))
        finally:
            with self._lock:
                self.state["running"] = False

    @staticmethod
    def _judge(label: str) -> dict[str, Any] | None:
        if not ai.enabled():
            return None
        try:
            img, mime = screen.capture_b64(1024)
            reply = ai.complete(JUDGE_PROMPT.format(label=label, language=i18n.language_name()), [{"role": "user", "content": "Is it finished?"}],
                                images=[(img, mime)], effort="low", max_tokens=2000)
            return ai.parse_json(reply)
        except Exception:
            return None


WATCH = ScreenWatch()
