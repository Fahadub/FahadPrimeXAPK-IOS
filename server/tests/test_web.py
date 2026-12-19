"""The HTTP side: web app files, QR link pairing, the local-only pairing page and the Host check."""

import http.client
import json
import threading
import unittest
from http.server import ThreadingHTTPServer

from tests import __name__ as _setup  # noqa: F401

import devices
import pc_server


class WebServerTest(unittest.TestCase):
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

    def setUp(self):
        devices.reset()
        devices._ip_fails.clear()
        devices._net_fails.clear()

    def call(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        data = json.dumps(body).encode() if body is not None else None
        hdrs = {"Content-Type": "application/json"} if data else {}
        hdrs.update(headers or {})
        conn.request(method, path, body=data, headers=hdrs)
        r = conn.getresponse()
        raw = r.read()
        conn.close()
        ctype = r.getheader("Content-Type") or ""
        return r.status, (json.loads(raw) if "json" in ctype else raw), r

    def test_android_app_still_gets_json_status(self):
        status, body, _ = self.call("GET", "/")
        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        self.assertEqual(body["version"].split(".")[0], "4")  # the app needs a major version of 2 or more

    def test_browser_gets_the_app(self):
        status, body, r = self.call("GET", "/", headers={"Accept": "text/html"})
        self.assertEqual(status, 200)
        self.assertIn(b"/web/app.js", body)
        self.assertIn("script-src 'self'", r.getheader("Content-Security-Policy"))
        status, body, r = self.call("GET", "/web/app.js")
        self.assertEqual((status, r.getheader("Content-Type").split(";")[0]), (200, "text/javascript"))
        status, _, r2 = self.call("GET", "/web/app.js", headers={"If-None-Match": r.getheader("ETag")})
        self.assertEqual(status, 304)

    def test_no_files_outside_the_web_folder(self):
        for path in ("/web/../pc_server.py", "/web/..%2fpc_server.py", "/web/.hidden", "/web/fonts/../../devices.py",
                     "/web/x.py"):
            status, _, _ = self.call("GET", path)
            self.assertEqual(status, 404, path)

    def test_other_sites_names_are_refused(self):
        status, _, _ = self.call("GET", "/status", headers={"Host": "attacker.example.com"})
        self.assertEqual(status, 421)
        for host in ("192.168.1.20:47801", "[fe80::1]:47801", "localhost", "my-pc", "my-pc.local", "desktop.mshome.net"):
            status, _, _ = self.call("GET", "/status", headers={"Host": host})
            self.assertEqual(status, 200, host)

    def test_qr_link_pairing_end_to_end(self):
        status, state, _ = self.call("GET", "/pairing/state")
        self.assertEqual(status, 200)
        link = state["url"].rsplit("/p/", 1)[1]
        status, page, _ = self.call("GET", "/p/" + link, headers={"Accept": "text/html"})
        self.assertEqual(status, 200)
        status, res, _ = self.call("POST", "/web/pair", {"code": link, "name": "iPhone", "device_key": "9" * 32})
        self.assertEqual(status, 200, res)
        token = res["token"]
        status, dev, _ = self.call("GET", "/devices", headers={"X-Auth-Token": token})
        self.assertEqual((status, dev["devices"][0]["kind"]), (200, "web"))
        status, cmd, _ = self.call("POST", "/cmd", {"action": "mouse.move_rel", "payload": {"dx": 5, "dy": 3}},
                                   headers={"X-Auth-Token": token})
        self.assertEqual(status, 200)
        status, hand, _ = self.call("POST", "/web/handoff", {}, headers={"X-Auth-Token": token})
        self.assertEqual(status, 200)
        status, manifest, _ = self.call("GET", "/manifest.webmanifest?h=" + hand["code"])
        self.assertEqual(manifest["start_url"], "/?h=" + hand["code"])
        status, claimed, _ = self.call("POST", "/web/claim", {"code": hand["code"]})
        self.assertEqual(status, 200)
        status, _, _ = self.call("GET", "/devices", headers={"X-Auth-Token": token})
        self.assertEqual(status, 401)  # the browser tab's session moved to the Home Screen app
        status, _, _ = self.call("GET", "/devices", headers={"X-Auth-Token": claimed["token"]})
        self.assertEqual(status, 200)

    def test_wrong_link_is_refused(self):
        status, res, _ = self.call("POST", "/web/pair", {"code": "notthelinkcode00"})
        self.assertEqual(status, 401)
        self.assertFalse(res["ok"])

    def test_pairing_page_needs_this_pc(self):
        status, body, _ = self.call("GET", "/pairing")
        self.assertEqual(status, 200)
        self.assertIn(b"pairing.js", body)
        status, svg, r = self.call("GET", "/pairing/qr.svg")
        self.assertEqual((status, r.getheader("Content-Type")), (200, "image/svg+xml"))
        self.assertTrue(svg.startswith(b"<svg"))

    def test_pairing_secrets_need_the_loopback_name(self):
        loop = f"127.0.0.1:{self.port}"
        for headers in ({"Host": f"my-pc.local:{self.port}"}, {"Host": f"my-pc:{self.port}"},  # names others can answer for
                        {"Host": loop, "Sec-Fetch-Site": "cross-site"},
                        {"Host": loop, "Origin": "http://attacker.example"}):
            status, _, _ = self.call("GET", "/pairing/state", headers=headers)
            self.assertEqual(status, 403, headers)
        status, _, _ = self.call("POST", "/pairing/new", {}, headers={"Host": loop, "Origin": "http://attacker.example"})
        self.assertEqual(status, 403)
        status, _, _ = self.call("GET", "/pairing/state", headers={"Host": f"localhost:{self.port}",
                                                                    "Sec-Fetch-Site": "same-origin"})
        self.assertEqual(status, 200)

    def test_window_shows_a_new_qr_code_when_the_old_one_changes(self):
        import contextlib
        import io

        pc_server._color_on = True
        try:
            pc_server._shown_link = devices.link_code()[0]
            self.assertFalse(pc_server.refresh_qr())   # still the right one
            devices.new_link_code()                     # used, expired or "New code"
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertTrue(pc_server.refresh_qr())
            self.assertIn("/p/" + devices.link_code()[0], out.getvalue())
            self.assertFalse(pc_server.refresh_qr())
        finally:
            pc_server._color_on = None
            pc_server._shown_link = ""

    def test_new_code_button(self):
        before = devices.pair_code()
        status, _, _ = self.call("POST", "/pairing/new", {})
        self.assertEqual(status, 200)
        self.assertNotEqual(devices.pair_code(), before)


if __name__ == "__main__":
    unittest.main()
