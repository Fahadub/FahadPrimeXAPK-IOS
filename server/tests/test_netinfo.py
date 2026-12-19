"""Telling Wi-Fi, hotspots, USB tethering and virtual adapters apart."""

import unittest

from tests import __name__ as _setup  # noqa: F401

import netinfo as n


class ClassifyTest(unittest.TestCase):
    def test_iphone_hotspot(self):
        kind, phone = n.classify("Wi-Fi", "Intel(R) Wi-Fi 6 AX201", n.IF_WIFI, "172.20.10.3", 28, "172.20.10.1")
        self.assertEqual((kind, phone), ("wifi", "iphone"))

    def test_android_hotspot_and_usb(self):
        self.assertEqual(n.classify("Wi-Fi", "Realtek", n.IF_WIFI, "192.168.43.20", 24, "192.168.43.1"), ("wifi", "android"))
        self.assertEqual(n.classify("Ethernet 3", "Remote NDIS based Internet Sharing Device", n.IF_ETHERNET,
                                    "192.168.42.129", 24, "192.168.42.1"), ("usb", "android"))
        self.assertEqual(n.classify("Ethernet 4", "Apple Mobile Device Ethernet", n.IF_ETHERNET,
                                    "172.20.10.4", 28, "172.20.10.1"), ("usb", "iphone"))

    def test_this_pc_is_the_hotspot(self):
        self.assertEqual(n.classify("Local Area Connection* 10", "Microsoft Wi-Fi Direct Virtual Adapter #2",
                                    n.IF_WIFI, "192.168.137.1", 24, "")[0], "pc_hotspot")

    def test_virtual_adapters_rank_last(self):
        self.assertEqual(n.classify("vEthernet (WSL)", "Hyper-V Virtual Ethernet Adapter", n.IF_ETHERNET,
                                    "172.29.16.1", 20, "")[0], "virtual")
        self.assertEqual(n.classify("Tailscale", "Tailscale Tunnel", n.IF_TUNNEL, "100.101.1.2", 32, "")[0], "virtual")
        nets = n._make([("172.29.16.1", 20, "vEthernet (WSL)", "Hyper-V Virtual Ethernet Adapter", n.IF_ETHERNET, ""),
                        ("192.168.1.23", 24, "Wi-Fi", "Intel Wi-Fi", n.IF_WIFI, "192.168.1.1"),
                        ("172.20.10.2", 28, "Wi-Fi 2", "USB Wi-Fi", n.IF_WIFI, "172.20.10.1")])
        self.assertEqual([x.ip for x in nets], ["172.20.10.2", "192.168.1.23", "172.29.16.1"])

    def test_loopback_and_link_local_are_skipped(self):
        nets = n._make([("127.0.0.1", 8, "lo", "", n.IF_LOOPBACK, ""), ("169.254.3.4", 16, "Ethernet", "", n.IF_ETHERNET, ""),
                        ("10.0.0.5", 24, "Ethernet", "Intel", n.IF_ETHERNET, "10.0.0.1")])
        self.assertEqual([x.ip for x in nets], ["10.0.0.5"])

    def test_network_membership(self):
        net = n.Net("192.168.1.23", 24, "Wi-Fi", "", "wifi", "192.168.1.1")
        self.assertTrue(net.has("192.168.1.200"))
        self.assertFalse(net.has("192.168.2.1"))
        self.assertFalse(net.has("not an ip"))
        self.assertEqual(net.broadcast, "192.168.1.255")

    def test_labels(self):
        hot = n.Net("172.20.10.2", 28, "Wi-Fi", "", "wifi", "172.20.10.1", "iphone")
        self.assertEqual(n.label(hot, True), "iPhone hotspot")
        self.assertEqual(n.label(n.Net("192.168.137.1", 24, "x", "", "pc_hotspot"), False), "نقطة اتصال هذا الكمبيوتر")

    def test_scan_never_fails(self):
        self.assertIsInstance(n.scan(), list)


if __name__ == "__main__":
    unittest.main()
