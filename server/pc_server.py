#!/usr/bin/env python3
"""Wi-Fi Remote PC companion — discovery, pairing, remote input, live screen and the smart assistant.

It also serves the web app (server/web) that iPhone, iPad and any browser use: scanning the QR code on the PC
opens it already paired. Everything runs on this PC; nothing goes through the internet.

Run:  python pc_server.py
Stop: Ctrl+C
"""

from __future__ import annotations

import hashlib
import ipaddress
import json
import mimetypes
import os
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
import traceback
import urllib.request
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, quote, urlsplit

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import ai  # noqa: E402
import devices  # noqa: E402
import files  # noqa: E402
import memory  # noqa: E402
import netinfo  # noqa: E402
import qr  # noqa: E402
import terminal  # noqa: E402
import webcam
import i18n  # noqa: E402
import ide  # noqa: E402
import screen  # noqa: E402
import settings  # noqa: E402
import winapi  # noqa: E402
from agent import AGENT, system_op  # noqa: E402
from events import BOOT, EVENTS  # noqa: E402
from i18n import t as tr  # noqa: E402
from control import CONTROL  # noqa: E402
from tasks import TASKS  # noqa: E402
from remote import REMOTE  # noqa: E402
from game import GAME  # noqa: E402
from watch import WATCH  # noqa: E402
from keyhold import HELD  # noqa: E402

VERSION = "4.0"
UDP_DISCOVER_PORT = 47800
HTTP_PORT = 47801
CONFIG_DIR = settings.CONFIG_DIR
MAX_BODY = 2 * 1024 * 1024
MAX_DOWNLOAD = 512 * 1024 * 1024
MAX_UPLOAD = 2 * 1024 * 1024 * 1024
TICKET_SECONDS = 120
_tickets: dict[str, tuple[str, float]] = {}  # one file the phone may fetch without its token: ticket -> (path, expires)
_tickets_lock = threading.Lock()
_RESERVED_NAME = re.compile(r"^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$", re.I)


def screen_region(query: dict[str, str], sw: int, sh: int) -> tuple[int, int, int, int] | None:
    """The part of the screen the phone asks for: x, y, rw, rh as fractions of the screen (0 to 1)."""
    if not query.get("rw") or not query.get("rh"):
        return None
    try:
        fx, fy, fw, fh = (float(query.get(k) or 0) for k in ("x", "y", "rw", "rh"))
    except ValueError:
        return None
    if not all(0.0 <= v <= 1.0 for v in (fx, fy, fw, fh)) or fw <= 0 or fh <= 0:
        return None
    return int(fx * sw), int(fy * sh), max(16, round(fw * sw)), max(16, round(fh * sh))


class LocalServer(ThreadingHTTPServer):
    """The server the phones on this network use."""

    daemon_threads = True

    def handle_error(self, request: Any, client_address: Any) -> None:
        # A phone closing a connection is normal (the app went to the background, a picture it no longer needs,
        # the Wi-Fi changing): Windows reports it as error 10054. Only real faults get a traceback.
        if isinstance(sys.exc_info()[1], (ConnectionError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def plain_name(name: str) -> bool:
    """A file name in the current folder: no folders, no '..'."""
    return bool(name) and name == os.path.basename(name) and name not in (".", "..") and "\\" not in name and "/" not in name


def safe_upload_name(name: str) -> str:
    """A name Windows accepts: no reserved device names (CON, NUL …) and none of the characters it refuses."""
    name = re.sub(r'[\x00-\x1f<>:"/\\|?*]', "_", name).strip().rstrip(". ")
    if not name or _RESERVED_NAME.match(name):
        name = "_" + (name or "file")
    return name[:180]


def free_name(folder: str, name: str) -> str:
    """``name``, or ``name (2)``, ``name (3)`` … so an upload never replaces a file."""
    base, ext = os.path.splitext(name)
    candidate, n = name, 2
    while os.path.exists(os.path.join(folder, candidate)) or os.path.exists(os.path.join(folder, "." + candidate + ".part")):
        candidate, n = f"{base} ({n}){ext}", n + 1
    return candidate
BIND_HOST = "0.0.0.0"
DEBUG = bool(os.environ.get("WIFI_REMOTE_DEBUG"))
WEB_DIR = Path(__file__).resolve().with_name("web")

PC_NAME = socket.gethostname()
PC_ID = str(uuid.uuid5(uuid.NAMESPACE_DNS, "wifi-remote|" + PC_NAME))

# ---------------------------------------------------------------------------
# Pairing: see devices.py (named devices, at most 2, invites, PIN to reconnect)
# ---------------------------------------------------------------------------

load_devices = devices.load


# ---------------------------------------------------------------------------
# Direct remote commands (buttons, touchpad, screen taps)
# ---------------------------------------------------------------------------

SIMPLE_KEYS = {
    "keys.up": "up", "keys.down": "down", "keys.left": "left", "keys.right": "right", "keys.enter": "enter",
    "keys.escape": "esc", "keys.tab": "tab", "keys.backspace": "backspace", "keys.space": "space",
    "keys.home": "home", "keys.end": "end", "keys.page_up": "pageup", "keys.page_down": "pagedown",
    "keys.delete": "delete",
    "media.play_pause": "media_play_pause", "media.next": "media_next", "media.previous": "media_previous",
    "media.stop": "media_stop", "media.volume_up": "volume_up", "media.volume_down": "volume_down",
    "media.mute": "volume_mute",
}
SHORTCUTS = {
    "keys.copy": ["ctrl", "c"], "keys.paste": ["ctrl", "v"], "keys.cut": ["ctrl", "x"],
    "keys.select_all": ["ctrl", "a"], "keys.undo": ["ctrl", "z"], "keys.redo": ["ctrl", "y"],
    "keys.save": ["ctrl", "s"], "keys.close": ["alt", "f4"], "keys.switch_window": ["alt", "tab"],
    "keys.show_desktop": ["win", "d"], "keys.run": ["win", "r"],
}


def run_action(action: str, payload: dict[str, Any]) -> dict[str, Any]:
    if action in SIMPLE_KEYS:
        winapi.tap(SIMPLE_KEYS[action])
        return {"ok": True}
    if action in SHORTCUTS:
        winapi.hotkey(SHORTCUTS[action])
        return {"ok": True}
    if action == "keys.combo":
        winapi.hotkey([str(k) for k in payload.get("keys", [])])
        return {"ok": True}
    if action in ("keys.hold", "keys.release"):  # the game pad: a key stays down while its button is held
        name = str(payload.get("key", ""))
        ok = HELD.down(name) if action == "keys.hold" else (HELD.up(name) or True)
        return {"ok": True} if ok else {"ok": False, "error": f"key not allowed: {name}"}
    if action == "keys.release_all":
        HELD.release_all()
        return {"ok": True}
    if action in ("media.volume_get", "media.volume_set"):  # the volume tile: the real level, not just key presses
        try:
            if action == "media.volume_get":
                return {"ok": True, **winapi.volume_get()}
            level = payload.get("level")
            muted = payload.get("muted")
            return {"ok": True, **winapi.volume_set(None if level is None else int(level),
                                                    None if muted is None else bool(muted))}
        except (OSError, ValueError, TypeError) as exc:
            what = (tr("ما قدرت أقرأ مستوى الصوت", "Couldn't read the volume level") if action == "media.volume_get"
                    else tr("ما قدرت أغيّر مستوى الصوت من هنا، استخدم أزرار الصوت", "Couldn't set the volume level, use the volume keys"))
            return {"ok": False, "error": f"{what} ({exc})"}
    if action == "keys.text":
        text = str(payload.get("text", ""))
        if len(text) > 5000:
            return {"ok": False, "error": "text too long"}
        winapi.type_text(text)
        return {"ok": True}
    if action == "keys.edit":
        deletes = max(0, min(int(payload.get("delete") or 0), 500))
        text = str(payload.get("text", ""))[:5000]
        for _ in range(deletes):
            winapi.tap("backspace", hold=0.005)
        if text:
            winapi.type_text(text)
        return {"ok": True}
    if action == "clipboard.get":
        if payload.get("copy_first"):
            winapi.hotkey(["ctrl", "c"])
            time.sleep(0.25)
        return {"ok": True, "text": winapi.get_clipboard()[:100_000]}
    if action == "clipboard.set":
        winapi.set_clipboard(str(payload.get("text", ""))[:100_000])
        if payload.get("paste"):
            time.sleep(0.05)
            winapi.hotkey(["ctrl", "v"])
        return {"ok": True}
    if action.startswith("system."):
        op = action.split(".", 1)[1]
        if op == "open":
            return open_target(str(payload.get("path") or payload.get("name") or ""))
        ok, msg = system_op(op, payload.get("delay"))
        return {"ok": ok, "message": msg} if ok else {"ok": False, "error": msg}
    if action.startswith("mouse."):
        return handle_mouse(action, payload)
    return {"ok": False, "error": f"unknown action: {action}"}


def open_target(target: str) -> dict[str, Any]:
    """The phone's "Open…" box: a path, a known folder, a program/game or a file name."""
    import files
    import resolver

    target = target.strip().strip('"')
    if not target:
        return {"ok": False, "error": "missing path"}
    expanded = os.path.expandvars(os.path.expanduser(target))
    chosen = expanded if os.path.exists(expanded) else None
    if not chosen:
        req = resolver.parse(target) or resolver.parse("open " + target)
        cands = resolver.resolve(req) if req else []
        if cands and (resolver.is_clear(cands) or cands[0]["score"] >= 70):
            chosen = cands[0]["target"]
        elif cands:
            names = tr("، ", ", ").join(c["label"] for c in cands[:4])
            return {"ok": False, "error": tr(f"وجدت أكثر من نتيجة: {names} — اكتب الاسم بدقة أو اطلبه من المساعد",
                                             f"Several matches: {names} — type the exact name or ask the assistant")}
    chosen = chosen or files.find_app(target) or target
    try:
        if winapi.IS_WIN:
            os.startfile(chosen)  # type: ignore[attr-defined]
        else:
            winapi.SIM_LOG.append(("startfile", chosen))
        return {"ok": True, "opened": chosen}
    except OSError as exc:
        return {"ok": False, "error": tr(f"تعذر فتح «{target}»: {exc}", f"Could not open \"{target}\": {exc}")}


def _xy(payload: dict[str, Any]) -> tuple[int, int]:
    return int(payload.get("x", -1)), int(payload.get("y", -1))


def handle_mouse(action: str, payload: dict[str, Any]) -> dict[str, Any]:
    button = str(payload.get("button", "left")).lower()
    x, y = _xy(payload)
    has_xy = x >= 0 and y >= 0

    if action == "mouse.move":
        winapi.set_cursor(x, y)
        return {"ok": True}
    if action == "mouse.move_rel":
        nx, ny = winapi.move_rel(int(payload.get("dx", 0)), int(payload.get("dy", 0)))
        return {"ok": True, "at": [nx, ny]}
    if action in ("mouse.click", "mouse.double_click"):
        if has_xy:
            winapi.set_cursor(x, y)
            if not payload.get("fast"):
                time.sleep(0.02)
                winapi.activate_at(x, y)
        winapi.click(button, 2 if action == "mouse.double_click" else 1)
        result: dict[str, Any] = {"ok": True, "at": list(winapi.get_cursor())}
        if payload.get("detect") and button == "left":
            time.sleep(0.15)  # let the app move focus/caret first
            result["text_input"] = winapi.text_input_focused()
        return result
    if action == "mouse.down":
        if has_xy:
            winapi.set_cursor(x, y)
        winapi.mouse_button("right_down" if button == "right" else "left_down")
        return {"ok": True}
    if action == "mouse.up":
        if has_xy:
            winapi.set_cursor(x, y)
        winapi.mouse_button("right_up" if button == "right" else "left_up")
        return {"ok": True}
    if action == "mouse.scroll":
        winapi.scroll(int(payload.get("delta", 120)), bool(payload.get("horizontal")))
        return {"ok": True}
    return {"ok": False, "error": f"unknown mouse action: {action}"}


# ---------------------------------------------------------------------------
# HTTP API
# ---------------------------------------------------------------------------


def app_of(ua: str) -> str:
    """Which app a phone uses, from its User-Agent. The v2 and v3 Android apps add "WifiRemoteApp/<version>";
    the first app (WifiRemote.apk) sends Android's default "Dalvik/..."."""
    m = re.search(r"WifiRemoteApp/(\d+(?:\.\d+)*)", ua or "")
    if m:
        return f"Android app v{m.group(1)}"
    if (ua or "").startswith("Dalvik/"):
        return "Android app v1 (WifiRemote.apk)"
    return "browser"


_apps: dict[str, str] = {}  # device id -> the app it used last, since the program started
_apps_lock = threading.Lock()


def note_app(dev: dict[str, Any], ua: str) -> None:
    """Say once in the PC window which app each phone is using."""
    app = app_of(ua)
    if app.startswith("Android app v1") and dev.get("kind") == "web":
        return  # paired from the page: this is the app's own background request (alerts), from v2.2 or v3
    with _apps_lock:
        if _apps.get(dev["id"]) == app:
            return
        _apps[dev["id"]] = app
    try:
        print(f"[phone] «{dev['name']}» is using the {app}")
    except (UnicodeError, OSError, ValueError):
        pass


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "WifiRemote/" + VERSION

    def log_message(self, fmt: str, *args: Any) -> None:
        if DEBUG:
            sys.stdout.write("[%s] %s\n" % (time.strftime("%H:%M:%S"), fmt % args))

    def end_headers(self) -> None:
        if self.close_connection:
            self.send_header("Connection", "close")
        super().end_headers()

    def _json(self, code: int, obj: Any) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send(self, code: int, body: bytes, ctype: str, extra: dict[str, str] | None = None) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _download(self, device: str, name: str) -> None:
        """One file from the device's current folder, streamed. Only a plain name: no folders, no '..'."""
        target = self._file_to_send(device, name)
        if target:
            self._stream(target)

    def _file_to_send(self, device: str, name: str) -> str | None:
        if not plain_name(name):
            self._json(400, {"ok": False, "error": "bad name"})
            return None
        target = os.path.join(terminal.cwd(device), name)
        if not os.path.isfile(target):
            self._json(404, {"ok": False, "error": tr("الملف غير موجود", "File not found")})
            return None
        if os.path.getsize(target) > MAX_DOWNLOAD:
            self._json(413, {"ok": False, "error": tr("الملف كبير على الجوال", "The file is too big for the phone")})
            return None
        return target

    def _ticket(self, device: str, name: str) -> None:
        """A short-lived link to one file, so the phone's browser downloads it by itself (big files, iPhone)."""
        target = self._file_to_send(device, name)
        if not target:
            return
        now = time.time()
        ticket = secrets.token_urlsafe(18)
        with _tickets_lock:
            for k in [k for k, (_, exp) in _tickets.items() if exp < now]:
                del _tickets[k]
            _tickets[ticket] = (target, now + TICKET_SECONDS)
        self._json(200, {"ok": True, "url": f"/files/get/{ticket}/{quote(name)}"})

    def _ticket_download(self, path: str) -> None:
        ticket = path[len("/files/get/"):].split("/", 1)[0]
        with _tickets_lock:
            entry = _tickets.get(ticket)
        if not entry or entry[1] < time.time() or not os.path.isfile(entry[0]):
            self._json(404, {"ok": False, "error": tr("انتهت صلاحية الرابط، اضغط نزّله مرة ثانية",
                                                      "The link expired, tap Download again")})
            return
        self._stream(entry[0])

    def _webcam_frame(self) -> None:
        dev = devices.device_for_token(self._token())
        try:
            length = int(self.headers.get("Content-Length") or -1)
        except ValueError:
            length = -1
        if not dev or length <= 0 or length > webcam.MAX_FRAME:
            self.close_connection = True
            self._json(401 if not dev else 413, {"ok": False, "error": "not paired" if not dev else "bad frame"})
            return
        data = self.rfile.read(length)
        if not data.startswith(b"\xff\xd8"):
            self._json(400, {"ok": False, "error": "not a jpeg"})
            return
        webcam.FEED.put(data, self.headers.get("X-Frame-Size") or "")
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _mjpeg(self) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=wrframe")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        seq = -1
        webcam.FEED.watch(True)
        try:
            while True:
                seq, jpg = webcam.FEED.next(seq)
                self.wfile.write(b"--wrframe\r\nContent-Type: image/jpeg\r\nContent-Length: %d\r\n\r\n" % len(jpg)
                                 + jpg + b"\r\n")
                self.wfile.flush()
        except OSError:
            pass
        finally:
            webcam.FEED.watch(False)
        self.close_connection = True

    def _upload(self) -> None:
        """A file from the phone, saved into the folder the phone is browsing. Never replaces a file."""
        parts = urlsplit(self.path)
        query = {k: v[0] for k, v in parse_qs(parts.query).items()}
        dev = devices.device_for_token(self._token(query=query))
        try:
            length = int(self.headers.get("Content-Length") or -1)
        except ValueError:
            length = -1
        problem = None
        if not dev:
            problem = (401, "not paired")
        elif length < 0:
            problem = (411, "length required")
        elif length > MAX_UPLOAD:
            problem = (413, tr("الملف كبير، الحد ٢ جيجا", "The file is too big (2 GB at most)"))
        elif not query.get("name"):
            problem = (400, "bad name")
        if problem:
            self.close_connection = True  # the body was not read
            self._json(problem[0], {"ok": False, "error": problem[1]})
            return
        folder = terminal.cwd(dev["id"])
        name = free_name(folder, safe_upload_name(query["name"]))
        temp = os.path.join(folder, "." + name + ".part")
        left = length
        try:
            with open(temp, "wb") as fh:
                while left > 0:
                    chunk = self.rfile.read(min(left, 256 * 1024))
                    if not chunk:
                        break
                    fh.write(chunk)
                    left -= len(chunk)
            if left > 0:
                raise ConnectionAbortedError("the phone stopped sending")
            os.replace(temp, os.path.join(folder, name))
        except BaseException:
            try:
                os.remove(temp)
            except OSError:
                pass
            raise
        try:  # a console that can't show the name must not turn a saved file into an error
            print(f"[files] «{dev['name']}» sent {name} ({length // 1024} KB)")
        except (UnicodeError, OSError, ValueError):
            pass
        self._json(200, {"ok": True, "name": name, "size": length, "folder": folder})

    def _stream(self, target: str) -> None:
        name = os.path.basename(target)
        size = os.path.getsize(target)
        ctype = mimetypes.guess_type(name)[0] or "application/octet-stream"
        ascii_name = name.encode("ascii", "replace").decode().replace('"', "'").replace("?", "_")
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(size))
        self.send_header("Content-Disposition", f'attachment; filename="{ascii_name}"; filename*=UTF-8\'\'{quote(name)}')
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        with open(target, "rb") as fh:
            while True:
                chunk = fh.read(256 * 1024)
                if not chunk:
                    break
                self.wfile.write(chunk)

    def _file(self, path: Path, extra: dict[str, str] | None = None) -> None:
        """A file of the web app; unchanged files answer 304 so reloads stay instant."""
        data = web_file(path)
        if data is None:
            self._json(404, {"ok": False, "error": "not found"})
            return
        etag = '"' + hashlib.sha1(data).hexdigest()[:20] + '"'
        headers = {"ETag": etag, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff",
                   "Referrer-Policy": "no-referrer", **(extra or {})}
        if path.suffix == ".html":
            headers.update({"Content-Security-Policy": CSP, "X-Frame-Options": "DENY"})
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            for k, v in headers.items():
                self.send_header(k, v)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self._send(200, data, WEB_TYPES.get(path.suffix, "application/octet-stream"), headers)

    def _local(self) -> bool:
        """A browser on this PC itself, using the loopback address, and not on behalf of another website.

        The Host must be the loopback name exactly: a local name such as ``x.local`` could be pointed at 127.0.0.1 by
        someone on the same Wi-Fi (DNS rebinding) and would then let their page read the pairing secrets."""
        if getattr(self.server, "remote", False) or self.client_address[0] not in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
            return False
        port = self.server.server_address[1]
        if (self.headers.get("Host") or "").lower() not in (f"127.0.0.1:{port}", f"localhost:{port}", f"[::1]:{port}"):
            return False
        site = (self.headers.get("Sec-Fetch-Site") or "").lower()
        if site and site not in ("same-origin", "none"):
            return False
        origin = (self.headers.get("Origin") or "").lower()
        return not origin or origin in (f"http://127.0.0.1:{port}", f"http://localhost:{port}")

    def _token(self, body: dict[str, Any] | None = None, query: dict[str, str] | None = None) -> str | None:
        return (
            (body or {}).get("token")
            or self.headers.get("X-Auth-Token")
            or (self.headers.get("Authorization") or "").removeprefix("Bearer ").strip()
            or (query or {}).get("token")
        )

    def do_GET(self) -> None:
        self._safe(self._get)

    def do_POST(self) -> None:
        self._safe(self._post)

    def _safe(self, fn: Any) -> None:
        """Always answer: a dropped connection shows up on the phone as 'unexpected end of stream'."""
        i18n.set_lang(self.headers.get("X-Lang"))
        try:
            if not getattr(self.server, "remote", False) and not host_allowed(self.headers.get("Host") or ""):
                # a web page on another site pointing its own name at this PC (DNS rebinding) is refused
                self.close_connection = True
                self._json(421, {"ok": False, "error": "use the PC address (for example http://192.168.1.20:47801)"})
                return
            fn()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            self.close_connection = True
        except Exception as exc:
            traceback.print_exc()
            try:
                self._json(500, {"ok": False, "error": tr(f"خطأ في برنامج الكمبيوتر: {exc}", f"PC program error: {exc}")})
            except OSError:
                self.close_connection = True

    def _get(self) -> None:
        parts = urlsplit(self.path)
        path = parts.path
        query = {k: v[0] for k, v in parse_qs(parts.query).items()}

        wants_page = "text/html" in (self.headers.get("Accept") or "")
        if path == "/status" or (path == "/" and not wants_page):  # the Android app asks for JSON
            sw, sh = winapi.screen_size()
            self._json(200, {"ok": True, "name": PC_NAME, "id": PC_ID, "version": VERSION,
                             "http_port": HTTP_PORT, "screen": {"w": sw, "h": sh}, "pairing": devices.pairing_state()})
            return

        if path in ("/", "/app") or path.startswith(("/p/", "/app/")):  # the web app (a QR link opens /p/<secret>)
            if getattr(self.server, "remote", False):
                self._json(404, {"ok": False, "error": "not found"})
                return
            self._file(WEB_DIR / "index.html")
            return

        if path.startswith("/web/"):
            if getattr(self.server, "remote", False):
                self._json(404, {"ok": False, "error": "not found"})
                return
            self._file(web_path(path[len("/web/"):]) or WEB_DIR / "missing")
            return

        if path == "/manifest.webmanifest":  # "Add to Home Screen"; ?h= carries the handoff for the new icon
            body = json.dumps(web_manifest(query.get("h", "")), ensure_ascii=False).encode("utf-8")
            self._send(200, body, "application/manifest+json", {"Cache-Control": "no-store"})
            return

        if path in ("/apple-touch-icon.png", "/apple-touch-icon-precomposed.png", "/favicon.ico"):
            self._file(WEB_DIR / "icons" / ("icon-180.png" if path != "/favicon.ico" else "icon-64.png"))
            return

        if path in ("/pairing", "/pairing/state", "/pairing/qr.svg"):  # for the person sitting at this PC only
            if not self._local():
                self._json(403, {"ok": False, "error": "open this page on the PC itself"})
                return
            if path == "/pairing":
                self._file(WEB_DIR / "pairing.html")
            elif path == "/pairing/state":
                self._json(200, pairing_state(query.get("ip", "")))
            else:
                url = pair_url(query.get("ip", ""))
                svg = qr.svg(qr.encode(url, "M"), border=0, title=url).encode("utf-8")
                self._send(200, svg, "image/svg+xml", {"Cache-Control": "no-store"})
            return

        if path in ("/webcam.html", "/webcam.mjpg"):
            if getattr(self.server, "remote", False) or not self._local():
                self._json(403, {"ok": False, "error": "open this page on the PC itself"})
                return
            if path == "/webcam.html":
                self._send(200, webcam.PAGE, "text/html; charset=utf-8", {"Cache-Control": "no-store"})
            else:
                self._mjpeg()
            return

        if path.startswith("/files/get/"):  # a download link made by /files/ticket: the ticket is the key
            self._ticket_download(path)
            return

        dev = devices.device_for_token(self._token(query=query))
        if not dev:
            self._json(401, {"ok": False, "error": "not paired"})
            return
        note_app(dev, self.headers.get("User-Agent") or "")

        if path == "/devices":
            self._json(200, {"ok": True, **devices.listing(dev["id"]), "addresses": local_ips(), "remote": REMOTE.info(),
                             "via_internet": bool(getattr(self.server, "remote", False)),
                             "network": network_of(self.client_address[0])})
            return

        if path == "/screen":
            try:
                width = max(64, min(int(query.get("w") or 1280), 3840))
                quality = max(10, min(int(query.get("q") or 60), 95))
            except ValueError:
                width, quality = 1280, 60
            sw, sh = winapi.screen_size()
            region = screen_region(query, sw, sh)  # zoomed in on the phone: only the part it shows, sharp
            try:
                img, mime = screen.capture(width, quality, region)
            except Exception as exc:
                traceback.print_exc()
                self._json(500, {"ok": False, "error": f"screenshot failed: {exc}"})
                return
            rx, ry, rw, rh = screen.clip_region(region, sw, sh)
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(img)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Screen", f"{sw},{sh}")
            self.send_header("X-Region", f"{rx},{ry},{rw},{rh}")
            self.end_headers()
            self.wfile.write(img)
            return

        if path == "/config":
            self._json(200, config_payload())
            return

        if path == "/game/status":
            self._json(200, {"ok": True, **GAME.status()})
            return

        if path == "/agent/status":  # the phone shows it while it waits for the assistant
            self._json(200, {"ok": True, **AGENT.status(dev["id"])})
            return

        if path == "/control/status":  # one screen-control task (the given one or the one that matters now) + all tasks
            self._json(200, {"ok": True, **CONTROL.status(query.get("task") or None)})
            return

        if path == "/tasks":  # the organiser's list: who has the screen, who waits, who is frozen
            self._json(200, {"ok": True, "tasks": TASKS.listing(), "turn": TASKS.owner_title()})
            return

        if path == "/terminal/ls":
            self._json(200, terminal.listing(dev["id"]))
            return

        if path == "/files/download":  # save a file from the folder the phone is browsing
            self._download(dev["id"], query.get("name") or "")
            return

        if path == "/files/places":  # Desktop, Downloads … where they really are (OneDrive moves them)
            self._json(200, {"ok": True, "places": files.known_folders()})
            return

        if path == "/agent/memory":
            self._json(200, {"ok": True, **memory.stats(dev["id"])})
            return

        if path == "/events":
            try:
                since = int(query.get("since") or 0)
                wait = float(query.get("wait") or 0)
            except ValueError:
                since, wait = 0, 0.0
            if query.get("boot") != BOOT:  # first poll or the server restarted: start from now
                self._json(200, {"ok": True, "boot": BOOT, "last": EVENTS.last_id(), "events": []})
                return
            events = EVENTS.since(since, wait)
            self._json(200, {"ok": True, "boot": BOOT, "last": max([since] + [e["id"] for e in events]),
                             "events": events})
            return

        if path == "/watch/status":
            self._json(200, {"ok": True, **WATCH.status()})
            return

        if path == "/webcam/status":
            self._json(200, {"ok": True, **webcam.FEED.status()})
            return

        self._json(404, {"ok": False, "error": "not found"})

    def _post(self) -> None:
        path = urlsplit(self.path).path
        if path == "/files/upload":  # the body is the file itself, not JSON
            self._upload()
            return
        if path == "/webcam/frame":
            self._webcam_frame()
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            self._json(413, {"ok": False, "error": "body too large"})
            return
        raw = self.rfile.read(length) if length else b"{}"
        try:
            body = json.loads(raw.decode("utf-8") or "{}")
            if not isinstance(body, dict):
                raise ValueError
        except Exception:
            self._json(400, {"ok": False, "error": "bad json"})
            return

        if path in ("/pair", "/pair/check", "/reconnect", "/web/pair", "/web/claim") and getattr(self.server, "remote", False):
            self._json(403, {"ok": False, "error": tr("الاقتران وإدخال رمز PIN على الشبكة المحلية فقط، لأمانك",
                                                      "Pairing and PIN entry work on the local network only, for your safety")})
            return
        if path in ("/web/pair", "/web/claim"):  # the web app: QR link / 6-digit code, or the Home Screen handoff
            ip = self.client_address[0]
            try:
                if path == "/web/pair":
                    result = devices.pair_web(str(body.get("code", "")), str(body.get("name", "")), ip,
                                              str(body.get("device_key", "")), str(body.get("replace", "")))
                    app = app_of(self.headers.get("User-Agent") or "")
                    with _apps_lock:
                        _apps[result["device_id"]] = app  # said here, not again on its first request
                    print(f"[pair] «{result['name']}» paired from the {app} ({devices.count()}/{devices.MAX_DEVICES})"
                          + (f", replacing «{result['replaced']}»" if result.get("replaced") else ""))
                else:
                    result = devices.claim(str(body.get("code", "")), ip)
            except devices.PairError as exc:
                self._json(exc.status, {"ok": False, "error": str(exc), **exc.extra})
                return
            self._json(200, {"ok": True, **result, "pc_name": PC_NAME, "pc_id": PC_ID, "version": VERSION})
            return
        if path in ("/pair", "/pair/check", "/reconnect"):
            ip = self.client_address[0]
            try:
                if path == "/pair/check":  # step 1: the code only
                    self._json(200, {"ok": True, **devices.check(str(body.get("code", "")), ip, str(body.get("device_key", "")),
                                                                  str(body.get("name", "")))})
                    return
                if path == "/pair":
                    if not body.get("pin"):  # the v2.4 app did not ask for a name and PIN
                        raise devices.PairError(tr("حدّث تطبيق الجوال: الاقتران يحتاج اسم الجهاز ورمز PIN",
                                                   "Update the phone app: pairing needs a device name and a PIN"))
                    result = devices.pair(str(body.get("code", "")), str(body.get("name", "")), str(body["pin"]), ip,
                                          str(body.get("replace", "")), str(body.get("device_key", "")),
                                          str(body.get("model", "")))
                    print(f"[pair] paired «{result['name']}» ({devices.count()}/{devices.MAX_DEVICES})"
                          + (f", replacing «{result['replaced']}»" if result.get("replaced") else ""))
                else:
                    result = devices.reconnect(str(body.get("name", "")), str(body.get("pin", "")),
                                               str(body.get("device_id", "")), ip)
                    print(f"[pair] «{result['name']}» reconnected")
            except devices.PairError as exc:
                self._json(exc.status, {"ok": False, "error": str(exc), **exc.extra})
                return
            self._json(200, {"ok": True, **result, "pc_name": PC_NAME, "pc_id": PC_ID, "version": VERSION,
                             "addresses": local_ips(), "remote": REMOTE.info()})
            return

        if path == "/pairing/new":  # "new code" on the pairing page of this PC
            if not self._local():
                self._json(403, {"ok": False, "error": "open this page on the PC itself"})
                return
            devices.new_link_code()
            devices.new_pair_code()
            self._json(200, {"ok": True})
            return

        token = self._token(body)
        dev = devices.device_for_token(token)
        if not dev:
            self._json(401, {"ok": False, "error": "not paired"})
            return
        note_app(dev, self.headers.get("User-Agent") or "")
        me = dev["id"]

        try:
            if path == "/webcam/start":
                if body.get("obs"):
                    self._json(200, {"ok": True, **webcam.FEED.status(), "obs": webcam.start_obs(HTTP_PORT)})
                else:
                    self._json(200, {"ok": True, **webcam.FEED.status(), "viewer": webcam.open_viewer(HTTP_PORT)})
                return
            if path == "/cmd":
                action = str(body.get("action", ""))
                payload = body.get("payload") if isinstance(body.get("payload"), dict) else {}
                if DEBUG:
                    print(f"[cmd] {action} {json.dumps(payload, ensure_ascii=False)[:200]}")
                result = run_action(action, payload)
                self._json(200 if result.get("ok") else 400, result)
            elif path == "/agent":
                text = str(body.get("text", ""))
                print(f"[agent] {text[:120]}")
                self._json(200, AGENT.handle(me, text, str(body.get("source", "text")), ask=bool(body.get("ask", True))))
            elif path == "/agent/confirm":
                choice = body.get("choice")
                self._json(200, AGENT.confirm(me, str(body.get("plan_id", "")), bool(body.get("approve")),
                                              int(choice) if choice is not None else None,
                                              full=bool(body.get("full_access")),
                                              answer=str(body["answer"]) if body.get("answer") is not None else None))
            elif path == "/config":
                update_config(body)
                self._json(200, config_payload())
            elif path == "/remote/check":  # "check again" after changing the router settings
                self._json(200, {"ok": True, "remote": REMOTE.check_now()})
            elif path == "/ai/test":
                msg = ai.test()
                notes = ai.take_notices()
                self._json(200, {"ok": True, "message": msg + ("\n" + "\n".join(notes) if notes else "")})
            elif path == "/ai/models":
                pid = str(body.get("provider") or settings.get()["ai"].get("provider") or "none")
                c = ai.config_for(pid, {"base_url": body.get("base_url") or "", "api_key": body.get("api_key") or ""})
                error = ""
                try:
                    models = [m for m in ai.list_models(c) if m]
                except ai.AIError as exc:  # the saved names are still offered
                    models, error = [], str(exc)
                current = str(body.get("model") or c["model"] or "")
                self._json(200, {"ok": True, "models": models, "saved": saved_models(pid), "error": error,
                                 "suggested": current if current in models + saved_models(pid)
                                 else ai.exact_model(current, models) or ""})
            elif path == "/ai/models/forget":  # remove a model name the user saved before
                pid = str(body.get("provider") or settings.get()["ai"].get("provider") or "none")
                name = str(body.get("model") or "")
                settings.update({"ai": {"custom_models": {pid: [m for m in saved_models(pid) if m != name]}}})
                self._json(200, {"ok": True, "saved": saved_models(pid)})
            elif path == "/control/start":  # screen control: rounds with a screenshot until the task is done
                self._json(200, {"ok": True, **CONTROL.start(me, str(body.get("goal", "")), str(body.get("app", "")))})
            elif path == "/control/answer":
                choice = body.get("choice")
                self._json(200, {"ok": True, **CONTROL.answer(str(body.get("answer") or ""),
                                                             int(choice) if choice is not None else None,
                                                             str(body.get("task") or "") or None)})
            elif path == "/control/stop":
                self._json(200, {"ok": True, **CONTROL.stop(str(body.get("task") or "") or None)})
            elif path == "/control/pause":  # the user does a step on the PC themselves
                self._json(200, {"ok": True, **CONTROL.pause(str(body.get("task") or "") or None)})
            elif path == "/control/resume":
                self._json(200, {"ok": True, **CONTROL.resume(str(body.get("task") or "") or None)})
            elif path == "/terminal/run":  # the phone's built-in terminal
                cmd = str(body.get("command", ""))
                print(f"[terminal] {cmd[:120]}")
                self._json(200, terminal.run(me, cmd, str(body.get("shell") or "cmd"), bool(body.get("confirm")),
                                             bool(body.get("window"))))
            elif path == "/terminal/cd":  # browse view: into a folder / up
                terminal.set_cwd(me, str(body.get("path", "")))
                self._json(200, terminal.listing(me))
            elif path == "/files/ticket":  # a download link the phone's browser can open by itself
                self._ticket(me, str(body.get("name", "")))
            elif path == "/terminal/open":  # browse view: open a file on the PC
                target = os.path.join(terminal.cwd(me), str(body.get("name", "")))
                self._json(200, open_target(target))
            elif path == "/agent/memory/clear":  # the phone's "clear memory" button
                AGENT.clear_memory(me)
                self._json(200, {"ok": True, **memory.stats(me)})
            elif path == "/game/start":
                st = GAME.start(str(body.get("goal") or "play the game"), body.get("keys"),
                                int(body.get("seconds", 120) or 0))  # 0 = until stopped
                self._json(200, {"ok": True, **st})
            elif path == "/game/stop":
                self._json(200, {"ok": True, **GAME.stop()})
            elif path == "/watch/start":
                st = WATCH.start(str(body.get("label") or tr("الشاشة", "the screen")), float(body.get("minutes") or 45),
                                 float(body.get("quiet") or 20), region=body.get("region"), mode=str(body.get("mode") or "quiet"))
                self._json(200, {"ok": True, **st})
            elif path == "/watch/stop":
                WATCH.stop()
                self._json(200, {"ok": True, **WATCH.status()})
            elif path == "/unpair":  # remove this device completely
                name = devices.remove(me)
                print(f"[pair] «{name}» removed itself")
                self._json(200, {"ok": True})
            elif path == "/disconnect":  # end the session; reconnect later with the PIN
                devices.disconnect(me)
                self._json(200, {"ok": True})
            elif path == "/devices/invite":
                inv = devices.invite(str(body.get("name", "")))
                print(f"[pair] invite made by «{dev['name']}» for «{inv['name']}»")
                self._json(200, {"ok": True, **inv})
            elif path == "/devices/remove":
                name = devices.remove(str(body.get("id", "")))
                if name:
                    print(f"[pair] «{dev['name']}» removed «{name}»")
                self._json(200 if name else 404, {"ok": bool(name), **devices.listing(me)} if name
                           else {"ok": False, "error": tr("الجهاز غير موجود", "Device not found")})
            elif path == "/devices/pin":
                devices.set_pin(me, str(body.get("pin", "")), str(body.get("old_pin", "")))
                self._json(200, {"ok": True, **devices.listing(me)})
            elif path == "/devices/rename":
                devices.rename(me, str(body.get("name", "")))
                self._json(200, {"ok": True, **devices.listing(me)})
            elif path == "/web/handoff":  # before "Add to Home Screen" on iPhone (the icon gets its own storage)
                if getattr(self.server, "remote", False):
                    raise ValueError("local network only")
                self._json(200, {"ok": True, **devices.handoff(me)})
            else:
                self._json(404, {"ok": False, "error": "not found"})
        except devices.PairError as exc:
            self._json(exc.status, {"ok": False, "error": str(exc), **exc.extra})
        except ai.AIError as exc:
            self._json(200, {"ok": False, "error": str(exc), "ai_error": ai.describe(exc)})
        except (ValueError, RuntimeError, OSError) as exc:
            self._json(400, {"ok": False, "error": str(exc)})
        except Exception as exc:  # keep the server alive whatever happens
            traceback.print_exc()
            self._json(500, {"ok": False, "error": str(exc)})


def config_payload() -> dict[str, Any]:
    eff = ai.resolved()
    pub = settings.public(eff["api_key"])
    return {
        "ok": True,
        "settings": pub,
        "ai_ready": ai.enabled(),
        "ai_effective": {"provider": eff["provider"], "base_url": eff["base_url"], "model": eff["model"],
                         "has_key": bool(eff["api_key"])},
        "providers": [{**{k: p.get(k, "") for k in ("id", "base_url", "model")}, "label": ai.label_of(p)} for p in ai.PRESETS],
        # what is saved for every provider (so switching providers on the phone shows its own model)
        "providers_state": {p["id"]: _provider_state(p["id"]) for p in ai.PRESETS if p["id"] != "none"},
        "configured": ai.configured(),
        "ides": ide.summary(),
        "remote": REMOTE.info(),
    }


def _provider_state(pid: str) -> dict[str, Any]:
    saved = settings.get()["ai"]
    c = ai.config_for(pid)
    key = c["api_key"]
    return {"model": (saved.get("models") or {}).get(pid, ""), "base_url": (saved.get("bases") or {}).get(pid, ""),
            "has_key": bool(key), "key_hint": ("…" + key[-4:]) if len(key) >= 8 else ""}


def update_config(body: dict[str, Any]) -> None:
    patch: dict[str, Any] = {}
    if isinstance(body.get("ai"), dict):
        a = body["ai"]
        ai_patch: dict[str, Any] = {}
        if "provider" in a:
            if a["provider"] not in {p["id"] for p in ai.PRESETS}:
                raise ValueError(tr("مزود غير معروف", "Unknown provider"))
            ai_patch["provider"] = a["provider"]
        provider = ai_patch.get("provider") or settings.get()["ai"].get("provider") or "none"
        if "effort" in a:
            ai_patch["effort"] = str(a["effort"] or "medium")
        if provider != "none":
            if "base_url" in a:
                ai_patch["bases"] = {provider: str(a["base_url"] or "").strip()}
            if "model" in a:
                name = str(a["model"] or "").strip()
                ai_patch["models"] = {provider: name}  # exactly as typed: never replaced by another name
                if name and name.lower() not in (m.lower() for m in saved_models(provider)):
                    ai_patch["custom_models"] = {provider: saved_models(provider) + [name]}
            if a.get("api_key"):  # empty = keep the stored key
                ai_patch["keys"] = {provider: str(a["api_key"]).strip()}
            if a.get("clear_key"):
                ai_patch["keys"] = {provider: ""}
        if isinstance(a.get("fallback"), bool):
            ai_patch["fallback"] = a["fallback"]
        patch["ai"] = ai_patch
    if body.get("confirm_mode") in ("smart", "always"):
        patch["confirm_mode"] = body["confirm_mode"]
    if body.get("default_shell") in ("powershell", "cmd"):
        patch["default_shell"] = body["default_shell"]
    if isinstance(body.get("watch_after_ide_chat"), bool):
        patch["watch_after_ide_chat"] = body["watch_after_ide_chat"]
    if "preferred_ide" in body:
        patch["preferred_ide"] = str(body["preferred_ide"] or "")
    if isinstance(body.get("game_keys"), list):
        keys = [winapi.key_name(k) for k in body["game_keys"]]
        patch["game_keys"] = [k for k in keys if k in winapi.VK][:30]
    if isinstance(body.get("remote_access"), bool):
        patch["remote_access"] = body["remote_access"]
    if patch:
        settings.update(patch)
    if "remote_access" in patch:
        apply_remote_access()


def saved_models(provider: str) -> list[str]:
    """Model names the user typed for a provider (kept in the model list, deletable from the phone)."""
    return [str(m) for m in (settings.get()["ai"].get("custom_models") or {}).get(provider, []) if m]


def apply_remote_access() -> None:
    """Open / close the encrypted mobile-data port to match the setting."""
    if settings.get().get("remote_access"):
        try:
            REMOTE.start(Handler, CONFIG_DIR)
        except OSError as exc:
            print(f"[remote] cannot open port: {exc}")
    else:
        REMOTE.stop()


# ---------------------------------------------------------------------------
# UDP discovery
# ---------------------------------------------------------------------------


def udp_discover_loop(stop: threading.Event) -> None:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    except OSError:
        pass
    sock.bind(("", UDP_DISCOVER_PORT))
    sock.settimeout(0.5)
    print(f"[udp] discovery on port {UDP_DISCOVER_PORT}")
    reply = json.dumps({"magic": "WFREMOTE_HERE", "v": 2, "id": PC_ID, "name": PC_NAME,
                        "http_port": HTTP_PORT, "udp_port": UDP_DISCOVER_PORT}).encode("utf-8")
    while not stop.is_set():
        try:
            data, addr = sock.recvfrom(2048)
        except socket.timeout:
            continue
        except OSError:
            break
        try:
            if json.loads(data.decode("utf-8")).get("magic") == "WFREMOTE_DISCOVER":
                sock.sendto(reply, addr)
        except Exception:
            continue
    sock.close()


def local_ips() -> list[str]:
    """Addresses of this PC that a phone can reach (Wi-Fi, cable, hotspot, USB), best first.

    Sent only to paired phones."""
    return netinfo.ips()


def network_of(client_ip: str) -> dict[str, str]:
    """Which of this PC's networks a phone is talking through (shown in the web app)."""
    net = netinfo.facing(client_ip.removeprefix("::ffff:"))
    if not net:
        return {"kind": "other", "label": ""}
    return {"kind": net.phone + "_hotspot" if net.phone and net.kind != "usb" else net.kind,
            "label": netinfo.label(net, i18n.is_en())}


# ---------------------------------------------------------------------------
# Web app (iPhone, iPad, any browser)
# ---------------------------------------------------------------------------

WEB_TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
             ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
             ".woff2": "font/woff2", ".json": "application/json", ".txt": "text/plain; charset=utf-8"}
CSP = ("default-src 'self'; img-src 'self' blob: data:; style-src 'self'; font-src 'self'; script-src 'self'; "
       "connect-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; "
       "frame-ancestors 'none'")
_WEB_NAME = re.compile(r"^(?:(?:fonts|icons)/)?[a-z0-9][a-z0-9._-]{0,60}$")
_web_cache: dict[str, tuple[float, bytes]] = {}
# names people type or that a home router / Windows hotspot gives this PC; anything else is another site's name
_LOCAL_SUFFIXES = (".local", ".lan", ".home", ".home.arpa", ".internal", ".localdomain", ".mshome.net", ".intranet")


def host_allowed(host: str) -> bool:
    """Is this Host header one of our own addresses or local names? (no DNS rebinding from websites)"""
    host = host.strip().lower()
    if not host:
        return True  # very old clients; browsers always send it
    if host.startswith("["):
        return "]" in host  # an IPv6 address
    name = host.rsplit(":", 1)[0] if host.count(":") == 1 else host
    name = name.rstrip(".")
    try:
        ipaddress.ip_address(name)
        return True
    except ValueError:
        pass
    if name in ("localhost", PC_NAME.lower()) or "." not in name or name.endswith(_LOCAL_SUFFIXES):
        return True
    try:
        return name == socket.getfqdn().lower()
    except OSError:
        return False


def web_path(name: str) -> Path | None:
    """A file under server/web, or None (no "..", no hidden files, known types only)."""
    name = name.split("?", 1)[0]
    if not _WEB_NAME.match(name) or ".." in name:
        return None
    path = WEB_DIR / name
    return path if path.suffix in WEB_TYPES else None


def web_file(path: Path) -> bytes | None:
    try:
        stamp = path.stat().st_mtime
    except OSError:
        return None
    key = str(path)
    hit = _web_cache.get(key)
    if hit and hit[0] == stamp:
        return hit[1]
    try:
        data = path.read_bytes()
    except OSError:
        return None
    _web_cache[key] = (stamp, data)
    return data


def web_manifest(handoff: str) -> dict[str, Any]:
    """The Home Screen icon. On iPhone it gets its own storage, so its address carries a one-use handoff."""
    h = devices.norm_secret(handoff)[:40]
    start = "/" + (f"?h={h}" if h else "")
    return {"name": f"Remote · {PC_NAME}", "short_name": "Remote", "start_url": start, "scope": "/",
            "id": "/", "display": "standalone", "background_color": "#0F172A", "theme_color": "#0F172A",
            "icons": [{"src": "/web/icons/icon-192.png", "sizes": "192x192", "type": "image/png"},
                      {"src": "/web/icons/icon-512.png", "sizes": "512x512", "type": "image/png"}]}


def _net_for(ip: str) -> netinfo.Net | None:
    found = netinfo.reachable()
    return next((n for n in found if n.ip == ip), None) or (found[0] if found else None)


def pair_url(ip: str = "") -> str:
    """What the QR code holds: the web app on this PC with the one-time link secret."""
    net = _net_for(ip)
    host = net.ip if net else "127.0.0.1"
    return f"http://{host}:{HTTP_PORT}/p/{devices.link_code()[0]}"


def pairing_state(ip: str = "") -> dict[str, Any]:
    """Everything the local pairing page shows (only ever sent to a browser on this PC)."""
    chosen = _net_for(ip)
    info = devices.listing()
    code, left = devices.link_code()
    nets = [{"ip": n.ip, "kind": n.kind, "phone": n.phone, "label_ar": netinfo.label(n, False),
             "label_en": netinfo.label(n, True), "name": n.name, "gateway": n.gateway}
            for n in netinfo.reachable()]
    return {"ok": True, "pc_name": PC_NAME, "version": VERSION, "port": HTTP_PORT,
            "code": devices.pair_code(), "link": f"{code[:4]}…", "link_left": left,
            "url": pair_url(chosen.ip if chosen else ""), "ip": chosen.ip if chosen else "",
            "networks": nets, "devices": info["devices"], "max": info["max"], "full": info["pairing"] == "full",
            "firewall": firewall_state(), "code_paused": devices.code_paused()}


_firewall: dict[str, Any] = {"checked": 0.0, "ok": None}


def firewall_state() -> bool | None:
    """True / False: Windows Firewall lets phones in on every network type (home, public, hotspot); None: unknown."""
    if not winapi.IS_WIN:
        return None
    now = time.time()
    if now - _firewall["checked"] < 30:
        return _firewall["ok"]
    ok: bool | None = None
    try:
        out = _win(["netsh", "advfirewall", "firewall", "show", "rule", f"name=WifiRemote TCP {HTTP_PORT}"])
        ok = out.returncode == 0 and str(HTTP_PORT).encode() in out.stdout
    except Exception:
        ok = None
    _firewall.update(checked=now, ok=ok)
    return ok


PAIRING_URL = f"http://127.0.0.1:{HTTP_PORT}/pairing"

# colours in the PC window (Windows 10+ consoles understand them once "virtual terminal" mode is on)
_COLORS = {"code": "\x1b[1;30;106m", "addr": "\x1b[1;93m", "ok": "\x1b[92m", "warn": "\x1b[93m", "dim": "\x1b[90m",
           "title": "\x1b[1;97m", "qr": "\x1b[30;107m"}
_color_on: bool | None = None


def _enable_colors() -> bool:
    if not sys.stdout.isatty():
        return False
    if not winapi.IS_WIN:
        return True
    try:
        import ctypes

        k32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
        handle = k32.GetStdHandle(-11)  # STD_OUTPUT_HANDLE
        mode = ctypes.c_uint32()
        if not k32.GetConsoleMode(handle, ctypes.byref(mode)):
            return False
        return bool(k32.SetConsoleMode(handle, mode.value | 0x0004))  # ENABLE_VIRTUAL_TERMINAL_PROCESSING
    except Exception:
        return False


def paint(text: str, kind: str) -> str:
    """Colour a piece of the PC window text (plain text when the console cannot show colours)."""
    global _color_on
    if _color_on is None:
        _color_on = _enable_colors()
    return f"{_COLORS[kind]}{text}\x1b[0m" if _color_on else text


def qr_block(url: str) -> list[str]:
    """The QR code drawn with block characters, black on white, for the PC window (empty if colours are off)."""
    if not paint("", "qr"):  # no colours: a light-on-dark code is hard for some cameras, show the page instead
        return []
    try:
        lines = qr.text_lines(qr.encode(url, "L"), border=2)
    except qr.QRError:
        return []
    return ["  " + paint(line, "qr") for line in lines]


_shown_link = ""  # the QR link secret this window shows now


def show_banner() -> None:
    """The PC window: a QR code to scan, the pair code and the address, easy to copy to the phone."""
    global _shown_link
    eff = ai.resolved()
    names = devices.names()
    nets = netinfo.reachable()
    url = pair_url(nets[0].ip if nets else "")
    print("\n" + "=" * 64)
    print(paint(f"  Wi-Fi Remote {VERSION}  |  PC: {PC_NAME}", "title"))
    print()
    block = qr_block(url)
    if block:
        _shown_link = url.rsplit("/p/", 1)[1]
        print("  Scan with the phone camera (iPhone or Android) to connect:")
        print("\n".join(block))
        print(paint(f"  {url}   (one use; a new one appears here when it is used or after an hour)", "dim"))
        print()
    if devices.code_paused():
        print("  " + paint("The 6-digit code is paused: many wrong codes were tried on this network.", "warn")
              + " Scan the QR code, or type  code  for a new number.")
    else:
        print("  >>> Pair code:   " + paint(f"  {' '.join(devices.pair_code())}  ", "code") + "   <- type it in the app")
    if nets:
        first = nets[0]
        print("  >>> PC address:  " + paint(first.ip, "addr") + paint(f"   ({netinfo.label(first, True)})", "dim"))
        for n in nets[1:4]:
            print("                   " + paint(n.ip, "addr") + paint(f"   ({netinfo.label(n, True)})", "dim"))
    else:
        print("  >>> PC address:  " + paint("not connected to any network yet", "warn")
              + paint("   join Wi-Fi or the phone's hotspot", "dim"))
    print()
    print(f"  Paired devices: {len(names)}/{devices.MAX_DEVICES}" + (f"  ({', '.join(names)})" if names else ""))
    if devices.pairing_state() == "full":
        print(f"  {devices.MAX_DEVICES} devices paired: a new one can replace one of them (the phone will ask which).")
    if firewall_state() is False:
        print("  " + paint("Windows Firewall may block phones on hotspot / public networks:", "warn")
              + " run allow_firewall.bat once (it asks for permission).")
    r = REMOTE.info()
    if r["state"] != "off":
        print("  Mobile data: " + paint({"starting": "on, checking the router…", "ok": "on, router port opened",
                                          "cgnat": "on, but the internet provider blocks incoming connections (CGNAT)",
                                          "no_upnp": "on, but the router did not open the port (UPnP)"}
                                         .get(r["state"], r["state"]), "ok" if r["state"] == "ok" else "warn"))
        if r["state"] in ("no_upnp", "cgnat"):
            print(router_guide())
    print(f"  Pairing page (big QR code): {PAIRING_URL}   (or type: page)")
    print(f"  AI provider: {eff['provider']}" + (f" / {eff['model']}" if eff['style'] != 'none' else "")
          + ("" if ai.enabled() or eff["style"] == "none" else "  (not ready: set key/model in the app)"))
    print(paint("  Commands: page | qr | devices | add NAME | remove NAME | reset all | ip | code | router | help", "dim"))
    print("=" * 64 + "\n")


def refresh_qr() -> bool:
    """The QR code in this window was used, replaced ("New code") or expired: show the new one. True if shown."""
    global _shown_link
    nets = netinfo.reachable()
    url = pair_url(nets[0].ip if nets else "")
    link = url.rsplit("/p/", 1)[1]
    if not _shown_link or link == _shown_link:
        return False  # this window never showed a QR code (no colours), or it is still the right one
    block = qr_block(url)
    if not block:
        return False
    _shown_link = link
    print("\n  New QR code (the one above was used or has expired):")
    print("\n".join(block))
    print(paint(f"  {url}", "dim") + "\n")
    return True


def watch_networks(stop: threading.Event) -> None:
    """The PC joined or left a network (Wi-Fi, hotspot, cable): show the new address and QR code.
    Also keeps the QR code in this window valid."""
    last = netinfo.signature()
    while not stop.wait(4.0):
        now = netinfo.signature()
        if now != last:
            last = now
            best = netinfo.best()
            print("\n[network] " + (f"now reachable at {best.ip} ({netinfo.label(best, True)})" if best
                                    else "no network right now"))
            if best:
                show_banner()
                continue
        try:
            refresh_qr()
        except Exception:
            pass


def router_guide() -> str:
    """What to change in the router when it did not open the mobile-data port by itself (PC window only)."""
    h = REMOTE.router_help()
    if h["state"] == "ok":
        return "  " + paint(f"Router: port {h['port']} is open ({h['method']}). Mobile data is ready.", "ok")
    if h["state"] == "off":
        return "  Mobile data is off. Turn it on in the app: Settings -> Allow connecting from outside home."
    router = f"http://{h['router']}" if h["router"] else "http://192.168.1.1  (or 192.168.0.1)"
    lines = ["  " + paint("To use the app over mobile data, the router must forward one port to this PC:", "warn"),
             "   1. On this PC open the router page:  " + paint(router, "addr")
             + paint("   (login is usually on a sticker under the router)", "dim"),
             "   2. Turn ON  " + paint("UPnP", "title") + "  (Advanced / Network / NAT / Application)  -> Save",
             "      or add a Port Forwarding / Virtual Server rule:",
             "      protocol " + paint("TCP", "title") + "   outside port " + paint(str(h["port"]), "title")
             + "   inside port " + paint(str(h["port"]), "title") + "   to " + paint(h["local_ip"] or "this PC", "addr"),
             "   3. In the app tap  \"Check again\"  (or type  router  here)."]
    if h["state"] == "cgnat":
        lines = ["  " + paint("The internet provider shares one address between many homes (CGNAT): "
                              "ask it for a public IP address.", "warn"),
                 "   Until then the phone can connect only over IPv6, if both networks have it."]
    if h["error"]:
        lines.append(paint(f"   (details: {h['error'][:150]})", "dim"))
    return "\n".join(lines)


def _router_changed(_state: dict) -> None:
    print("\n[remote] router check:")
    print(router_guide())


def open_pairing_page() -> None:
    try:
        webbrowser.open(PAIRING_URL)
    except Exception:
        pass


CONSOLE_HELP = """
  page           open the pairing page (big QR code + code + address) in the browser
  qr             show the QR code here again (a new one if the old one was used)
  devices        list the paired devices
  add NAME       one-time code (15 min) for a new device called NAME
  remove NAME    unpair that device (its PIN stops working)
  reset all      unpair every device; the pair code works again
  ip             show this PC's addresses (for "enter address manually")
  code           show the pair code again (a new one if it was paused after many wrong guesses)
  router         check the router again (mobile data) and show what to change
"""


def console_command(line: str) -> str:
    """Commands typed in the PC window. Returns the text to print."""
    i18n.set_lang("en")  # the PC window is English (Arabic shows reversed in cmd)
    cmd, _, arg = line.strip().partition(" ")
    cmd, arg = cmd.lower(), arg.strip()
    if not cmd:
        return ""
    if cmd in ("help", "?", "h"):
        return CONSOLE_HELP
    if cmd in ("devices", "d", "list"):
        info = devices.listing()
        rows = [f"  - {d['name']}" + (f"  ({_apps[d['id']]})" if d["id"] in _apps else "")
                + ("" if d["has_pin"] else "  (no PIN yet)") + ("" if d["connected"] else "  (disconnected)")
                for d in info["devices"]]
        return f"  {len(rows)}/{info['max']} devices\n" + ("\n".join(rows) if rows else "  (none)")
    if cmd == "add":
        try:
            inv = devices.invite(arg)
        except devices.PairError as exc:
            return f"  {exc}"
        return (f"  Invite code for «{inv['name']}»:  " + paint(f"  {' '.join(inv['code'])}  ", "code")
                + f"   (valid {inv['expires_in'] // 60} min, one use)\n"
                f"  On the new device: enter this code, the name «{inv['name']}» and a PIN.")
    if cmd == "remove":
        name = devices.remove_by_name(arg)
        return f"  Removed «{name}»." if name else f"  No device called «{arg}». Type: devices"
    if cmd == "reset":
        if arg.lower() != "all":
            return "  This unpairs every device. Type:  reset all"
        devices.reset()
        return "  All devices were unpaired."
    if cmd == "ip":
        return "  PC address: " + paint(", ".join(local_ips()) or "unknown", "addr") + f"  (port {HTTP_PORT})"
    if cmd == "code":
        code = devices.new_pair_code() if devices.code_paused() else devices.pair_code()  # lifts a guessing pause
        return "  Pair code: " + paint(f"  {' '.join(code)}  ", "code")
    if cmd == "qr":
        nets = netinfo.reachable()
        url = pair_url(nets[0].ip if nets else "")
        block = qr_block(url)
        return ("\n".join(block) + "\n" if block else "  (this window cannot show it: type  page)\n") + "  " + url
    if cmd in ("page", "p"):
        open_pairing_page()
        return f"  Opening {PAIRING_URL}"
    if cmd == "router":
        if not REMOTE.running:
            return router_guide()
        REMOTE.on_state, hook = None, REMOTE.on_state  # printed once, below
        try:
            REMOTE.check_now()
        finally:
            REMOTE.on_state = hook
        return router_guide()
    return "  Unknown command. Type: help"


def console_loop(stop: threading.Event) -> None:
    try:
        for line in sys.stdin:
            if stop.is_set():
                break
            out = console_command(line)
            if out:
                print(out)
    except (OSError, ValueError):
        pass  # no console (started hidden)


def _port_in_use(port: int) -> bool:
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.4)
    try:
        s.connect(("127.0.0.1", port))
        return True
    except OSError:
        return False
    finally:
        s.close()


def _running_status() -> dict[str, Any] | None:
    """/status of whatever listens on our port, if it is a Wi-Fi Remote (v1 has no "version")."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{HTTP_PORT}/status", timeout=2) as r:
            info = json.loads(r.read().decode("utf-8"))
        return info if isinstance(info, dict) and info.get("id") else None
    except Exception:
        return None


def _running_version() -> str:
    info = _running_status()
    return str(info.get("version") or "") if info else ""


def parse_netstat_pid(output: str, port: int) -> int | None:
    """PID of the process listening on ``port`` from `netstat -ano -p TCP` (state text may be localised)."""
    for line in output.splitlines():
        parts = line.split()
        if (len(parts) >= 5 and parts[0].upper() == "TCP" and parts[1].endswith(f":{port}")
                and parts[2] in ("0.0.0.0:0", "[::]:0", "*:*")):
            try:
                return int(parts[-1])
            except ValueError:
                continue
    return None


def _win(args: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(args, capture_output=True, timeout=15,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def _listener_pid(port: int) -> int | None:
    if not winapi.IS_WIN:
        return None
    try:
        return parse_netstat_pid(_win(["netstat", "-ano", "-p", "TCP"]).stdout.decode("mbcs", "replace"), port)
    except Exception:
        return None


def _process_name(pid: int) -> str:
    try:
        out = _win(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"]).stdout.decode("mbcs", "replace")
        return out.strip().split(",")[0].strip('"') or "?"
    except Exception:
        return "?"


def _wait_port_free(seconds: float) -> bool:
    end = time.time() + seconds
    while time.time() < end:
        if not _port_in_use(HTTP_PORT):
            return True
        time.sleep(0.5)
    return not _port_in_use(HTTP_PORT)


def claim_port() -> None:
    """Make sure this window owns the port: replace an older/other Wi-Fi Remote, or wait until it is free."""
    if not _port_in_use(HTTP_PORT):
        return
    info = _running_status()
    pid = _listener_pid(HTTP_PORT)
    if info is not None:
        ver = info.get("version") or "1.x (old)"
        print(f"[start] Another Wi-Fi Remote {ver} is running" + (f" (PID {pid})" if pid else "") + " - replacing it...")
        if pid and pid != os.getpid():
            try:
                _win(["taskkill", "/PID", str(pid), "/F"])
            except Exception:
                pass
        if _wait_port_free(6):
            print("[start] Old server stopped.")
            return
    else:
        who = f"{_process_name(pid)} (PID {pid})" if pid else "another program"
        print(f"[start] Port {HTTP_PORT} is used by {who}.")

    print("\n" + "!" * 64)
    print(f"  Port {HTTP_PORT} is still busy, so the phone would talk to the other program.")
    print("  Fix: close the other Wi-Fi Remote window, or end python.exe in Task Manager.")
    print("  If it was started as administrator: right-click start_pc_remote.bat -> Run as administrator.")
    print("  This window keeps waiting and starts by itself once the port is free (Ctrl+C to quit).")
    print("!" * 64 + "\n")
    while _port_in_use(HTTP_PORT):
        time.sleep(2)
    print("[start] Port is free - starting.")


def _warm_apps() -> None:
    import files

    files.warm_cache()


def main() -> None:
    try:
        sys.stdout.reconfigure(errors="replace")  # type: ignore[attr-defined]
    except Exception:
        pass
    if not winapi.IS_WIN:
        print("Note: this companion targets Windows; input/screen calls are simulated on this OS.")
    print(f"Wi-Fi Remote {VERSION} - starting...")
    claim_port()
    winapi.set_dpi_aware()
    settings.load()
    load_devices()
    stop = threading.Event()
    threading.Thread(target=udp_discover_loop, args=(stop,), daemon=True).start()
    threading.Thread(target=watch_networks, args=(stop,), daemon=True).start()
    # reprinted from its own thread: the device registry calls this while it holds its lock
    devices.on_change(lambda: threading.Thread(target=show_banner, daemon=True).start())
    REMOTE.on_state = _router_changed
    apply_remote_access()
    show_banner()
    threading.Thread(target=console_loop, args=(stop,), daemon=True).start()
    threading.Thread(target=ide.detect, daemon=True).start()  # warm the editor cache
    threading.Thread(target=_warm_apps, daemon=True).start()  # programs & games list (Get-StartApps, Steam…)

    try:
        httpd = LocalServer((BIND_HOST, HTTP_PORT), Handler)
    except OSError as exc:
        print(f"\n[error] Cannot open port {HTTP_PORT}: {exc}")
        if getattr(exc, "winerror", None) == 10013:
            print("  Windows reserved this port (Hyper-V / WSL / Docker). Check with:")
            print("  netsh interface ipv4 show excludedportrange protocol=tcp")
        raise
    httpd.daemon_threads = True
    print(f"[http] API on port {HTTP_PORT}")
    if devices.count() == 0:  # first run: show the code big in the browser
        threading.Timer(1.0, open_pairing_page).start()
    try:
        httpd.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        print("\nstopping…")
    finally:
        GAME.stop()
        CONTROL.stop_all()
        WATCH.stop()
        REMOTE.stop()  # also removes the router port forward
        stop.set()
        httpd.server_close()


def _crash_report() -> None:
    """Keep the error visible and saved: the window must never just disappear."""
    text = traceback.format_exc()
    print("\n" + "=" * 64)
    print(text)
    try:
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        log = CONFIG_DIR / "error.log"
        with open(log, "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S") + f" v{VERSION}\n{text}\n")
        print(f"Wi-Fi Remote stopped because of an error. Details saved to: {log}")
    except OSError:
        print("Wi-Fi Remote stopped because of an error (see above).")
    print("Take a photo of this window and send it so it can be fixed.")
    print("=" * 64)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Exception:
        _crash_report()
        sys.exit(1)
