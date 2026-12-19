package com.wifiremote.v2;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.os.Build;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Finding the PC on the local network, and talking to it through the right network.
 *
 * The PC program answers a UDP broadcast on port 47800 ("WFREMOTE_DISCOVER" -> "WFREMOTE_HERE" with its id and
 * name) and serves the remote on port 47801. When the phone's Wi-Fi has no internet, Android keeps mobile data as
 * the default network, so every socket here is tied to the Wi-Fi network the PC is on.
 */
final class Net {
    static final int UDP_PORT = 47800;
    static final int HTTP_PORT = 47801;
    private static final byte[] ASK = "{\"magic\":\"WFREMOTE_DISCOVER\",\"v\":2}".getBytes(StandardCharsets.UTF_8);

    /** A PC that answered: its id and name, and the address it answered from. */
    static final class Found {
        final String id;
        final String name;
        final String ip;
        final int port;

        Found(String id, String name, String ip, int port) {
            this.id = id;
            this.name = name == null ? "" : name;
            this.ip = ip;
            this.port = port;
        }
    }

    /** An answer that was not 200: 401 means this phone is no longer paired. */
    static final class HttpError extends IOException {
        final int code;

        HttpError(int code) {
            super("HTTP " + code);
            this.code = code;
        }
    }

    private final ConnectivityManager cm;

    Net(Context c) {
        cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
    }

    /** Networks a PC can be on: Wi-Fi, Ethernet … not mobile data and not a VPN. */
    @SuppressWarnings("deprecation")
    List<Network> localNetworks() {
        List<Network> out = new ArrayList<>();
        Network[] all;
        try {
            all = cm.getAllNetworks();
        } catch (RuntimeException e) {
            return out;
        }
        for (Network n : all) {
            NetworkCapabilities c = cm.getNetworkCapabilities(n);
            if (c == null || c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                    || c.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                continue;
            }
            out.add(n);
        }
        return out;
    }

    /** The network whose own address is in the same subnet as ip; null when none is (the phone's own hotspot). */
    Network networkFor(String ip) {
        byte[] target = v4(ip);
        if (target == null) {
            return null;
        }
        for (Network n : localNetworks()) {
            LinkProperties lp = cm.getLinkProperties(n);
            if (lp == null) {
                continue;
            }
            for (LinkAddress la : lp.getLinkAddresses()) {
                InetAddress a = la.getAddress();
                if (a instanceof Inet4Address && sameSubnet(a.getAddress(), target, la.getPrefixLength())) {
                    return n;
                }
            }
        }
        return null;
    }

    /** Sends all of this app's traffic, the remote page too, through the network the PC is on. */
    @SuppressWarnings("deprecation")
    void bindFor(String ip) {
        try {
            if (Build.VERSION.SDK_INT >= 23) {
                cm.bindProcessToNetwork(networkFor(ip));
            } else {
                ConnectivityManager.setProcessDefaultNetwork(networkFor(ip));
            }
        } catch (RuntimeException ignored) {
            // the network went away meanwhile: stay on the default one
        }
    }

    // ------------------------------------------------------------------ discovery

    /** Asks every local network who runs the PC program. Takes about {@code millis}. */
    List<Found> discover(int millis) {
        final List<Found> found = Collections.synchronizedList(new ArrayList<Found>());
        List<DatagramSocket> socks = new ArrayList<>();
        List<List<InetAddress>> targets = new ArrayList<>();
        try {
            // not tied to a network: the phone's own hotspot and USB tethering, and the default network
            List<InetAddress> plain = interfaceBroadcasts();
            for (Network n : localNetworks()) {
                for (InetAddress g : gateways(n)) {
                    add(plain, g);
                }
            }
            open(socks, targets, null, plain);
            // one tied to each local network: Wi-Fi without internet while mobile data is on (Android 5.1 and newer)
            if (Build.VERSION.SDK_INT >= 22) {
                for (Network n : localNetworks()) {
                    open(socks, targets, n, networkTargets(n));
                }
            }
            if (socks.isEmpty()) {
                return new ArrayList<>();
            }
            final long end = System.currentTimeMillis() + millis;
            List<Thread> readers = new ArrayList<>();
            for (final DatagramSocket s : socks) {
                Thread t = new Thread(new Runnable() {
                    @Override
                    public void run() {
                        read(s, end, found);
                    }
                }, "discover");
                t.setDaemon(true);
                t.start();
                readers.add(t);
            }
            long start = System.currentTimeMillis();
            long[] sendAt = {0, 350, 900};  // a packet can get lost on busy Wi-Fi
            for (long at : sendAt) {
                long wait = start + at - System.currentTimeMillis();
                if (wait > 0) {
                    Thread.sleep(wait);
                }
                for (int i = 0; i < socks.size(); i++) {
                    send(socks.get(i), targets.get(i));
                }
            }
            for (Thread t : readers) {
                t.join(Math.max(1, end - System.currentTimeMillis()) + 300);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } finally {
            for (DatagramSocket s : socks) {
                s.close();
            }
        }
        // one entry per PC and address
        Map<String, Found> unique = new LinkedHashMap<>();
        synchronized (found) {
            for (Found f : found) {
                if (!unique.containsKey(f.id + "|" + f.ip)) {
                    unique.put(f.id + "|" + f.ip, f);
                }
            }
        }
        return new ArrayList<>(unique.values());
    }

    private static void open(List<DatagramSocket> socks, List<List<InetAddress>> targets, Network n,
                             List<InetAddress> to) {
        if (to.isEmpty()) {
            return;
        }
        DatagramSocket s = null;
        try {
            s = new DatagramSocket();
            s.setBroadcast(true);
            if (n != null) {
                n.bindSocket(s);
            }
            socks.add(s);
            targets.add(to);
        } catch (IOException | RuntimeException e) {
            if (s != null) {
                s.close();
            }
        }
    }

    private static void send(DatagramSocket s, List<InetAddress> to) {
        for (InetAddress a : to) {
            try {
                s.send(new DatagramPacket(ASK, ASK.length, a, UDP_PORT));
            } catch (IOException | RuntimeException ignored) {
                // that network can't send broadcasts: the others still can
            }
        }
    }

    private static void read(DatagramSocket s, long end, List<Found> out) {
        byte[] buf = new byte[2048];
        while (true) {
            long left = end - System.currentTimeMillis();
            if (left <= 0) {
                return;
            }
            try {
                s.setSoTimeout((int) Math.max(1, left));
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                s.receive(p);
                Found f = parseHere(new String(p.getData(), p.getOffset(), p.getLength(), StandardCharsets.UTF_8),
                        p.getAddress());
                if (f != null) {
                    out.add(f);
                }
            } catch (SocketTimeoutException e) {
                return;
            } catch (IOException | RuntimeException e) {
                return;  // closed
            }
        }
    }

    /** The PC's answer to the broadcast, or null when it is something else. */
    static Found parseHere(String text, InetAddress from) {
        try {
            JSONObject o = new JSONObject(text);
            if (!"WFREMOTE_HERE".equals(o.optString("magic")) || !(from instanceof Inet4Address)) {
                return null;
            }
            String id = o.optString("id", "");
            if (id.isEmpty()) {
                return null;
            }
            int port = o.optInt("http_port", HTTP_PORT);
            if (port <= 0 || port > 65535) {
                port = HTTP_PORT;
            }
            return new Found(id, o.optString("name", ""), from.getHostAddress(), port);
        } catch (Exception e) {
            return null;
        }
    }

    private static List<InetAddress> interfaceBroadcasts() {
        List<InetAddress> out = new ArrayList<>();
        add(out, v4addr("255.255.255.255"));
        try {
            Enumeration<NetworkInterface> e = NetworkInterface.getNetworkInterfaces();
            while (e != null && e.hasMoreElements()) {
                NetworkInterface ni = e.nextElement();
                if (!ni.isUp() || ni.isLoopback()) {
                    continue;
                }
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress b = ia.getBroadcast();
                    if (b instanceof Inet4Address) {
                        add(out, b);
                    }
                }
            }
        } catch (SocketException | RuntimeException ignored) {
            // the limited broadcast above still goes out
        }
        return out;
    }

    /** The network's broadcast addresses, and its gateways (on a PC's Windows hotspot the gateway is the PC). */
    private List<InetAddress> networkTargets(Network n) {
        List<InetAddress> out = new ArrayList<>();
        LinkProperties lp = cm.getLinkProperties(n);
        if (lp == null) {
            return out;
        }
        for (InetAddress g : gateways(n)) {
            add(out, g);
        }
        boolean v4 = false;
        for (LinkAddress la : lp.getLinkAddresses()) {
            InetAddress a = la.getAddress();
            if (a instanceof Inet4Address) {
                v4 = true;
                add(out, broadcast(a.getAddress(), la.getPrefixLength()));
            }
        }
        if (v4) {
            add(out, v4addr("255.255.255.255"));
        }
        return out;
    }

    private List<InetAddress> gateways(Network n) {
        List<InetAddress> out = new ArrayList<>();
        LinkProperties lp = cm.getLinkProperties(n);
        if (lp == null) {
            return out;
        }
        for (RouteInfo r : lp.getRoutes()) {
            InetAddress g = r.getGateway();
            if (g instanceof Inet4Address && !g.isAnyLocalAddress()) {
                add(out, g);
            }
        }
        return out;
    }

    private static void add(List<InetAddress> list, InetAddress a) {
        if (a != null && !list.contains(a)) {
            list.add(a);
        }
    }

    // ------------------------------------------------------------------ HTTP

    /** GET /status: the PC's id and name, or null when nothing (or something else) answers there. */
    Found probe(String ip, int port, int timeoutMs) {
        try {
            JSONObject o = new JSONObject(get(networkFor(ip), "http://" + ip + ":" + port + "/status", null, null,
                    timeoutMs));
            String id = o.optString("id", "");
            if (!o.optBoolean("ok") || id.isEmpty()) {
                return null;
            }
            return new Found(id, o.optString("name", ""), ip, port);
        } catch (Exception e) {
            return null;
        }
    }

    /** A JSON request to the PC. {@code n} null: the process's network. */
    static String get(Network n, String url, String token, String lang, int timeoutMs) throws IOException {
        URL u = new URL(url);
        HttpURLConnection c = (HttpURLConnection) (n != null ? n.openConnection(u) : u.openConnection());
        try {
            c.setConnectTimeout(Math.min(timeoutMs, 6000));
            c.setReadTimeout(timeoutMs);
            c.setUseCaches(false);
            c.setRequestProperty("Accept", "application/json");
            if (token != null && !token.isEmpty()) {
                c.setRequestProperty("X-Auth-Token", token);
            }
            if (lang != null && !lang.isEmpty()) {
                c.setRequestProperty("X-Lang", lang);
            }
            int code = c.getResponseCode();
            if (code != 200) {
                throw new HttpError(code);
            }
            try (InputStream in = c.getInputStream()) {
                return new String(readAll(in, 1 << 20), StandardCharsets.UTF_8);
            }
        } finally {
            c.disconnect();
        }
    }

    static byte[] readAll(InputStream in, int max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            if (out.size() > max) {
                throw new IOException("answer too large");
            }
        }
        return out.toByteArray();
    }

    // ------------------------------------------------------------------ addresses

    /** host and port out of what the user typed, or null. */
    static String[] hostPort(String text) {
        if (text == null) {
            return null;
        }
        String s = text.trim().replaceAll("\\s+", "");
        s = s.replaceFirst("(?i)^https?://", "");
        int slash = s.indexOf('/');
        if (slash >= 0) {
            s = s.substring(0, slash);
        }
        // Arabic and Persian digits to ASCII; the Arabic decimal point too
        StringBuilder b = new StringBuilder();
        for (char c : s.toCharArray()) {
            if (c >= '\u0660' && c <= '\u0669') {
                b.append((char) ('0' + c - '\u0660'));
            } else if (c >= '\u06F0' && c <= '\u06F9') {
                b.append((char) ('0' + c - '\u06F0'));
            } else if (c == '\u066B' || c == '\u066C' || c == ',') {
                b.append('.');
            } else {
                b.append(c);
            }
        }
        s = b.toString();
        String port = String.valueOf(HTTP_PORT);
        int colon = s.lastIndexOf(':');
        if (colon > 0 && s.indexOf(':') == colon) {
            port = s.substring(colon + 1);
            s = s.substring(0, colon);
            if (!port.matches("\\d{1,5}") || Integer.parseInt(port) < 1 || Integer.parseInt(port) > 65535) {
                return null;
            }
        }
        if (s.isEmpty() || !s.matches("[A-Za-z0-9.\\-]+")) {
            return null;
        }
        return new String[]{s, port};
    }

    /** A dotted IPv4 address as 4 bytes, or null (no DNS lookups here). */
    static byte[] v4(String ip) {
        if (ip == null) {
            return null;
        }
        String[] p = ip.trim().split("\\.", -1);
        if (p.length != 4) {
            return null;
        }
        byte[] b = new byte[4];
        for (int i = 0; i < 4; i++) {
            if (p[i].isEmpty() || p[i].length() > 3) {
                return null;
            }
            int v;
            try {
                v = Integer.parseInt(p[i]);
            } catch (NumberFormatException e) {
                return null;
            }
            if (v < 0 || v > 255) {
                return null;
            }
            b[i] = (byte) v;
        }
        return b;
    }

    static InetAddress v4addr(String ip) {
        byte[] b = v4(ip);
        try {
            return b == null ? null : InetAddress.getByAddress(b);
        } catch (IOException e) {
            return null;
        }
    }

    private static int toInt(byte[] a) {
        return ((a[0] & 0xff) << 24) | ((a[1] & 0xff) << 16) | ((a[2] & 0xff) << 8) | (a[3] & 0xff);
    }

    static boolean sameSubnet(byte[] a, byte[] b, int prefix) {
        if (a == null || b == null || a.length != 4 || b.length != 4 || prefix <= 0 || prefix > 32) {
            return false;
        }
        int mask = prefix == 32 ? -1 : ~(-1 >>> prefix);
        return (toInt(a) & mask) == (toInt(b) & mask);
    }

    static InetAddress broadcast(byte[] a, int prefix) {
        if (a == null || a.length != 4 || prefix <= 0 || prefix >= 31) {
            return null;
        }
        int b = toInt(a) | (-1 >>> prefix);
        try {
            return InetAddress.getByAddress(new byte[]{(byte) (b >>> 24), (byte) (b >>> 16), (byte) (b >>> 8), (byte) b});
        } catch (IOException e) {
            return null;
        }
    }
}
