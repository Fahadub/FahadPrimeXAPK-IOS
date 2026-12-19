"""The game pad's held keys, saving a file to the phone, a shutdown that waits, and watching part of the screen."""

import http.client
import json
import os
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer

from tests import __name__ as _setup  # noqa: F401

import agent
import devices
import keyhold
import pc_server
import terminal
import watch
import winapi


class HeldKeysTest(unittest.TestCase):
    def setUp(self):
        self.keys = keyhold.HeldKeys()
        winapi.SIM_LOG.clear()

    def tearDown(self):
        self.keys.release_all()

    def test_only_game_keys_can_be_held(self):
        for name in ("win", "lwin", "f4", "delete", "apps", "printscreen", ""):
            self.assertFalse(self.keys.down(name), name)
        self.assertEqual(winapi.SIM_LOG, [])
        for name in ("w", "W", "space", "shift", "up", "7"):
            self.assertTrue(self.keys.down(name), name)

    def test_repeated_down_presses_once(self):
        self.keys.down("w")
        self.keys.down("w")  # the phone repeats "down" while the button is held
        self.assertEqual([e for e in winapi.SIM_LOG if e[0] == "key_down"], [("key_down", "w")])
        self.assertTrue(self.keys.up("w"))
        self.assertFalse(self.keys.up("w"))
        self.assertEqual(winapi.SIM_LOG[-1], ("key_up", "w"))

    def test_a_key_whose_up_never_came_is_let_go(self):
        self.keys.down("a")
        self.keys.down("d")
        later = keyhold.time.monotonic() + keyhold.STALE + 1
        self.assertEqual(sorted(self.keys.release_stale(now=later)), ["a", "d"])
        self.assertEqual(self.keys.held(), [])
        self.assertIn(("key_up", "a"), winapi.SIM_LOG)

    def test_release_all(self):
        for k in ("w", "shift", "space"):
            self.keys.down(k)
        self.keys.release_all()
        self.assertEqual(self.keys.held(), [])
        self.assertEqual(sorted(e[1] for e in winapi.SIM_LOG if e[0] == "key_up"), ["shift", "space", "w"])


class ShutdownDelayTest(unittest.TestCase):
    def setUp(self):
        winapi.SIM_LOG.clear()

    def test_now_later_and_nonsense(self):
        agent.system_op("shutdown")
        agent.system_op("shutdown", 600)
        agent.system_op("restart", "3600")
        agent.system_op("shutdown", 10 ** 9)   # at most a day
        agent.system_op("shutdown", "soon")    # not a number: the usual few seconds
        self.assertEqual(winapi.SIM_LOG, [("system", "shutdown"), ("system", "shutdown", 600),
                                          ("system", "restart", 3600), ("system", "shutdown", 86400),
                                          ("system", "shutdown")])


class WatchRegionTest(unittest.TestCase):
    def test_region_is_cleaned(self):
        self.assertIsNone(watch.clean_region(None))
        self.assertIsNone(watch.clean_region("abc"))
        self.assertIsNone(watch.clean_region([0, 0, 1, 1]))          # the whole screen: no crop needed
        self.assertIsNone(watch.clean_region([0.5, 0.5, 0.001, 0.2]))  # too thin to mean anything
        self.assertEqual(watch.clean_region([0.5, 0.5, 0.9, 0.2]), (0.5, 0.5, 0.5, 0.2))  # kept on the screen

    def test_crop_reads_only_the_region(self):
        w, h = 8, 4
        px = bytearray(w * h * 4)
        for y in range(h):
            for x in range(w):
                px[(y * w + x) * 4 + 1] = 200 if (x >= 4 and y >= 2) else 10  # bottom-right quarter is bright
        self.assertEqual(set(watch.crop_green(w, h, bytes(px), (0.5, 0.5, 0.5, 0.5))), {200})
        self.assertEqual(set(watch.crop_green(w, h, bytes(px), (0.0, 0.0, 0.5, 0.5))), {10})
        self.assertEqual(len(watch.crop_green(w, h, bytes(px), None)), w * h // 2)


class ControlRoutesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pc_server.settings.load()
        devices.load()
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), pc_server.Handler)
        cls.httpd.daemon_threads = True
        cls.port = cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def call(self, method, path, body=None, token=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        data = json.dumps(body).encode() if body is not None else None
        hdrs = {"Content-Type": "application/json"} if data else {}
        if token:
            hdrs["X-Auth-Token"] = token
        conn.request(method, path, body=data, headers=hdrs)
        r = conn.getresponse()
        raw = r.read()
        conn.close()
        ctype = r.getheader("Content-Type") or ""
        return r.status, (json.loads(raw) if "json" in ctype else raw), r

    def setUp(self):
        devices.reset()
        devices._ip_fails.clear()
        devices._net_fails.clear()
        _, state, _ = self.call("GET", "/pairing/state")
        link = state["url"].rsplit("/p/", 1)[1]
        _, res, _ = self.call("POST", "/web/pair", {"code": link, "name": "iPhone", "device_key": "7" * 32})
        self.token = res["token"]
        _, devs, _ = self.call("GET", "/devices", token=self.token)
        self.device = devs["devices"][0]["id"]
        winapi.SIM_LOG.clear()

    def tearDown(self):
        keyhold.HELD.release_all()

    def test_game_pad_keys(self):
        status, res, _ = self.call("POST", "/cmd", {"action": "keys.down"}, self.token)
        self.assertTrue(res["ok"])  # keys.down is still the Down arrow the Android app sends
        self.assertEqual(winapi.SIM_LOG, [("key_down", "down"), ("key_up", "down")])
        self.assertEqual(keyhold.HELD.held(), [])
        winapi.SIM_LOG.clear()
        status, res, _ = self.call("POST", "/cmd", {"action": "keys.hold", "payload": {"key": "w"}}, self.token)
        self.assertEqual((status, res["ok"]), (200, True))
        self.assertEqual(keyhold.HELD.held(), ["w"])
        status, res, _ = self.call("POST", "/cmd", {"action": "keys.hold", "payload": {"key": "lwin"}}, self.token)
        self.assertFalse(res["ok"])
        status, res, _ = self.call("POST", "/cmd", {"action": "keys.release", "payload": {"key": "w"}}, self.token)
        self.assertTrue(res["ok"])
        self.call("POST", "/cmd", {"action": "keys.hold", "payload": {"key": "space"}}, self.token)
        status, res, _ = self.call("POST", "/cmd", {"action": "keys.release_all"}, self.token)
        self.assertEqual((res["ok"], keyhold.HELD.held()), (True, []))
        status, _, _ = self.call("POST", "/cmd", {"action": "keys.hold", "payload": {"key": "w"}})
        self.assertEqual(status, 401)  # never without pairing

    def test_shutdown_later_from_the_phone(self):
        status, res, _ = self.call("POST", "/cmd", {"action": "system.shutdown", "payload": {"delay": 600}}, self.token)
        self.assertTrue(res["ok"], res)
        self.assertIn(("system", "shutdown", 600), winapi.SIM_LOG)

    def test_download_a_file(self):
        folder = tempfile.mkdtemp(prefix="wr-dl-")
        name = "تقرير final.txt"
        with open(os.path.join(folder, name), "wb") as fh:
            fh.write(b"hello" * 1000)
        os.mkdir(os.path.join(folder, "sub"))
        terminal.set_cwd(self.device, folder)
        from urllib.parse import quote
        status, body, r = self.call("GET", "/files/download?name=" + quote(name), token=self.token)
        self.assertEqual(status, 200)
        self.assertEqual(body, b"hello" * 1000)
        self.assertIn("attachment", r.getheader("Content-Disposition"))
        self.assertIn("filename*=UTF-8''" + quote(name), r.getheader("Content-Disposition"))
        for bad in ("../secret.txt", "..", "sub/x", "..%5Csecret.txt", ""):
            status, _, _ = self.call("GET", "/files/download?name=" + bad, token=self.token)
            self.assertEqual(status, 400, bad)
        status, _, _ = self.call("GET", "/files/download?name=missing.txt", token=self.token)
        self.assertEqual(status, 404)
        status, _, _ = self.call("GET", "/files/download?name=sub", token=self.token)
        self.assertEqual(status, 404)  # a folder is not a file
        status, _, _ = self.call("GET", "/files/download?name=" + quote(name))
        self.assertEqual(status, 401)

    def test_volume_level(self):
        status, res, _ = self.call("POST", "/cmd", {"action": "media.volume_set", "payload": {"level": 130}}, self.token)
        self.assertEqual((res["ok"], res["level"]), (True, 100))
        status, res, _ = self.call("POST", "/cmd", {"action": "media.volume_set", "payload": {"level": 35, "muted": True}}, self.token)
        status, res, _ = self.call("POST", "/cmd", {"action": "media.volume_get"}, self.token)
        self.assertEqual((res["level"], res["muted"]), (35, True))
        self.call("POST", "/cmd", {"action": "media.volume_set", "payload": {"muted": False}}, self.token)

    def test_places(self):
        status, res, _ = self.call("GET", "/files/places", token=self.token)
        self.assertEqual(status, 200)
        self.assertIn("Home", res["places"])

    def test_download_link_for_the_browser(self):
        folder = tempfile.mkdtemp(prefix="wr-tk-")
        with open(os.path.join(folder, "video.mp4"), "wb") as fh:
            fh.write(b"\0" * 70000)
        terminal.set_cwd(self.device, folder)
        status, res, _ = self.call("POST", "/files/ticket", {"name": "video.mp4"}, self.token)
        self.assertTrue(res["ok"], res)
        status, body, r = self.call("GET", res["url"])  # no token: the link itself is the key
        self.assertEqual((status, len(body), r.getheader("Content-Type")), (200, 70000, "video/mp4"))
        status, _, _ = self.call("GET", "/files/get/made-up-ticket/video.mp4")
        self.assertEqual(status, 404)
        status, res, _ = self.call("POST", "/files/ticket", {"name": "../video.mp4"}, self.token)
        self.assertEqual(status, 400)

    def upload(self, name, data, token=True):
        from urllib.parse import quote
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        hdrs = {"Content-Type": "application/octet-stream"}
        if token:
            hdrs["X-Auth-Token"] = self.token
        conn.request("POST", "/files/upload?name=" + quote(name), body=data, headers=hdrs)
        r = conn.getresponse()
        res = json.loads(r.read())
        conn.close()
        return r.status, res

    def test_upload_from_the_phone(self):
        folder = tempfile.mkdtemp(prefix="wr-up-")
        terminal.set_cwd(self.device, folder)
        status, res = self.upload("صورة.jpg", b"abc" * 1000)
        self.assertEqual((status, res["name"]), (200, "صورة.jpg"))
        status, res = self.upload("صورة.jpg", b"second")
        self.assertEqual(res["name"], "صورة (2).jpg")  # never replaces a file
        with open(os.path.join(folder, "صورة.jpg"), "rb") as fh:
            self.assertEqual(fh.read(), b"abc" * 1000)
        status, res = self.upload("..\\evil.bat", b"x")
        self.assertEqual(res["name"], ".._evil.bat")  # stays in the folder
        status, res = self.upload("CON.txt", b"x")
        self.assertEqual(res["name"], "_CON.txt")      # a Windows device name would not be a file
        status, res = self.upload("a.txt", b"x", token=False)
        self.assertEqual(status, 401)
        self.assertEqual(sorted(os.listdir(folder)), sorted(["صورة.jpg", "صورة (2).jpg", ".._evil.bat", "_CON.txt"]))

    def test_watch_with_a_region_and_change_mode(self):
        status, res, _ = self.call("POST", "/watch/start", {"label": "download", "minutes": 5, "mode": "change",
                                                             "region": [0.1, 0.2, 0.3, 0.4]}, self.token)
        try:
            self.assertEqual(status, 200, res)
            status, st, _ = self.call("GET", "/watch/status", token=self.token)
            self.assertTrue(st["running"])
            self.assertEqual(st["mode"], "change")
            self.assertEqual(st["region"], [0.1, 0.2, 0.3, 0.4])
            self.assertGreaterEqual(st["elapsed"], 0)
        finally:
            self.call("POST", "/watch/stop", {}, self.token)


if __name__ == "__main__":
    unittest.main()
