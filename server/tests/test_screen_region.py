"""Zooming in on the phone: the part of the screen it asks for, kept inside the screen."""

import unittest

from tests import __name__ as _setup  # noqa: F401  (sets up the import path)

import pc_server
import screen


class ScreenRegionTest(unittest.TestCase):
    def test_no_region_is_the_whole_screen(self):
        self.assertIsNone(pc_server.screen_region({"w": "1280"}, 1920, 1080))
        self.assertEqual(screen.clip_region(None, 1920, 1080), (0, 0, 1920, 1080))

    def test_fractions_become_pixels(self):
        r = pc_server.screen_region({"x": "0.25", "y": "0.5", "rw": "0.5", "rh": "0.25"}, 1920, 1080)
        self.assertEqual(r, (480, 540, 960, 270))

    def test_bad_values_are_ignored(self):
        for q in ({"x": "a", "y": "0", "rw": "1", "rh": "1"}, {"x": "-0.1", "y": "0", "rw": "0.5", "rh": "0.5"},
                  {"x": "0", "y": "0", "rw": "1.5", "rh": "0.5"}, {"x": "0", "y": "0", "rw": "0", "rh": "0.5"}):
            self.assertIsNone(pc_server.screen_region(q, 1920, 1080), q)

    def test_kept_inside_the_screen(self):
        self.assertEqual(screen.clip_region((1900, 1070, 500, 500), 1920, 1080), (1900, 1064, 20, 16))
        self.assertEqual(screen.clip_region((-50, -50, 100, 100), 1920, 1080), (0, 0, 100, 100))
        self.assertEqual(screen.clip_region((10, 10, 2, 2), 1920, 1080), (10, 10, 16, 16))

    def test_a_part_is_never_enlarged(self):
        w, h, data = screen.capture_bgra(4000, region=(100, 100, 640, 360))
        self.assertEqual((w, h), (640, 360))
        self.assertEqual(len(data), w * h * 4)
        w, h, _ = screen.capture_bgra(320, region=(100, 100, 640, 360))
        self.assertEqual((w, h), (320, 180))


if __name__ == "__main__":
    unittest.main()
