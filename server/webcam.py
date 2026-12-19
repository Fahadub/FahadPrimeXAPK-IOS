from __future__ import annotations

import base64
import json
import os
import re
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any

MAX_FRAME = 3_000_000
STALE = 2.0
COLLECTION = "Wi-Fi Remote"
SCENE = "Phone camera"
SOURCE = "Phone"
NOWIN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
OBS_EXE = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "obs-studio" / "bin" / "64bit" / "obs64.exe"
OBS_HOME = Path(os.environ.get("APPDATA", str(Path.home()))) / "obs-studio"

BLACK = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1x"
    "eXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAAR"
    "CAAJABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEG"
    "E1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWG"
    "h4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEB"
    "AQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYk"
    "NOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0"
    "tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDz+iiigD//2Q==")

PAGE = b"""<!doctype html>
<html><head><meta charset="utf-8"><title>Wi-Fi Remote camera</title>
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}
img{width:100%;height:100%;object-fit:contain;display:block}</style></head>
<body><img id="v" alt="">
<script>
var v = document.getElementById("v");
function go() { v.src = "/webcam.mjpg?t=" + Date.now(); }
v.onerror = function () { setTimeout(go, 1000); };
go();
</script></body></html>
"""


class Feed:

    def __init__(self) -> None:
        self._cond = threading.Condition()
        self._frame = b""
        self._seq = 0
        self._last = 0.0
        self._times: list[float] = []
        self._bytes: list[tuple[float, int]] = []
        self.size = ""
        self.viewers = 0

    def watch(self, on: bool) -> None:
        with self._cond:
            self.viewers = max(0, self.viewers + (1 if on else -1))

    def put(self, jpeg: bytes, size: str = "") -> None:
        now = time.time()
        with self._cond:
            self._frame, self._seq, self._last = jpeg, self._seq + 1, now
            if re.fullmatch(r"\d{2,5}x\d{2,5}", size or ""):
                self.size = size
            self._times = [t for t in self._times if now - t < 2] + [now]
            self._bytes = [b for b in self._bytes if now - b[0] < 2] + [(now, len(jpeg))]
            self._cond.notify_all()

    def live(self) -> bool:
        return time.time() - self._last < STALE

    def next(self, after: int, timeout: float = 1.0) -> tuple[int, bytes]:
        with self._cond:
            if self._seq == after:
                self._cond.wait(timeout)
            return self._seq, (self._frame if self.live() and self._frame else BLACK)

    def status(self) -> dict[str, Any]:
        now = time.time()
        with self._cond:
            frames = [t for t in self._times if now - t < 2]
            sent = sum(n for t, n in self._bytes if now - t < 2)
            return {"live": self.live(), "fps": round(len(frames) / 2, 1), "kbps": round(sent * 8 / 2 / 1000),
                    "size": self.size, "obs": obs_state()}


FEED = Feed()

_obs_lock = threading.Lock()
_obs_seen = {"at": 0.0, "state": ""}


def obs_installed() -> bool:
    return OBS_EXE.is_file()


def obs_running() -> bool:
    try:
        out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq obs64.exe", "/NH"], capture_output=True,
                             creationflags=NOWIN, timeout=10).stdout
    except (OSError, subprocess.SubprocessError):
        return False
    return b"obs64.exe" in out.lower()


def obs_state() -> str:
    now = time.time()
    if now - _obs_seen["at"] > 3:
        _obs_seen.update(at=now, state="missing" if not obs_installed() else "running" if obs_running() else "off")
    return _obs_seen["state"]


def _canvas() -> tuple[int, int]:
    user = _read_ini(OBS_HOME / "user.ini")
    profile = user.get("ProfileDir", "")
    basic = _read_ini(OBS_HOME / "basic" / "profiles" / profile / "basic.ini") if profile else {}
    try:
        return int(basic.get("BaseCX", 0)) or 1920, int(basic.get("BaseCY", 0)) or 1080
    except ValueError:
        return 1920, 1080


def _read_ini(path: Path) -> dict[str, str]:
    try:
        text = path.read_text(encoding="utf-8-sig")
    except OSError:
        return {}
    out: dict[str, str] = {}
    for line in text.splitlines():
        if "=" in line and not line.startswith(("[", ";", "#")):
            k, v = line.split("=", 1)
            out.setdefault(k.strip(), v.strip())
    return out


def _collection(port: int) -> dict[str, Any]:
    cw, ch = _canvas()
    src_uuid, scene_uuid = str(uuid.uuid4()), str(uuid.uuid4())
    browser = {
        "id": "browser_source", "versioned_id": "browser_source", "name": SOURCE, "uuid": src_uuid,
        "settings": {"url": f"http://127.0.0.1:{port}/webcam.html", "width": 1280, "height": 720,
                     "fps_custom": True, "fps": 30, "reroute_audio": False, "shutdown": False,
                     "restart_when_active": False, "css": ""},
        "enabled": True, "muted": True, "volume": 1.0, "mixers": 0, "flags": 0,
    }
    item = {
        "name": SOURCE, "source_uuid": src_uuid, "visible": True, "locked": True, "id": 1,
        "pos": {"x": 0.0, "y": 0.0}, "scale": {"x": 1.0, "y": 1.0}, "rot": 0.0, "alignment": 5,
        "bounds_type": 2, "bounds_align": 0, "bounds": {"x": float(cw), "y": float(ch)},
        "crop_left": 0, "crop_top": 0, "crop_right": 0, "crop_bottom": 0,
        "scale_filter": "disable", "blend_method": "default", "blend_type": "normal", "private_settings": {},
    }
    scene = {"id": "scene", "versioned_id": "scene", "name": SCENE, "uuid": scene_uuid,
             "settings": {"items": [item], "id_counter": 1, "custom_size": False}, "enabled": True, "flags": 0}
    return {"name": COLLECTION, "current_scene": SCENE, "current_program_scene": SCENE,
            "scene_order": [{"name": SCENE}], "sources": [browser, scene], "groups": [],
            "quick_transitions": [], "transitions": [], "saved_projectors": [], "current_transition": "Fade",
            "transition_duration": 300, "preview_locked": False, "scaling_enabled": False}


def _user_collection() -> tuple[str, str] | None:
    user = _read_ini(OBS_HOME / "user.ini")
    name, file = user.get("SceneCollection", ""), user.get("SceneCollectionFile", "")
    return (name, file) if name and file and name != COLLECTION else None


def _restore_collection(saved: tuple[str, str]) -> None:
    path = OBS_HOME / "user.ini"
    try:
        raw = path.read_bytes()
    except OSError:
        return
    bom = raw.startswith(b"\xef\xbb\xbf")
    text = raw.decode("utf-8-sig", "replace")
    if f"SceneCollection={COLLECTION}" not in text:
        return
    text = re.sub(r"(?m)^SceneCollection=.*$", lambda _m: "SceneCollection=" + saved[0], text, count=1)
    text = re.sub(r"(?m)^SceneCollectionFile=.*$", lambda _m: "SceneCollectionFile=" + saved[1], text, count=1)
    path.write_bytes((b"\xef\xbb\xbf" if bom else b"") + text.encode("utf-8"))


def _watch(proc: subprocess.Popen, saved: tuple[str, str] | None) -> None:
    proc.wait()
    if saved:
        time.sleep(1.5)
        _restore_collection(saved)


EDGE = [Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Microsoft" / "Edge" / "Application" / "msedge.exe",
        Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Microsoft" / "Edge" / "Application" / "msedge.exe"]


def open_viewer(port: int) -> str:
    if FEED.viewers > 0:
        return "open"
    url = f"http://127.0.0.1:{port}/webcam.html"
    edge = next((p for p in EDGE if p.is_file()), None)
    try:
        if edge:
            subprocess.Popen([str(edge), f"--app={url}", "--window-size=960,580", "--new-window"])
        else:
            os.startfile(url)
    except OSError:
        return "failed"
    return "opened"


def start_obs(port: int) -> str:
    with _obs_lock:
        if not obs_installed():
            return "missing"
        if obs_running():
            return "running"
        scenes = OBS_HOME / "basic" / "scenes"
        scenes.mkdir(parents=True, exist_ok=True)
        (scenes / "Wi-Fi_Remote.json").write_text(json.dumps(_collection(port), ensure_ascii=False, indent=1),
                                                  encoding="utf-8")
        saved = _user_collection()
        proc = subprocess.Popen([str(OBS_EXE), "--collection", COLLECTION, "--scene", SCENE, "--startvirtualcam",
                                 "--minimize-to-tray", "--disable-shutdown-check"], cwd=str(OBS_EXE.parent))
        threading.Thread(target=_watch, args=(proc, saved), daemon=True).start()
        _obs_seen["at"] = 0.0
        return "started"
