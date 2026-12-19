"""Which addresses can a phone reach this PC on?

Home Wi-Fi and a network cable are the usual answers, but the remote must also work with no router at all:

  * the phone shares its internet (hotspot) and the PC joins it      -> the phone is the gateway
  * the PC shares its internet (Windows "Mobile hotspot")            -> the PC is 192.168.137.1
  * the phone is plugged in and shares over USB, or over Bluetooth   -> a "Remote NDIS" / Apple / PAN adapter

Every adapter is listed with what it is, best guess first. Virtual adapters (VirtualBox, WSL, VPNs...)
come last: a phone is never on those. Standard library only.
"""

from __future__ import annotations

import ctypes
import ipaddress
import os
import socket
import struct
import sys
import threading
import time
from dataclasses import dataclass

IS_WIN = sys.platform == "win32"

# interface types (IANA ifType), as Windows reports them
IF_ETHERNET, IF_PPP, IF_LOOPBACK, IF_VIRTUAL, IF_WIFI, IF_TUNNEL, IF_WWAN, IF_WWAN2 = 6, 23, 24, 53, 71, 131, 243, 244

_VIRTUAL_WORDS = ("virtualbox", "vmware", "hyper-v", "vethernet", "wsl", "docker", "tap-windows", "tap adapter",
                  "wireguard", "wintun", "openvpn", "zerotier", "tailscale", "hamachi", "loopback", "npcap",
                  "virtual ethernet", "fortinet", "anyconnect", "vpn", "nordlynx", "radmin", "parallels",
                  "sandbox", "teredo", "isatap", "6to4", "pseudo")
_PC_HOTSPOT_WORDS = ("wi-fi direct virtual adapter", "hosted network virtual adapter")
_USB_WORDS = ("remote ndis", "rndis", "apple mobile device ethernet", "usbncm", "usb ncm", "cdc ncm", "cdc ecm",
              "iphone")
_CGNAT = ipaddress.ip_network("100.64.0.0/10")
_SCORES = {"usb": 95, "wifi": 90, "cable": 85, "pc_hotspot": 80, "bluetooth": 60, "other": 40, "cellular": 15,
           "virtual": 10}


@dataclass(frozen=True)
class Net:
    """One address of this PC."""

    ip: str
    prefix: int        # 24 for 255.255.255.0
    name: str          # what the system calls the adapter: "Wi-Fi", "Ethernet 2"
    desc: str          # the hardware: "Intel(R) Wi-Fi 6 AX201"
    kind: str          # wifi | cable | pc_hotspot | usb | bluetooth | cellular | virtual | other
    gateway: str = ""  # the router on that adapter, "" when it has none
    phone: str = ""    # "iphone" / "android" when the gateway looks like a phone sharing its internet
    score: int = 0     # higher = more likely the one a phone is on

    @property
    def network(self) -> ipaddress.IPv4Network:
        return ipaddress.ip_network(f"{self.ip}/{self.prefix}", strict=False)

    @property
    def broadcast(self) -> str:
        return str(self.network.broadcast_address)

    def has(self, ip: str) -> bool:
        """Is ``ip`` on this adapter's network?"""
        try:
            return ipaddress.ip_address(ip) in self.network
        except ValueError:
            return False


def classify(name: str, desc: str, iftype: int, ip: str, prefix: int, gateway: str) -> tuple[str, str]:
    """(kind, phone) for one adapter address. Pure text rules, so they can be tested anywhere."""
    text = f"{name} {desc}".lower()
    phone = ""
    if gateway.startswith("172.20.10.") or (ip.startswith("172.20.10.") and prefix >= 28):
        phone = "iphone"   # iOS Personal Hotspot always uses 172.20.10.0/28
    elif gateway.startswith(("192.168.42.", "192.168.43.", "192.168.44.", "192.168.49.")):
        phone = "android"  # the classic Android tethering networks (USB, Wi-Fi, Bluetooth, Wi-Fi Direct)
    try:
        cgnat = ipaddress.ip_address(ip) in _CGNAT
    except ValueError:
        cgnat = False
    if any(w in text for w in _PC_HOTSPOT_WORDS) or ip == "192.168.137.1":
        return "pc_hotspot", ""
    if any(w in text for w in _USB_WORDS):
        return "usb", phone
    if "bluetooth" in text:
        return "bluetooth", phone
    if iftype in (IF_WWAN, IF_WWAN2):
        return "cellular", ""
    if iftype in (IF_TUNNEL, IF_PPP, IF_VIRTUAL, IF_LOOPBACK) or cgnat or any(w in text for w in _VIRTUAL_WORDS):
        return "virtual", ""
    if iftype == IF_WIFI:
        return "wifi", phone
    if iftype == IF_ETHERNET:
        return "cable", phone
    return "other", phone


def _score(kind: str, phone: str, gateway: str, primary: bool) -> int:
    score = _SCORES.get(kind, 40)
    if phone:
        score = 100  # the gateway is the phone itself: it can certainly reach us
    elif kind in ("wifi", "cable", "other") and not gateway:
        score -= 35  # a network that leads nowhere (direct cable, switched-off router)
    return score + (3 if primary else 0)


def _primary_ip() -> str:
    """The address used for going out to the internet. No packet is sent."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("203.0.113.1", 9))
        return s.getsockname()[0]
    except OSError:
        return ""
    finally:
        s.close()


def _usable(ip: str) -> bool:
    return bool(ip) and not ip.startswith(("127.", "169.254.", "0."))


def _make(rows: list[tuple[str, int, str, str, int, str]]) -> list[Net]:
    """rows: (ip, prefix, name, desc, iftype, gateway) -> ranked list."""
    primary = _primary_ip()
    nets: list[Net] = []
    seen: set[str] = set()
    for ip, prefix, name, desc, iftype, gateway in rows:
        if not _usable(ip) or ip in seen:
            continue
        seen.add(ip)
        kind, phone = classify(name, desc, iftype, ip, prefix, gateway)
        nets.append(Net(ip, prefix, name, desc, kind, gateway, phone, _score(kind, phone, gateway, ip == primary)))
    nets.sort(key=lambda n: (-n.score, n.name, n.ip))
    return nets


# --------------------------------------------------------------------------- Windows

if IS_WIN:
    class _SOCKET_ADDRESS(ctypes.Structure):
        _fields_ = [("lpSockaddr", ctypes.c_void_p), ("iSockaddrLength", ctypes.c_int)]

    class _UNICAST(ctypes.Structure):
        pass

    _UNICAST._fields_ = [
        ("Length", ctypes.c_uint32), ("Flags", ctypes.c_uint32),
        ("Next", ctypes.POINTER(_UNICAST)),
        ("Address", _SOCKET_ADDRESS),
        ("PrefixOrigin", ctypes.c_int), ("SuffixOrigin", ctypes.c_int), ("DadState", ctypes.c_int),
        ("ValidLifetime", ctypes.c_uint32), ("PreferredLifetime", ctypes.c_uint32),
        ("LeaseLifetime", ctypes.c_uint32),
        ("OnLinkPrefixLength", ctypes.c_uint8),
    ]

    class _GATEWAY(ctypes.Structure):
        pass

    _GATEWAY._fields_ = [
        ("Length", ctypes.c_uint32), ("Reserved", ctypes.c_uint32),
        ("Next", ctypes.POINTER(_GATEWAY)),
        ("Address", _SOCKET_ADDRESS),
    ]

    class _ADAPTER(ctypes.Structure):  # IP_ADAPTER_ADDRESSES, up to the last field read here
        pass

    _ADAPTER._fields_ = [
        ("Length", ctypes.c_uint32), ("IfIndex", ctypes.c_uint32),
        ("Next", ctypes.POINTER(_ADAPTER)),
        ("AdapterName", ctypes.c_char_p),
        ("FirstUnicastAddress", ctypes.POINTER(_UNICAST)),
        ("FirstAnycastAddress", ctypes.c_void_p),
        ("FirstMulticastAddress", ctypes.c_void_p),
        ("FirstDnsServerAddress", ctypes.c_void_p),
        ("DnsSuffix", ctypes.c_wchar_p),
        ("Description", ctypes.c_wchar_p),
        ("FriendlyName", ctypes.c_wchar_p),
        ("PhysicalAddress", ctypes.c_ubyte * 8),
        ("PhysicalAddressLength", ctypes.c_uint32),
        ("Flags", ctypes.c_uint32),
        ("Mtu", ctypes.c_uint32),
        ("IfType", ctypes.c_uint32),
        ("OperStatus", ctypes.c_int),
        ("Ipv6IfIndex", ctypes.c_uint32),
        ("ZoneIndices", ctypes.c_uint32 * 16),
        ("FirstPrefix", ctypes.c_void_p),
        ("TransmitLinkSpeed", ctypes.c_uint64),
        ("ReceiveLinkSpeed", ctypes.c_uint64),
        ("FirstWinsServerAddress", ctypes.c_void_p),
        ("FirstGatewayAddress", ctypes.POINTER(_GATEWAY)),
        ("Ipv4Metric", ctypes.c_uint32),
        ("Ipv6Metric", ctypes.c_uint32),
    ]

    def _ipv4(addr: _SOCKET_ADDRESS) -> str:
        if not addr.lpSockaddr or addr.iSockaddrLength < 8:
            return ""
        raw = ctypes.string_at(addr.lpSockaddr, 8)  # sockaddr_in: family, port, 4 address bytes
        if struct.unpack("<H", raw[:2])[0] != socket.AF_INET:
            return ""
        return socket.inet_ntoa(raw[4:8])

    def _scan_windows() -> list[tuple[str, int, str, str, int, str]]:
        iphlpapi = ctypes.WinDLL("iphlpapi")
        get = iphlpapi.GetAdaptersAddresses
        get.restype = ctypes.c_uint32
        get.argtypes = [ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_void_p,
                        ctypes.POINTER(ctypes.c_uint32)]
        flags = 0x02 | 0x04 | 0x08 | 0x80  # skip anycast, multicast and DNS servers; include gateways
        size = ctypes.c_uint32(16 * 1024)
        buf = ctypes.create_string_buffer(size.value)
        for _ in range(4):
            ret = get(socket.AF_INET, flags, None, buf, ctypes.byref(size))
            if ret != 111:  # ERROR_BUFFER_OVERFLOW: size now holds what is needed
                break
            buf = ctypes.create_string_buffer(size.value)
        if ret != 0:
            raise OSError(f"GetAdaptersAddresses failed ({ret})")
        rows: list[tuple[str, int, str, str, int, str]] = []
        node = ctypes.cast(buf, ctypes.POINTER(_ADAPTER))
        while node:
            a = node.contents
            if a.OperStatus == 1:  # up
                gateway = ""
                gw = a.FirstGatewayAddress
                while gw and not gateway:
                    gateway = _ipv4(gw.contents.Address)
                    gw = gw.contents.Next
                uni = a.FirstUnicastAddress
                while uni:
                    u = uni.contents
                    ip = _ipv4(u.Address)
                    if ip:
                        rows.append((ip, int(u.OnLinkPrefixLength) or 24, a.FriendlyName or "",
                                     a.Description or "", int(a.IfType), gateway))
                    uni = u.Next
            node = a.Next
        return rows


# --------------------------------------------------------------------------- Linux (development, tests)

def _scan_linux() -> list[tuple[str, int, str, str, int, str]]:
    import fcntl

    gateways: dict[str, str] = {}
    try:
        with open("/proc/net/route", encoding="ascii") as f:
            for line in f.read().splitlines()[1:]:
                p = line.split()
                if len(p) > 3 and p[1] == "00000000" and int(p[3], 16) & 2:
                    gateways.setdefault(p[0], socket.inet_ntoa(struct.pack("<I", int(p[2], 16))))
    except (OSError, ValueError):
        pass
    rows: list[tuple[str, int, str, str, int, str]] = []
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        for _idx, name in socket.if_nameindex():
            req = struct.pack("256s", name.encode()[:15])
            try:
                ip = socket.inet_ntoa(fcntl.ioctl(s.fileno(), 0x8915, req)[20:24])    # SIOCGIFADDR
                mask = socket.inet_ntoa(fcntl.ioctl(s.fileno(), 0x891B, req)[20:24])  # SIOCGIFNETMASK
            except OSError:
                continue
            prefix = bin(struct.unpack("!I", socket.inet_aton(mask))[0]).count("1")
            if os.path.isdir(f"/sys/class/net/{name}/wireless"):
                iftype = IF_WIFI
            elif name == "lo":
                iftype = IF_LOOPBACK
            elif name.startswith(("docker", "veth", "br-", "virbr", "tun", "tap", "wg", "tailscale", "zt")):
                iftype = IF_VIRTUAL
            else:
                iftype = IF_ETHERNET
            rows.append((ip, prefix, name, "", iftype, gateways.get(name, "")))
    finally:
        s.close()
    return rows


def _scan_generic() -> list[tuple[str, int, str, str, int, str]]:
    """Any system: the addresses the host name resolves to, plus the outgoing one."""
    ips: list[str] = []
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            if info[4][0] not in ips:
                ips.append(info[4][0])
    except OSError:
        pass
    primary = _primary_ip()
    if primary and primary not in ips:
        ips.insert(0, primary)
    return [(ip, 24, "", "", 0, "") for ip in ips]


# --------------------------------------------------------------------------- public

_lock = threading.Lock()
_cache: tuple[float, list[Net]] = (0.0, [])
_fake: list[Net] | None = None  # tests


def scan() -> list[Net]:
    """Look at the adapters now. Best guess first."""
    if _fake is not None:
        return list(_fake)
    rows: list[tuple[str, int, str, str, int, str]] = []
    try:
        if IS_WIN:
            rows = _scan_windows()
        elif sys.platform.startswith("linux"):
            rows = _scan_linux()
    except Exception:  # never let an odd adapter stop the remote
        rows = []
    if not any(_usable(r[0]) for r in rows):
        rows = _scan_generic()
    return _make(rows)


def nets(max_age: float = 2.0) -> list[Net]:
    """The adapters, looked up at most every ``max_age`` seconds."""
    global _cache
    with _lock:
        stamp, found = _cache
        if time.monotonic() - stamp > max_age or not stamp:
            found = scan()
            _cache = (time.monotonic(), found)
        return list(found)


def reachable() -> list[Net]:
    """The adapters a phone could be on (virtual ones only when there is nothing else)."""
    found = nets()
    real = [n for n in found if n.kind not in ("virtual", "cellular")]
    return real or found


def ips() -> list[str]:
    return [n.ip for n in reachable()]


def best() -> Net | None:
    found = reachable()
    return found[0] if found else None


def facing(client_ip: str) -> Net | None:
    """The adapter a client at ``client_ip`` is connected through."""
    return next((n for n in nets() if n.has(client_ip)), None)


def label(net: Net, en: bool) -> str:
    """A name people recognise, for the PC window and the pairing page."""
    if net.phone == "iphone":
        return "iPhone hotspot" if en else "نقطة اتصال الآيفون"
    if net.phone == "android" and net.kind != "usb":
        return "Phone hotspot" if en else "نقطة اتصال الجوال"
    return {
        "wifi": ("Wi-Fi", "واي فاي"),
        "cable": ("Network cable", "كيبل الشبكة"),
        "pc_hotspot": ("This PC's hotspot", "نقطة اتصال هذا الكمبيوتر"),
        "usb": ("Phone over USB", "الجوال عبر USB"),
        "bluetooth": ("Bluetooth", "بلوتوث"),
        "cellular": ("Mobile broadband", "شريحة بيانات"),
        "virtual": ("Virtual adapter", "شبكة افتراضية"),
    }.get(net.kind, ("Network", "شبكة"))[0 if en else 1]


def signature() -> tuple[str, ...]:
    """Changes when the PC joins or leaves a network (used to refresh what is shown)."""
    return tuple(sorted(f"{n.ip}/{n.prefix}" for n in nets()))
