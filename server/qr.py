"""QR codes made with the standard library only: no packages and no online service.

The PC shows one on the pairing page and in its own window; the phone's camera opens the link inside it.
Byte mode, versions 1-10 (up to 271 bytes), error correction L / M / Q / H.
"""

from __future__ import annotations

MAX_VERSION = 10

# error-correction codewords per block, and number of blocks, for versions 1..10
_ECC_PER_BLOCK = {
    "L": (7, 10, 15, 20, 26, 18, 20, 24, 30, 18),
    "M": (10, 16, 26, 18, 24, 16, 18, 22, 22, 26),
    "Q": (13, 22, 18, 26, 18, 24, 18, 22, 20, 24),
    "H": (17, 28, 22, 16, 22, 28, 26, 26, 24, 28),
}
_BLOCKS = {
    "L": (1, 1, 1, 1, 1, 2, 2, 2, 2, 4),
    "M": (1, 1, 1, 2, 2, 4, 4, 4, 5, 5),
    "Q": (1, 1, 2, 2, 4, 4, 6, 6, 8, 8),
    "H": (1, 1, 2, 4, 4, 4, 5, 6, 8, 8),
}
# centres of the alignment patterns
_ALIGN = ((), (6, 18), (6, 22), (6, 26), (6, 30), (6, 34), (6, 22, 38), (6, 24, 42), (6, 26, 46), (6, 28, 50))
_FORMAT_BITS = {"L": 1, "M": 0, "Q": 3, "H": 2}

Matrix = list[list[bool]]


class QRError(ValueError):
    pass


# --------------------------------------------------------------------------- Reed-Solomon over GF(256)

_EXP = [0] * 512
_LOG = [0] * 256


def _init_field() -> None:
    x = 1
    for i in range(255):
        _EXP[i] = x
        _LOG[x] = i
        x <<= 1
        if x & 0x100:
            x ^= 0x11D
    for i in range(255, 512):
        _EXP[i] = _EXP[i - 255]


_init_field()


def _mul(a: int, b: int) -> int:
    return _EXP[_LOG[a] + _LOG[b]] if a and b else 0


def _generator(degree: int) -> list[int]:
    """(x - a^0)(x - a^1)...(x - a^(degree-1)), highest power first, without the leading 1."""
    poly = [1]
    for i in range(degree):
        poly.append(0)
        for j in range(len(poly) - 1, 0, -1):
            poly[j] ^= _mul(poly[j - 1], _EXP[i])
    return poly[1:]


def _remainder(data: list[int], gen: list[int]) -> list[int]:
    rem = [0] * len(gen)
    for byte in data:
        factor = byte ^ rem[0]
        rem = rem[1:] + [0]
        if factor:
            for i, g in enumerate(gen):
                rem[i] ^= _mul(g, factor)
    return rem


# --------------------------------------------------------------------------- data

def _raw_codewords(ver: int) -> int:
    """Codewords (data + error correction) that fit in a symbol of this version."""
    bits = (16 * ver + 128) * ver + 64
    if ver >= 2:
        n = ver // 7 + 2
        bits -= (25 * n - 10) * n - 55
        if ver >= 7:
            bits -= 36
    return bits // 8


def _data_codewords(ver: int, ecc: str) -> int:
    return _raw_codewords(ver) - _ECC_PER_BLOCK[ecc][ver - 1] * _BLOCKS[ecc][ver - 1]


def capacity(ver: int, ecc: str = "M") -> int:
    """How many bytes of text fit in this version."""
    header = 4 + (8 if ver <= 9 else 16)
    return (_data_codewords(ver, ecc) * 8 - header) // 8


def _pick_version(length: int, ecc: str) -> int:
    for ver in range(1, MAX_VERSION + 1):
        if length <= capacity(ver, ecc):
            return ver
    raise QRError(f"text too long for a QR code here ({length} bytes, at most {capacity(MAX_VERSION, ecc)})")


def _data_words(data: bytes, ver: int, ecc: str) -> list[int]:
    total = _data_codewords(ver, ecc)
    bits: list[int] = []

    def put(value: int, count: int) -> None:
        bits.extend((value >> i) & 1 for i in range(count - 1, -1, -1))

    put(0b0100, 4)  # byte mode
    put(len(data), 8 if ver <= 9 else 16)
    for byte in data:
        put(byte, 8)
    put(0, min(4, total * 8 - len(bits)))  # terminator
    put(0, -len(bits) % 8)
    words = [sum(bit << (7 - k) for k, bit in enumerate(bits[i:i + 8])) for i in range(0, len(bits), 8)]
    pad = 0xEC
    while len(words) < total:
        words.append(pad)
        pad ^= 0xEC ^ 0x11
    return words


def _interleave(words: list[int], ver: int, ecc: str) -> list[int]:
    """Split into blocks, add each block's error correction, then weave the blocks together."""
    blocks = _BLOCKS[ecc][ver - 1]
    ecc_len = _ECC_PER_BLOCK[ecc][ver - 1]
    raw = _raw_codewords(ver)
    short = raw // blocks - ecc_len        # data length of a short block
    n_short = blocks - raw % blocks
    gen = _generator(ecc_len)
    data_parts: list[list[int]] = []
    ecc_parts: list[list[int]] = []
    pos = 0
    for i in range(blocks):
        size = short + (0 if i < n_short else 1)
        part = words[pos:pos + size]
        pos += size
        data_parts.append(part)
        ecc_parts.append(_remainder(part, gen))
    out: list[int] = []
    for i in range(short + 1):
        out.extend(part[i] for part in data_parts if i < len(part))
    for i in range(ecc_len):
        out.extend(part[i] for part in ecc_parts)
    return out


# --------------------------------------------------------------------------- drawing

class _Symbol:
    def __init__(self, ver: int, ecc: str):
        self.ver = ver
        self.ecc = ecc
        self.size = 17 + 4 * ver
        self.dark: Matrix = [[False] * self.size for _ in range(self.size)]
        self.fixed: Matrix = [[False] * self.size for _ in range(self.size)]  # not data: never masked

    def _set(self, x: int, y: int, dark: bool) -> None:
        self.dark[y][x] = dark
        self.fixed[y][x] = True

    def draw_function_patterns(self) -> None:
        size = self.size
        for i in range(size):  # timing
            self._set(6, i, i % 2 == 0)
            self._set(i, 6, i % 2 == 0)
        for cx, cy in ((3, 3), (size - 4, 3), (3, size - 4)):  # finders with their light border
            for dy in range(-4, 5):
                for dx in range(-4, 5):
                    x, y = cx + dx, cy + dy
                    if 0 <= x < size and 0 <= y < size:
                        self._set(x, y, max(abs(dx), abs(dy)) not in (2, 4))
        centres = _ALIGN[self.ver - 1]
        last = len(centres) - 1
        for i, cx in enumerate(centres):
            for j, cy in enumerate(centres):
                if (i, j) in ((0, 0), (0, last), (last, 0)):  # a finder is there
                    continue
                for dy in range(-2, 3):
                    for dx in range(-2, 3):
                        self._set(cx + dx, cy + dy, max(abs(dx), abs(dy)) != 1)
        self.draw_format(0)  # reserves the cells; the real mask is written later
        self.draw_version()

    def draw_format(self, mask: int) -> None:
        size = self.size
        data = _FORMAT_BITS[self.ecc] << 3 | mask
        rem = data
        for _ in range(10):
            rem = (rem << 1) ^ ((rem >> 9) * 0x537)
        bits = (data << 10 | rem) ^ 0x5412

        def bit(i: int) -> bool:
            return bool((bits >> i) & 1)

        for i in range(6):
            self._set(8, i, bit(i))
        self._set(8, 7, bit(6))
        self._set(8, 8, bit(7))
        self._set(7, 8, bit(8))
        for i in range(9, 15):
            self._set(14 - i, 8, bit(i))
        for i in range(8):
            self._set(size - 1 - i, 8, bit(i))
        for i in range(8, 15):
            self._set(8, size - 15 + i, bit(i))
        self._set(8, size - 8, True)  # always dark

    def draw_version(self) -> None:
        if self.ver < 7:
            return
        rem = self.ver
        for _ in range(12):
            rem = (rem << 1) ^ ((rem >> 11) * 0x1F25)
        bits = self.ver << 12 | rem
        for i in range(18):
            dark = bool((bits >> i) & 1)
            a, b = self.size - 11 + i % 3, i // 3
            self._set(a, b, dark)
            self._set(b, a, dark)

    def draw_data(self, words: list[int]) -> None:
        """Zigzag upwards and downwards in two-column strips, from the right."""
        size = self.size
        total = len(words) * 8
        i = 0
        right = size - 1
        while right >= 1:
            if right == 6:  # the timing column is skipped
                right = 5
            upward = ((right + 1) & 2) == 0
            for step in range(size):
                y = size - 1 - step if upward else step
                for x in (right, right - 1):
                    if not self.fixed[y][x] and i < total:
                        self.dark[y][x] = bool((words[i >> 3] >> (7 - (i & 7))) & 1)
                        i += 1
            right -= 2

    def apply_mask(self, mask: int) -> None:
        """XOR the data cells with mask pattern ``mask`` (calling it twice undoes it)."""
        rule = _MASKS[mask]
        for y in range(self.size):
            row, fixed = self.dark[y], self.fixed[y]
            for x in range(self.size):
                if not fixed[x] and rule(x, y):
                    row[x] = not row[x]

    def penalty(self) -> int:
        size, dark = self.size, self.dark
        score = 0
        lines = [list(row) for row in dark] + [[dark[y][x] for y in range(size)] for x in range(size)]
        for line in lines:
            run = 1
            for k in range(1, size):  # long runs of one colour
                if line[k] == line[k - 1]:
                    run += 1
                else:
                    if run >= 5:
                        score += run - 2
                    run = 1
            if run >= 5:
                score += run - 2
            for k in range(size - 10):  # looks like a finder pattern
                window = line[k:k + 11]
                if window in (_FINDER_LIKE, _FINDER_LIKE_REV):
                    score += 40
        for y in range(size - 1):  # 2x2 blocks of one colour
            for x in range(size - 1):
                if dark[y][x] == dark[y][x + 1] == dark[y + 1][x] == dark[y + 1][x + 1]:
                    score += 3
        total = size * size
        ones = sum(sum(row) for row in dark)
        score += int(abs(ones * 100 / total - 50) / 5) * 10  # far from half dark
        return score


_MASKS = (
    lambda x, y: (x + y) % 2 == 0,
    lambda x, y: y % 2 == 0,
    lambda x, y: x % 3 == 0,
    lambda x, y: (x + y) % 3 == 0,
    lambda x, y: (x // 3 + y // 2) % 2 == 0,
    lambda x, y: x * y % 2 + x * y % 3 == 0,
    lambda x, y: (x * y % 2 + x * y % 3) % 2 == 0,
    lambda x, y: ((x + y) % 2 + x * y % 3) % 2 == 0,
)
_FINDER_LIKE = [True, False, True, True, True, False, True, False, False, False, False]
_FINDER_LIKE_REV = _FINDER_LIKE[::-1]


def encode(text: str | bytes, ecc: str = "M", mask: int | None = None) -> Matrix:
    """The QR code for ``text`` as rows of cells (True = dark), without the white border around it."""
    if ecc not in _FORMAT_BITS:
        raise QRError("ecc must be L, M, Q or H")
    data = text.encode("utf-8") if isinstance(text, str) else bytes(text)
    ver = _pick_version(len(data), ecc)
    sym = _Symbol(ver, ecc)
    sym.draw_function_patterns()
    sym.draw_data(_interleave(_data_words(data, ver, ecc), ver, ecc))
    if mask is None:  # the pattern that is easiest for a camera to read
        best = (0, 1 << 30)
        for m in range(8):
            sym.apply_mask(m)
            sym.draw_format(m)
            score = sym.penalty()
            if score < best[1]:
                best = (m, score)
            sym.apply_mask(m)
        mask = best[0]
    elif not 0 <= mask <= 7:
        raise QRError("mask must be 0-7")
    sym.apply_mask(mask)
    sym.draw_format(mask)
    return sym.dark


# --------------------------------------------------------------------------- output

def svg(matrix: Matrix, border: int = 4, dark: str = "#000", light: str = "#fff", title: str = "") -> str:
    """A scalable picture of the code. ``border`` is the white margin in cells (4 is what the standard asks for)."""
    size = len(matrix) + border * 2
    parts: list[str] = []
    for y, row in enumerate(matrix):
        x = 0
        while x < len(row):
            if row[x]:
                start = x
                while x < len(row) and row[x]:
                    x += 1
                parts.append(f"M{start + border} {y + border}h{x - start}v1h{start - x}z")
            else:
                x += 1
    label = f"<title>{_xml(title)}</title>" if title else ""
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" shape-rendering="crispEdges" '
            f'role="img">{label}<rect width="{size}" height="{size}" fill="{_xml(light)}"/>'
            f'<path fill="{_xml(dark)}" d="{"".join(parts)}"/></svg>')


def _xml(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def text_lines(matrix: Matrix, border: int = 2) -> list[str]:
    """The code drawn with half-block characters, two rows of cells per text line.

    Meant to be printed black on white (the caller sets the colours): a full block is two dark cells.
    """
    size = len(matrix) + border * 2
    blank = [False] * size
    rows = [blank] * border + [[False] * border + list(r) + [False] * border for r in matrix] + [blank] * border
    if len(rows) % 2:
        rows.append(blank)
    glyph = {(False, False): " ", (True, False): "▀", (False, True): "▄", (True, True): "█"}
    return ["".join(glyph[(top[x], bottom[x])] for x in range(size)) for top, bottom in zip(rows[0::2], rows[1::2])]
