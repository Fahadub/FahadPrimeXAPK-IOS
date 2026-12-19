package com.wifiremote.v2;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/**
 * What the app keeps between visits: the PCs it has used, and for each one the remote page's own saved state
 * (its "wr." localStorage entries: the session token, the device name, the terminal history …).
 *
 * The page's storage belongs to one address (http://192.168.1.5:47801), so the app carries it over when the PC
 * turns up at another address: on the phone's hotspot, after the router gives it a new one, and so on.
 */
final class Store {
    static final int MAX_PCS = 8;
    private static final int MAX_IPS = 4;

    static final class Pc {
        String id = "";
        String name = "";
        final List<String> ips = new ArrayList<>();
        JSONObject snap = new JSONObject();
        long last;

        /** The remote page's session token for this PC, or null when it is not paired. */
        String token() {
            return unquote(snap.optString("wr.token", null));
        }
    }

    private final SharedPreferences p;
    private final SharedPreferences legacy;  // what v2.1 kept: the last PC's address and name

    Store(Context c) {
        p = c.getSharedPreferences("wifiremote", Context.MODE_PRIVATE);
        legacy = c.getSharedPreferences("remote", Context.MODE_PRIVATE);
    }

    /** The last PC of v2.1, the version this one updates ("http://192.168.1.5:47801/"), or "". */
    String legacyUrl() {
        return legacy.getString("last_url", "");
    }

    void dropLegacy() {
        legacy.edit().clear().apply();
    }

    synchronized List<Pc> pcs() {
        List<Pc> out = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(p.getString("pcs", "[]"));
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o == null || o.optString("id", "").isEmpty()) {
                    continue;
                }
                Pc pc = new Pc();
                pc.id = o.optString("id");
                pc.name = o.optString("name", "");
                JSONArray ips = o.optJSONArray("ips");
                for (int j = 0; ips != null && j < ips.length(); j++) {
                    pc.ips.add(ips.optString(j));
                }
                JSONObject snap = o.optJSONObject("snap");
                if (snap != null) {
                    pc.snap = snap;
                }
                pc.last = o.optLong("last");
                out.add(pc);
            }
        } catch (JSONException ignored) {
            // nothing saved yet, or unreadable: start over
        }
        return out;
    }

    synchronized Pc get(String id) {
        for (Pc pc : pcs()) {
            if (pc.id.equals(id)) {
                return pc;
            }
        }
        return null;
    }

    /** The PC answered at ip: it goes to the top of the list with that address first. */
    synchronized void remember(String id, String name, String ip) {
        List<Pc> all = pcs();
        Pc pc = null;
        for (Pc x : all) {
            if (x.id.equals(id)) {
                pc = x;
            }
        }
        if (pc == null) {
            pc = new Pc();
            pc.id = id;
        } else {
            all.remove(pc);
        }
        if (name != null && !name.isEmpty()) {
            pc.name = name;
        }
        if (ip != null && !ip.isEmpty()) {
            pc.ips.remove(ip);
            pc.ips.add(0, ip);
            while (pc.ips.size() > MAX_IPS) {
                pc.ips.remove(pc.ips.size() - 1);
            }
        }
        pc.last = System.currentTimeMillis();
        all.add(0, pc);
        while (all.size() > MAX_PCS) {
            all.remove(all.size() - 1);
        }
        save(all);
    }

    synchronized void saveSnap(String id, JSONObject snap) {
        List<Pc> all = pcs();
        for (Pc pc : all) {
            if (pc.id.equals(id)) {
                pc.snap = snap;
                save(all);
                return;
            }
        }
    }

    synchronized void forget(String id) {
        List<Pc> all = pcs();
        for (Iterator<Pc> it = all.iterator(); it.hasNext(); ) {
            if (it.next().id.equals(id)) {
                it.remove();
            }
        }
        save(all);
        if (id.equals(lastId())) {
            p.edit().remove("last").apply();
        }
    }

    private void save(List<Pc> all) {
        JSONArray a = new JSONArray();
        try {
            for (Pc pc : all) {
                JSONObject o = new JSONObject();
                o.put("id", pc.id);
                o.put("name", pc.name);
                o.put("ips", new JSONArray(pc.ips));
                o.put("snap", pc.snap);
                o.put("last", pc.last);
                a.put(o);
            }
        } catch (JSONException ignored) {
            return;
        }
        p.edit().putString("pcs", a.toString()).apply();
    }

    /** One key for this phone on every PC address, so pairing again replaces this phone instead of adding one. */
    synchronized String deviceKey() {
        String k = p.getString("device_key", null);
        if (k == null || k.length() != 32) {
            byte[] b = new byte[16];
            new SecureRandom().nextBytes(b);
            StringBuilder sb = new StringBuilder();
            for (byte x : b) {
                sb.append(String.format("%02x", x & 0xff));
            }
            k = sb.toString();
            p.edit().putString("device_key", k).apply();
        }
        return k;
    }

    String lastId() {
        return p.getString("last", null);
    }

    void setLastId(String id) {
        p.edit().putString("last", id).apply();
    }

    /** "ar" or "en": the remote page's choice, or the phone's language until it has made one. */
    String lang() {
        String l = p.getString("lang", null);
        if (l != null) {
            return l;
        }
        String sys = java.util.Locale.getDefault().getLanguage();
        return "ar".equals(sys) ? "ar" : "en";
    }

    boolean hasLang() {
        return p.contains("lang");
    }

    void setLang(String l) {
        if ("ar".equals(l) || "en".equals(l)) {
            p.edit().putString("lang", l).apply();
        }
    }

    /** "dark" (the remote's default), "light" or "auto". */
    String theme() {
        return p.getString("theme", "dark");
    }

    boolean hasTheme() {
        return p.contains("theme");
    }

    void setTheme(String t) {
        if ("dark".equals(t) || "light".equals(t) || "auto".equals(t)) {
            p.edit().putString("theme", t).apply();
        }
    }

    boolean flag(String name) {
        return p.getBoolean(name, false);
    }

    void setFlag(String name) {
        p.edit().putBoolean(name, true).apply();
    }

    /** The page saves every value as JSON ("\"ar\""): the plain string inside, or null. */
    static String unquote(String json) {
        if (json == null) {
            return null;
        }
        try {
            Object v = new JSONTokener(json).nextValue();
            return v instanceof String ? (String) v : null;
        } catch (JSONException e) {
            return null;
        }
    }
}
