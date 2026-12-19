package com.wifiremote.v2;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Iterator;

/**
 * The first page at the PC's address, answered by the app itself (never by the PC).
 *
 * The remote page keeps its session in localStorage, which belongs to one address. This page writes the PC's
 * saved entries into the storage of the address the PC is on now (the session token, so no new code is needed,
 * and this phone's key, so pairing again replaces this phone instead of adding one), then goes on to the remote.
 */
final class StartPage {
    private StartPage() {
    }

    /**
     * @param snap      the page's saved "wr." entries for this PC (values as the page stored them), or null
     * @param deviceKey this phone's key, used when the PC has none saved yet
     * @param lang      "ar"/"en" to carry over, or null
     * @param theme     "dark"/"light"/"auto" to carry over, or null
     * @param path      where to go next: "/" or the QR link's "/p/&lt;secret&gt;"
     */
    static String html(JSONObject snap, String deviceKey, String lang, String theme, String path) {
        JSONObject s = new JSONObject();
        try {
            if (snap != null) {
                for (Iterator<String> it = snap.keys(); it.hasNext(); ) {
                    String k = it.next();
                    Object v = snap.opt(k);
                    if (k.startsWith("wr.") && v instanceof String) {
                        s.put(k, v);
                    }
                }
            }
            if (lang != null) {
                s.put("wr.lang", JSONObject.quote(lang));
            }
            if (theme != null) {
                s.put("wr.theme", JSONObject.quote(theme));
            }
        } catch (JSONException ignored) {
            // start without it: the page pairs again
        }
        // this phone's key, unless the page already has one there (v2.1 made its own: keep it, so the PC still
        // knows this phone) or the saved entries bring one
        String key = s.has("wr.key") || deviceKey == null ? "null" : JSONObject.quote(JSONObject.quote(deviceKey));
        String bg = "light".equals(theme) ? "#f2f2f7" : "#000000";
        String go = path == null || !path.startsWith("/") ? "/" : path;
        return "<!doctype html><html><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                + "<meta name=\"theme-color\" content=\"" + bg + "\"><title>Remote</title>"
                + "<style>html,body{margin:0;height:100%;background:" + bg + "}</style></head><body><script>"
                + "(function(){var s=" + safe(s.toString()) + ";try{for(var k in s){"
                + "if(Object.prototype.hasOwnProperty.call(s,k))localStorage.setItem(k,s[k]);}"
                + "var d=" + safe(key) + ";if(d&&!localStorage.getItem('wr.key'))localStorage.setItem('wr.key',d);}catch(e){}"
                + "location.replace(" + safe(JSONObject.quote(go)) + ");})();</script></body></html>";
    }

    /** JSON that can't end the script element early. */
    static String safe(String json) {
        return json.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
                .replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }
}
