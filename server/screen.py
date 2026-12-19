"""Screen capture via GDI (no dependencies) with the mouse cursor drawn in.

Frames are JPEG, encoded by GDI+, which is part of Windows (small and fast, nothing to install).
Pillow is used instead if it happens to be installed and GDI+ fails; the last resort is PNG
made with the standard library.
"""

from __future__ import annotations

import base64
import ctypes
import io
import struct
import zlib

import winapi

if winapi.IS_WIN:
    from ctypes import wintypes

    gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
    user32 = winapi.user32

    class BITMAPINFOHEADER(ctypes.Structure):
        _fields_ = [
            ("biSize", wintypes.DWORD),
            ("biWidth", wintypes.LONG),
            ("biHeight", wintypes.LONG),
            ("biPlanes", wintypes.WORD),
            ("biBitCount", wintypes.WORD),
            ("biCompression", wintypes.DWORD),
            ("biSizeImage", wintypes.DWORD),
            ("biXPelsPerMeter", wintypes.LONG),
            ("biYPelsPerMeter", wintypes.LONG),
            ("biClrUsed", wintypes.DWORD),
            ("biClrImportant", wintypes.DWORD),
        ]

    class BITMAPINFO(ctypes.Structure):
        _fields_ = [("bmiHeader", BITMAPINFOHEADER), ("bmiColors", wintypes.DWORD * 3)]

    class CURSORINFO(ctypes.Structure):
        _fields_ = [
            ("cbSize", wintypes.DWORD),
            ("flags", wintypes.DWORD),
            ("hCursor", wintypes.HANDLE),
            ("ptScreenPos", wintypes.POINT),
        ]

    class ICONINFO(ctypes.Structure):
        _fields_ = [
            ("fIcon", wintypes.BOOL),
            ("xHotspot", wintypes.DWORD),
            ("yHotspot", wintypes.DWORD),
            ("hbmMask", wintypes.HBITMAP),
            ("hbmColor", wintypes.HBITMAP),
        ]

    def _sig(dll, name, restype, *argtypes):
        fn = getattr(dll, name)
        fn.restype = restype
        fn.argtypes = list(argtypes)
        return fn

    _GetDC = _sig(user32, "GetDC", wintypes.HDC, wintypes.HWND)
    _ReleaseDC = _sig(user32, "ReleaseDC", ctypes.c_int, wintypes.HWND, wintypes.HDC)
    _CreateCompatibleDC = _sig(gdi32, "CreateCompatibleDC", wintypes.HDC, wintypes.HDC)
    _CreateCompatibleBitmap = _sig(gdi32, "CreateCompatibleBitmap", wintypes.HBITMAP, wintypes.HDC, ctypes.c_int, ctypes.c_int)
    _SelectObject = _sig(gdi32, "SelectObject", wintypes.HGDIOBJ, wintypes.HDC, wintypes.HGDIOBJ)
    _DeleteObject = _sig(gdi32, "DeleteObject", wintypes.BOOL, wintypes.HGDIOBJ)
    _DeleteDC = _sig(gdi32, "DeleteDC", wintypes.BOOL, wintypes.HDC)
    _SetStretchBltMode = _sig(gdi32, "SetStretchBltMode", ctypes.c_int, wintypes.HDC, ctypes.c_int)
    _SetBrushOrgEx = _sig(gdi32, "SetBrushOrgEx", wintypes.BOOL, wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_void_p)
    _BitBlt = _sig(
        gdi32, "BitBlt", wintypes.BOOL,
        wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        wintypes.HDC, ctypes.c_int, ctypes.c_int, wintypes.DWORD,
    )
    _StretchBlt = _sig(
        gdi32, "StretchBlt", wintypes.BOOL,
        wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.DWORD,
    )
    _GetDIBits = _sig(
        gdi32, "GetDIBits", ctypes.c_int,
        wintypes.HDC, wintypes.HBITMAP, wintypes.UINT, wintypes.UINT, ctypes.c_void_p,
        ctypes.POINTER(BITMAPINFO), wintypes.UINT,
    )
    _GetCursorInfo = _sig(user32, "GetCursorInfo", wintypes.BOOL, ctypes.POINTER(CURSORINFO))
    _GetIconInfo = _sig(user32, "GetIconInfo", wintypes.BOOL, wintypes.HANDLE, ctypes.POINTER(ICONINFO))
    _DrawIconEx = _sig(
        user32, "DrawIconEx", wintypes.BOOL,
        wintypes.HDC, ctypes.c_int, ctypes.c_int, wintypes.HANDLE, ctypes.c_int, ctypes.c_int,
        wintypes.UINT, wintypes.HBRUSH, wintypes.UINT,
    )

SRCCOPY = 0x00CC0020
HALFTONE = 4


def _draw_cursor(hdc, scale: float, ox: int = 0, oy: int = 0) -> None:
    ci = CURSORINFO()
    ci.cbSize = ctypes.sizeof(CURSORINFO)
    if not _GetCursorInfo(ctypes.byref(ci)) or not (ci.flags & 1) or not ci.hCursor:
        return
    hx = hy = 0
    ii = ICONINFO()
    if _GetIconInfo(ci.hCursor, ctypes.byref(ii)):
        hx, hy = ii.xHotspot, ii.yHotspot
        if ii.hbmMask:
            _DeleteObject(ii.hbmMask)
        if ii.hbmColor:
            _DeleteObject(ii.hbmColor)
    x = int((ci.ptScreenPos.x - ox) * scale) - hx
    y = int((ci.ptScreenPos.y - oy) * scale) - hy
    _DrawIconEx(hdc, x, y, ci.hCursor, 0, 0, 0, None, 3)  # DI_NORMAL, native size (easy to see)


def clip_region(region: tuple[int, int, int, int] | None, sw: int, sh: int) -> tuple[int, int, int, int]:
    """(x, y, w, h) inside the screen; the whole screen when there is none."""
    if not region:
        return 0, 0, sw, sh
    x, y, w, h = (int(v) for v in region)
    x, y = max(0, min(x, sw - 16)), max(0, min(y, sh - 16))
    w, h = max(16, min(w, sw - x)), max(16, min(h, sh - y))
    return x, y, w, h


def capture_bgra(max_w: int = 1280, draw_cursor: bool = True,
                 region: tuple[int, int, int, int] | None = None) -> tuple[int, int, bytes]:
    """Grab the primary screen, or the part ``region`` (x, y, w, h in screen pixels) of it, scaled to at most
    ``max_w`` wide (never enlarged). Returns (w, h, BGRA bytes)."""
    sw, sh = winapi.screen_size()
    rx, ry, rw, rh = clip_region(region, sw, sh)
    if not winapi.IS_WIN:
        w = min(rw, max_w) if max_w > 0 else rw
        h = max(1, int(rh * w / rw))
        return w, h, bytes([40, 30, 20, 255]) * (w * h)
    scale = min(1.0, max_w / rw) if max_w > 0 else 1.0
    tw, th = max(1, int(rw * scale)), max(1, int(rh * scale))
    hdc_screen = _GetDC(None)
    hdc_mem = _CreateCompatibleDC(hdc_screen)
    hbmp = _CreateCompatibleBitmap(hdc_screen, tw, th)
    old = _SelectObject(hdc_mem, hbmp)
    try:
        if scale < 1.0:
            _SetStretchBltMode(hdc_mem, HALFTONE)
            _SetBrushOrgEx(hdc_mem, 0, 0, None)
            _StretchBlt(hdc_mem, 0, 0, tw, th, hdc_screen, rx, ry, rw, rh, SRCCOPY)
        else:
            _BitBlt(hdc_mem, 0, 0, tw, th, hdc_screen, rx, ry, SRCCOPY)
        if draw_cursor:
            try:
                _draw_cursor(hdc_mem, scale, rx, ry)
            except Exception:
                pass
        _SelectObject(hdc_mem, old)
        bmi = BITMAPINFO()
        bmi.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        bmi.bmiHeader.biWidth = tw
        bmi.bmiHeader.biHeight = -th  # top-down rows
        bmi.bmiHeader.biPlanes = 1
        bmi.bmiHeader.biBitCount = 32
        bmi.bmiHeader.biCompression = 0  # BI_RGB
        buf = ctypes.create_string_buffer(tw * th * 4)
        if _GetDIBits(hdc_mem, hbmp, 0, th, buf, ctypes.byref(bmi), 0) == 0:
            raise OSError("GetDIBits failed")
        return tw, th, buf.raw
    finally:
        _DeleteObject(hbmp)
        _DeleteDC(hdc_mem)
        _ReleaseDC(None, hdc_screen)


def _bgra_to_rgb(bgra: bytes) -> bytes:
    rgb = bytearray(len(bgra) // 4 * 3)
    rgb[0::3] = bgra[2::4]
    rgb[1::3] = bgra[1::4]
    rgb[2::3] = bgra[0::4]
    return bytes(rgb)


def encode_png(w: int, h: int, rgb: bytes) -> bytes:
    stride = w * 3
    raw = b"".join(b"\x00" + rgb[y * stride:(y + 1) * stride] for y in range(h))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 3))
        + chunk(b"IEND", b"")
    )


class _GdiPlus:
    """JPEG through GDI+ (gdiplus.dll ships with every Windows since XP): flat C functions, called with ctypes."""

    def __init__(self) -> None:
        from ctypes import wintypes

        self.ok = False
        self._lock = __import__("threading").Lock()
        gp = ctypes.WinDLL("gdiplus")
        ole = ctypes.WinDLL("ole32")
        k32 = ctypes.WinDLL("kernel32")

        class StartupInput(ctypes.Structure):
            _fields_ = [("GdiplusVersion", ctypes.c_uint32), ("DebugEventCallback", ctypes.c_void_p),
                        ("SuppressBackgroundThread", wintypes.BOOL), ("SuppressExternalCodecs", wintypes.BOOL)]

        class Guid(ctypes.Structure):
            _fields_ = [("Data1", ctypes.c_uint32), ("Data2", ctypes.c_uint16), ("Data3", ctypes.c_uint16),
                        ("Data4", ctypes.c_ubyte * 8)]

        class EncoderParameter(ctypes.Structure):
            _fields_ = [("Guid", Guid), ("NumberOfValues", ctypes.c_ulong), ("Type", ctypes.c_ulong),
                        ("Value", ctypes.c_void_p)]

        class EncoderParameters(ctypes.Structure):
            _fields_ = [("Count", ctypes.c_uint), ("Parameter", EncoderParameter * 1)]

        def guid(text: str) -> Guid:
            import uuid

            b = uuid.UUID(text).bytes_le
            g = Guid()
            ctypes.memmove(ctypes.byref(g), b, 16)
            return g

        self.Guid, self.EncoderParameters = Guid, EncoderParameters
        self.jpeg_clsid = guid("557cf401-1a04-11d3-9a73-0000f81ef32e")
        self.quality_guid = guid("1d5be4b5-fa4a-452d-9cdd-5db35105e7eb")

        def sig(dll, name, restype, *argtypes):
            fn = getattr(dll, name)
            fn.restype = restype
            fn.argtypes = list(argtypes)
            return fn

        self.CreateBitmap = sig(gp, "GdipCreateBitmapFromScan0", ctypes.c_int, ctypes.c_int, ctypes.c_int,
                                ctypes.c_int, ctypes.c_int, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p))
        self.Save = sig(gp, "GdipSaveImageToStream", ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p,
                        ctypes.POINTER(Guid), ctypes.c_void_p)
        self.Dispose = sig(gp, "GdipDisposeImage", ctypes.c_int, ctypes.c_void_p)
        self.NewStream = sig(ole, "CreateStreamOnHGlobal", ctypes.c_long, ctypes.c_void_p, wintypes.BOOL,
                             ctypes.POINTER(ctypes.c_void_p))
        self.StreamMemory = sig(ole, "GetHGlobalFromStream", ctypes.c_long, ctypes.c_void_p,
                                ctypes.POINTER(ctypes.c_void_p))
        self.Lock = sig(k32, "GlobalLock", ctypes.c_void_p, ctypes.c_void_p)
        self.Unlock = sig(k32, "GlobalUnlock", wintypes.BOOL, ctypes.c_void_p)
        token = ctypes.c_size_t()
        start = StartupInput(1, None, False, False)
        startup = sig(gp, "GdiplusStartup", ctypes.c_int, ctypes.POINTER(ctypes.c_size_t),
                      ctypes.POINTER(StartupInput), ctypes.c_void_p)
        self.ok = startup(ctypes.byref(token), ctypes.byref(start), None) == 0

    @staticmethod
    def _com(obj: ctypes.c_void_p, index: int, restype, *argtypes):
        """Method ``index`` of a COM object's table (only IStream::Seek and Release are needed)."""
        table = ctypes.cast(ctypes.cast(obj, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))
        return ctypes.WINFUNCTYPE(restype, ctypes.c_void_p, *argtypes)(table[index])

    def jpeg(self, w: int, h: int, bgra: bytes, quality: int) -> bytes:
        buf = ctypes.create_string_buffer(bgra, len(bgra))
        bitmap, stream, memory = ctypes.c_void_p(), ctypes.c_void_p(), ctypes.c_void_p()
        with self._lock:
            if self.CreateBitmap(w, h, w * 4, 0x00022009, buf, ctypes.byref(bitmap)) != 0:  # 32bpp RGB (BGRX)
                raise OSError("GdipCreateBitmapFromScan0 failed")
            try:
                if self.NewStream(None, True, ctypes.byref(stream)) != 0:
                    raise OSError("CreateStreamOnHGlobal failed")
                try:
                    q = ctypes.c_ulong(max(5, min(int(quality), 100)))
                    params = self.EncoderParameters()
                    params.Count = 1
                    params.Parameter[0].Guid = self.quality_guid
                    params.Parameter[0].NumberOfValues = 1
                    params.Parameter[0].Type = 4  # EncoderParameterValueTypeLong
                    params.Parameter[0].Value = ctypes.cast(ctypes.byref(q), ctypes.c_void_p)
                    status = self.Save(bitmap, stream, ctypes.byref(self.jpeg_clsid), ctypes.byref(params))
                    if status != 0:
                        raise OSError(f"GdipSaveImageToStream failed ({status})")
                    size = ctypes.c_ulonglong()
                    seek = self._com(stream, 5, ctypes.c_long, ctypes.c_longlong, ctypes.c_ulong,
                                     ctypes.POINTER(ctypes.c_ulonglong))
                    if seek(stream, 0, 2, ctypes.byref(size)) != 0 or not size.value:  # STREAM_SEEK_END = the size
                        raise OSError("IStream::Seek failed")
                    if self.StreamMemory(stream, ctypes.byref(memory)) != 0:
                        raise OSError("GetHGlobalFromStream failed")
                    ptr = self.Lock(memory)
                    if not ptr:
                        raise OSError("GlobalLock failed")
                    try:
                        return ctypes.string_at(ptr, size.value)
                    finally:
                        self.Unlock(memory)
                finally:
                    self._com(stream, 2, ctypes.c_ulong)(stream)  # IUnknown::Release frees the memory too
            finally:
                self.Dispose(bitmap)


_gdiplus: _GdiPlus | None = None
_gdiplus_failed = False


def _jpeg_gdiplus(w: int, h: int, bgra: bytes, quality: int) -> bytes | None:
    global _gdiplus, _gdiplus_failed
    if not winapi.IS_WIN or _gdiplus_failed:
        return None
    try:
        if _gdiplus is None:
            _gdiplus = _GdiPlus()
        if _gdiplus.ok:
            return _gdiplus.jpeg(w, h, bgra, quality)
        _gdiplus_failed = True
    except Exception as exc:  # an odd system: Pillow or PNG still work
        _gdiplus_failed = True
        print(f"[screen] GDI+ JPEG not available ({exc}); using PNG")
    return None


def _jpeg_pillow(w: int, h: int, bgra: bytes, quality: int) -> bytes | None:
    try:
        from PIL import Image  # optional: only if it is already installed
    except ImportError:
        return None
    img = Image.frombuffer("RGB", (w, h), bgra, "raw", "BGRX", 0, 1)
    out = io.BytesIO()
    img.save(out, "JPEG", quality=max(20, min(int(quality), 95)))
    return out.getvalue()


def encode(w: int, h: int, bgra: bytes, quality: int = 60) -> tuple[bytes, str]:
    """(image bytes, mime type) for a BGRA frame: JPEG when possible, else PNG."""
    for make in (_jpeg_gdiplus, _jpeg_pillow):
        data = make(w, h, bgra, quality)
        if data:
            return data, "image/jpeg"
    return encode_png(w, h, _bgra_to_rgb(bgra)), "image/png"


def capture(max_w: int = 1280, quality: int = 60,
            region: tuple[int, int, int, int] | None = None) -> tuple[bytes, str]:
    """Return (image bytes, mime type): the whole screen, or only ``region`` of it at its own sharpness."""
    w, h, bgra = capture_bgra(max_w, region=region)
    return encode(w, h, bgra, quality)


GRID_W, GRID_H = 48, 27


def snapshot(max_w: int = 1280) -> dict:
    """One screenshot for the AI (base64 + size) and a small brightness grid to tell whether the screen changed."""
    w, h, bgra = capture_bgra(max_w)
    grid = []
    for gy in range(GRID_H):
        y = min(h - 1, int((gy + 0.5) * h / GRID_H))
        for gx in range(GRID_W):
            x = min(w - 1, int((gx + 0.5) * w / GRID_W))
            i = (y * w + x) * 4
            grid.append((bgra[i] + bgra[i + 1] + bgra[i + 2]) // 48)  # 0-15: ignores tiny colour noise
    data, mime = encode(w, h, bgra, 70)
    return {"b64": base64.b64encode(data).decode("ascii"), "mime": mime, "w": w, "h": h, "grid": grid}


def changed(a: list[int] | None, b: list[int] | None, cells: int = 3) -> bool:
    """True when at least ``cells`` grid cells differ (a blinking text cursor alone does not count)."""
    if a is None or b is None or len(a) != len(b):
        return True
    return sum(1 for x, y in zip(a, b) if x != y) >= cells


def capture_b64(max_w: int = 1024) -> tuple[str, str]:
    data, mime = capture(max_w, 70)
    return base64.b64encode(data).decode("ascii"), mime
