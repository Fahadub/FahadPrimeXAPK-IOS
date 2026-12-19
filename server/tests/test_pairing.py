"""Pairing a browser with the QR link or the code, the device limit, and the Home Screen handoff."""

import unittest

from tests import __name__ as _setup  # noqa: F401

import devices


class WebPairingTest(unittest.TestCase):
    def setUp(self):
        devices.load()
        devices.reset()
        devices._ip_fails.clear()
        devices._net_fails.clear()

    def test_link_pairs_once(self):
        link, left = devices.link_code()
        self.assertEqual(len(link), 16)
        self.assertGreater(left, 0)
        res = devices.pair_web(link, "iPhone", "10.0.0.2", "a" * 32)
        self.assertTrue(res["token"])
        self.assertEqual(devices.device_for_token(res["token"])["kind"], "web")
        with self.assertRaises(devices.PairError) as err:  # the same QR code again
            devices.pair_web(link, "iPhone", "10.0.0.3", "b" * 32)
        self.assertEqual(err.exception.status, 401)
        self.assertNotEqual(devices.link_code()[0], link)

    def test_six_digit_code_and_arabic_digits(self):
        code = devices.pair_code()
        arabic = code.translate(str.maketrans("0123456789", "٠١٢٣٤٥٦٧٨٩"))
        res = devices.pair_web(arabic, "Pixel 8", "10.0.0.2", "c" * 32)
        self.assertEqual(res["name"], "Pixel 8")
        self.assertNotEqual(devices.pair_code(), code)  # one use

    def test_same_browser_reuses_its_entry(self):
        key = "d" * 32
        devices.pair_web(devices.link_code()[0], "iPad", "10.0.0.2", key)
        devices.pair_web(devices.link_code()[0], "iPad", "10.0.0.2", key)
        self.assertEqual(devices.count(), 1)

    def test_full_pc_offers_a_replacement(self):
        for i in range(devices.MAX_DEVICES):
            devices.pair_web(devices.link_code()[0], f"Phone {i}", "10.0.0.2", f"{i:032x}")
        link = devices.link_code()[0]
        with self.assertRaises(devices.PairError) as err:
            devices.pair_web(link, "New", "10.0.0.2", "e" * 32)
        self.assertEqual(err.exception.status, 409)
        listed = err.exception.extra["devices"]
        self.assertEqual(len(listed), devices.MAX_DEVICES)
        res = devices.pair_web(link, "New", "10.0.0.2", "e" * 32, replace=listed[0]["id"])
        self.assertEqual(res["replaced"], listed[0]["name"])
        self.assertEqual(devices.count(), devices.MAX_DEVICES)

    def test_handoff_moves_the_session(self):
        res = devices.pair_web(devices.link_code()[0], "iPhone", "10.0.0.2", "f" * 32)
        hand = devices.handoff(res["device_id"])
        got = devices.claim(hand["code"], "10.0.0.2")
        self.assertEqual(got["device_id"], res["device_id"])
        self.assertIsNone(devices.device_for_token(res["token"]))      # Safari's session ended
        self.assertIsNotNone(devices.device_for_token(got["token"]))   # the Home Screen app has its own
        with self.assertRaises(devices.PairError):                     # one use
            devices.claim(hand["code"], "10.0.0.2")

    def test_handoff_survives_a_restart(self):
        res = devices.pair_web(devices.link_code()[0], "iPhone", "10.0.0.2", "f" * 32)
        hand = devices.handoff(res["device_id"])
        devices.load()  # the PC program was restarted
        self.assertEqual(devices.claim(hand["code"], "10.0.0.2")["name"], "iPhone")

    def test_guessing_is_slowed_down(self):
        for _ in range(devices.IP_TRIES_PER_MIN):
            with self.assertRaises(devices.PairError):
                devices.pair_web("wrongwrongwrong1", "x", "10.0.0.9")
        with self.assertRaises(devices.PairError) as err:
            devices.pair_web(devices.link_code()[0], "x", "10.0.0.9")
        self.assertEqual(err.exception.status, 429)

    def test_guessing_from_many_addresses_pauses_the_number(self):
        ip = 0
        for i in range(devices.GLOBAL_FAILS):  # 5 tries each from many addresses: no address is ever refused
            with self.assertRaises(devices.PairError):
                devices.pair_web("%06d" % (i % 1000000), "x", f"10.0.1.{i // devices.IP_TRIES_PER_MIN}")
        self.assertGreater(devices.code_paused(), 0)
        with self.assertRaises(devices.PairError) as err:  # even the right number is refused now
            devices.pair_web(devices.pair_code(), "x", "10.0.2.1", "a1" * 16)
        self.assertEqual(err.exception.status, 429)
        with self.assertRaises(devices.PairError):  # the Android app's route too
            devices.check(devices.pair_code(), "10.0.2.2")
        self.assertTrue(devices.pair_web(devices.link_code()[0], "QR", "10.0.2.3", "a2" * 16)["token"])  # QR still works
        self.assertTrue(devices._ip_fails.get("10.0.1.0"))  # the per-address history was kept
        devices.new_pair_code()  # "New code" on the PC
        self.assertEqual(devices.code_paused(), 0)
        self.assertTrue(devices.pair_web(devices.pair_code(), "y", "10.0.2.4", "a3" * 16)["token"])

    def test_sign_out_cancels_a_home_screen_link(self):
        res = devices.pair_web(devices.link_code()[0], "iPad", "10.0.0.2", "f" * 32)
        hand = devices.handoff(res["device_id"])
        devices.disconnect(res["device_id"])
        with self.assertRaises(devices.PairError):
            devices.claim(hand["code"], "10.0.0.2")

    def test_rename_and_optional_pin(self):
        res = devices.pair_web(devices.link_code()[0], "Phone", "10.0.0.2", "1" * 32)
        self.assertEqual(devices.rename(res["device_id"], "Kitchen iPad"), "Kitchen iPad")
        devices.set_pin(res["device_id"], "4826")
        devices.disconnect(res["device_id"])
        back = devices.reconnect("Kitchen iPad", "4826", res["device_id"], "10.0.0.2")
        self.assertTrue(back["token"])

    def test_android_app_pairing_still_works(self):
        res = devices.pair(devices.pair_code(), "Galaxy", "1234", "10.0.0.2", device_key="ab" * 16)
        self.assertEqual(devices.device_for_token(res["token"])["name"], "Galaxy")
        self.assertEqual(devices.listing()["devices"][0]["kind"], "app")


if __name__ == "__main__":
    unittest.main()
