"""A real reset from a phone, which app a phone uses, and the phone name from an Android app."""

import contextlib
import io
import json
import socket
import struct
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler

from tests import __name__ as _setup  # noqa: F401

import devices
import pc_server
import settings


class Hello(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"  # keep-alive, like the PC program

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"ok")


class Probe(pc_server.LocalServer):
    def __init__(self, *args):
        super().__init__(*args)
        self.errors = []
        self.done = threading.Event()

    def handle_error(self, request, client_address):
        self.errors.append(type(sys.exc_info()[1]))
        super().handle_error(request, client_address)
        self.done.set()


class RealResetTest(unittest.TestCase):
    def setUp(self):
        self.httpd = Probe(("127.0.0.1", 0), Hello)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()

    def ask(self, path):
        s = socket.create_connection(("127.0.0.1", self.port))
        s.sendall(f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n".encode())
        return s

    def test_a_reset_connection_is_not_printed(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            s = self.ask("/")
            self.assertTrue(s.recv(1024).startswith(b"HTTP/1.1 200"))
            # the phone goes to the background: Android drops the open connection with a reset
            s.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
            s.close()
            self.assertTrue(self.httpd.done.wait(5))
        self.assertEqual(self.httpd.errors, [ConnectionResetError])
        self.assertEqual(err.getvalue(), "")


class WhichAppTest(unittest.TestCase):
    def test_user_agents(self):
        wv = "Mozilla/5.0 (Linux; Android 16; SM-A075F Build/CP2A.260605.0; wv) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36"
        self.assertEqual(pc_server.app_of(wv + " WifiRemoteApp/2.1"), "Android app v2.1")
        self.assertEqual(pc_server.app_of(wv + " WifiRemoteApp/3.0"), "Android app v3.0")
        self.assertEqual(pc_server.app_of("Dalvik/2.1.0 (Linux; U; Android 16; SM-A075F Build/CP2A.260605.0)"),
                         "Android app v1 (WifiRemote.apk)")
        self.assertEqual(pc_server.app_of("Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Safari/604.1"), "browser")
        self.assertEqual(pc_server.app_of(""), "browser")

    def test_said_once_per_phone(self):
        pc_server._apps.clear()
        out = io.StringIO()
        dev = {"id": "dtest", "name": "SM-A075F"}
        with contextlib.redirect_stdout(out):
            for _ in range(3):
                pc_server.note_app(dev, "Mozilla/5.0 (Linux; Android 16) WifiRemoteApp/3.0")
            pc_server.note_app(dev, "Mozilla/5.0 (Linux; Android 16) WifiRemoteApp/2.1")
        self.assertEqual(out.getvalue().splitlines(), ["[phone] «SM-A075F» is using the Android app v3.0",
                                                       "[phone] «SM-A075F» is using the Android app v2.1"])
        self.assertEqual(pc_server.console_command("devices").count("Android app"), 0)  # not a paired phone

    def test_the_apps_own_requests_do_not_count(self):
        # v2.2 and v3 check for alerts with Android's own User-Agent ("Dalvik/..."): still the same app
        pc_server._apps.clear()
        out = io.StringIO()
        web = {"id": "dweb", "name": "Galaxy", "kind": "web"}
        old = {"id": "dold", "name": "Old phone"}  # paired with a PIN from the first app
        dalvik = "Dalvik/2.1.0 (Linux; U; Android 16; SM-A075F Build/CP2A.260605.0)"
        with contextlib.redirect_stdout(out):
            pc_server.note_app(web, "Mozilla/5.0 (Linux; Android 16; SM-A075F; wv) WifiRemoteApp/2.2")
            for _ in range(3):
                pc_server.note_app(web, dalvik)
                pc_server.note_app(web, "Mozilla/5.0 (Linux; Android 16; SM-A075F; wv) WifiRemoteApp/2.2")
            pc_server.note_app(old, dalvik)
        self.assertEqual(out.getvalue().splitlines(), ["[phone] «Galaxy» is using the Android app v2.2",
                                                       "[phone] «Old phone» is using the Android app v1 (WifiRemote.apk)"])


class PhoneNameTest(unittest.TestCase):
    def setUp(self):
        devices.load()
        devices.reset()
        devices._ip_fails.clear()
        devices._net_fails.clear()

    def test_build_part_is_dropped(self):
        self.assertEqual(devices.clean_name("SM-A075F Build/CP2A.260605.0"), "SM-A075F")
        self.assertEqual(devices.clean_name("Redmi Note 13 Pro Build/UKQ"), "Redmi Note 13 Pro")
        self.assertEqual(devices.clean_name("Pixel 8"), "Pixel 8")
        self.assertEqual(devices.clean_name("Build/X"), "Build/X")
        res = devices.pair_web(devices.link_code()[0], "SM-A075F Build/CP2A.260605.0", "10.0.0.2", "e" * 32)
        self.assertEqual(res["name"], "SM-A075F")

    def test_saved_names_are_tidied(self):
        path = settings.CONFIG_DIR / "devices.json"
        settings.CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        recs = {"d1": {"name": "iPhone", "key": "1" * 32, "token_sha": None, "pin": None, "kind": "web"},
                "d2": {"name": "SM-A075F Build/CP2A.260605.0", "key": "2" * 32, "token_sha": None, "pin": None,
                       "kind": "web"}}
        path.write_text(json.dumps({"version": 2, "devices": recs}), encoding="utf-8")
        devices.load()
        self.assertEqual(devices.names(), ["iPhone", "SM-A075F"])
        saved = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(saved["devices"]["d2"]["name"], "SM-A075F")


if __name__ == "__main__":
    unittest.main()
