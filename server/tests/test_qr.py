"""The QR encoder: sizes, structure, and a known reference symbol."""

import unittest

from tests import __name__ as _setup  # noqa: F401  (sets up the import path)

import qr


class QRTest(unittest.TestCase):
    def test_sizes_grow_with_the_text(self):
        self.assertEqual(len(qr.encode("http://192.168.1.5:47801/p/abcd", "M")), 29)  # version 3
        for ver in range(1, qr.MAX_VERSION + 1):
            m = qr.encode("x" * qr.capacity(ver, "L"), "L")
            self.assertEqual(len(m), 17 + 4 * ver)
            self.assertTrue(all(len(row) == len(m) for row in m))

    def test_too_long_is_refused(self):
        with self.assertRaises(qr.QRError):
            qr.encode("x" * (qr.capacity(qr.MAX_VERSION, "M") + 1), "M")

    def test_finder_and_timing_patterns(self):
        m = qr.encode("http://172.20.10.2:47801/p/k7fj2abcdefghmnp")
        n = len(m)
        for cx, cy in ((3, 3), (n - 4, 3), (3, n - 4)):
            self.assertTrue(m[cy][cx])                      # centre of a finder
            self.assertFalse(m[cy - 2][cx])                 # its light ring
            self.assertTrue(m[cy - 3][cx])                  # its dark ring
        self.assertEqual([m[6][x] for x in range(8, n - 8)], [x % 2 == 0 for x in range(8, n - 8)])
        self.assertTrue(m[n - 8][8])                        # the module that is always dark

    def test_published_error_correction_vectors(self):
        # version 1-M examples from ISO/IEC 18004 (Annex I, "01234567") and the well-known "HELLO WORLD" walkthrough
        gen = qr._generator(10)
        self.assertEqual(qr._remainder([16, 32, 12, 86, 97, 128, 236, 17, 236, 17, 236, 17, 236, 17, 236, 17], gen),
                         [165, 36, 212, 193, 237, 54, 199, 135, 44, 85])
        self.assertEqual(qr._remainder([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], gen),
                         [196, 35, 39, 119, 235, 215, 231, 226, 93, 23])

    def test_byte_mode_stream(self):
        # mode 0100, length 00000101, then the bytes of "hello", terminator and the 236/17 pad codewords
        self.assertEqual(qr._data_words(b"hello", 1, "M"),
                         [64, 86, 134, 86, 198, 198, 240, 236, 17, 236, 17, 236, 17, 236, 17, 236])

    def test_svg_and_text_output(self):
        m = qr.encode("hello")
        svg = qr.svg(m, title="a<b")
        self.assertTrue(svg.startswith("<svg") and "a&lt;b" in svg)
        lines = qr.text_lines(m, border=2)
        self.assertEqual(len(lines), (len(m) + 4 + 1) // 2)
        self.assertTrue(all(len(line) == len(m) + 4 for line in lines))


if __name__ == "__main__":
    unittest.main()
