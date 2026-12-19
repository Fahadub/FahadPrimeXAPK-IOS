"""A phone dropping a connection leaves no traceback in the window; real faults still show one."""

import contextlib
import io
import unittest

from tests import __name__ as _setup  # noqa: F401  (sets up the import path)

import pc_server


class QuietDropsTest(unittest.TestCase):
    def setUp(self):
        self.server = pc_server.LocalServer(("127.0.0.1", 0), pc_server.Handler)

    def tearDown(self):
        self.server.server_close()

    def printed(self, exc: BaseException) -> str:
        out = io.StringIO()
        with contextlib.redirect_stderr(out):
            try:
                raise exc
            except BaseException:  # noqa: BLE001 - the server's own handler decides
                self.server.handle_error(None, ("192.168.0.117", 58416))
        return out.getvalue()

    def test_dropped_connections_are_quiet(self):
        for exc in (ConnectionResetError(10054, "forcibly closed"), ConnectionAbortedError(), BrokenPipeError(),
                    TimeoutError()):
            self.assertEqual(self.printed(exc), "", exc)

    def test_other_errors_are_shown(self):
        self.assertIn("ValueError", self.printed(ValueError("a real fault")))


if __name__ == "__main__":
    unittest.main()
