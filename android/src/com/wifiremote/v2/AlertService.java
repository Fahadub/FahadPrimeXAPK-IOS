package com.wifiremote.v2;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Alerts while the app is closed. The remote page shows them itself while it is on screen; when the PC is busy
 * for the phone (watching the screen, an assistant task, AI play), this keeps listening on GET /events and turns
 * each one into a notification. It stops by itself once the PC has nothing left to report.
 */
public final class AlertService extends Service {
    static final String ACTION_STOP = "com.wifiremote.v2.STOP";
    private static final int ONGOING_ID = 1;
    private static final String CH_STATUS = "status";
    private static final String CH_ALERTS = "alerts";
    private static final long BUSY_EVERY = 20_000;
    private static final long GIVE_UP = 15 * 60_000;  // the PC unreachable this long: stop

    static volatile String base;
    static volatile String token;
    static volatile String lang = "ar";
    static volatile String pcName = "";
    static volatile boolean running;

    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile boolean stopping;
    private Thread worker;

    /** Starts listening, or points the running service at the PC's new address. Call it while the app is visible. */
    static void start(Context c, String base, String token, String lang, String pcName) {
        retarget(base, token, lang, pcName);
        if (running) {
            return;
        }
        try {
            Intent i = new Intent(c, AlertService.class);
            if (Build.VERSION.SDK_INT >= 26) {
                c.startForegroundService(i);
            } else {
                c.startService(i);
            }
        } catch (RuntimeException ignored) {
            // not allowed right now (the app is no longer visible): the page still shows alerts when it opens
        }
    }

    static void retarget(String b, String t, String l, String name) {
        if (b != null) {
            base = b;
        }
        if (t != null) {
            token = t;
        }
        if (l != null) {
            lang = l;
        }
        if (name != null) {
            pcName = name;
        }
    }

    /** Is the PC doing something for this phone? null: it can't be reached. */
    static Boolean busy(String b, String t, String l) {
        if (b == null || t == null) {
            return Boolean.FALSE;
        }
        try {
            if (new JSONObject(Net.get(null, b + "/watch/status", t, l, 8000)).optBoolean("running")) {
                return Boolean.TRUE;
            }
            if (new JSONObject(Net.get(null, b + "/control/status", t, l, 8000)).optBoolean("running")) {
                return Boolean.TRUE;
            }
            if (new JSONObject(Net.get(null, b + "/game/status", t, l, 8000)).optBoolean("running")) {
                return Boolean.TRUE;
            }
            return new JSONObject(Net.get(null, b + "/agent/status", t, l, 8000)).optBoolean("busy");
        } catch (Net.HttpError e) {
            return e.code == 401 ? Boolean.FALSE : null;
        } catch (Exception e) {
            return null;
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            finish();
            return START_NOT_STICKY;
        }
        channels();
        Notification n = ongoing();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(ONGOING_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        } else {
            startForeground(ONGOING_ID, n);
        }
        running = true;
        if (worker == null) {
            worker = new Thread(new Runnable() {
                @Override
                public void run() {
                    loop();
                }
            }, "alerts");
            worker.start();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        stopping = true;
        running = false;
        if (worker != null) {
            worker.interrupt();
        }
        super.onDestroy();
    }

    private void loop() {
        String boot = "";
        long since = 0;
        long lastBusy = 0;
        long unreachableSince = 0;
        while (!stopping) {
            String b = base;
            String t = token;
            String l = lang;
            long now = System.currentTimeMillis();
            if (now - lastBusy >= BUSY_EVERY) {
                lastBusy = now;
                Boolean busy = busy(b, t, l);
                if (Boolean.FALSE.equals(busy)) {
                    if (!boot.isEmpty()) {
                        try {
                            poll(b, t, l, boot, since, 0);  // what arrived just before it finished
                        } catch (Exception ignored) {
                            // nothing more to show
                        }
                    }
                    finish();
                    return;
                }
                if (busy == null) {
                    if (unreachableSince == 0) {
                        unreachableSince = now;
                    } else if (now - unreachableSince > GIVE_UP) {
                        finish();
                        return;
                    }
                } else {
                    unreachableSince = 0;
                }
            }
            try {
                JSONObject r = poll(b, t, l, boot, since, 25);
                String rb = r.optString("boot", "");
                if (!rb.equals(boot)) {  // first answer, or the PC program restarted: start from now
                    boot = rb;
                    since = r.optLong("last", 0);
                    continue;
                }
                since = Math.max(since, r.optLong("last", since));
            } catch (Net.HttpError e) {
                if (e.code == 401) {
                    finish();
                    return;
                }
                pause(3000);
            } catch (Exception e) {
                pause(3000);
            }
        }
    }

    /** One GET /events; shows what it brings unless the remote is on screen (the page shows those itself). */
    private JSONObject poll(String b, String t, String l, String boot, long since, int wait) throws Exception {
        JSONObject r = new JSONObject(Net.get(null, b + "/events?since=" + since + "&wait=" + wait + "&boot="
                + Uri.encode(boot), t, l, (wait + 10) * 1000));
        if (!boot.isEmpty() && boot.equals(r.optString("boot", ""))) {
            JSONArray events = r.optJSONArray("events");
            for (int i = 0; events != null && i < events.length(); i++) {
                JSONObject ev = events.optJSONObject(i);
                if (ev != null && !MainActivity.visible) {
                    show(ev);
                }
            }
        }
        return r;
    }

    private void pause(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            stopping = true;
        }
    }

    private void finish() {
        running = false;
        stopping = true;
        main.post(new Runnable() {
            @Override
            @SuppressWarnings("deprecation")
            public void run() {
                if (Build.VERSION.SDK_INT >= 24) {
                    stopForeground(STOP_FOREGROUND_REMOVE);
                } else {
                    stopForeground(true);
                }
                stopSelf();
            }
        });
    }

    private boolean ar() {
        return "ar".equals(lang);
    }

    private NotificationManager manager() {
        return (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
    }

    /** Android 8 and newer sort notifications into channels; older ones take the importance per notification. */
    private void channels() {
        if (Build.VERSION.SDK_INT < 26) {
            return;
        }
        NotificationManager nm = manager();
        NotificationChannel status = new NotificationChannel(CH_STATUS,
                ar() ? "ينتظر الكمبيوتر" : "Waiting for the PC", NotificationManager.IMPORTANCE_LOW);
        status.setShowBadge(false);
        NotificationChannel alerts = new NotificationChannel(CH_ALERTS,
                ar() ? "تنبيهات الكمبيوتر" : "PC alerts", NotificationManager.IMPORTANCE_HIGH);
        alerts.enableVibration(true);
        nm.createNotificationChannel(status);
        nm.createNotificationChannel(alerts);
    }

    @SuppressWarnings("deprecation")
    private Notification.Builder builder(String channel, boolean loud) {
        if (Build.VERSION.SDK_INT >= 26) {
            return new Notification.Builder(this, channel);
        }
        Notification.Builder b = new Notification.Builder(this)
                .setPriority(loud ? Notification.PRIORITY_HIGH : Notification.PRIORITY_LOW);
        if (loud) {
            b.setDefaults(Notification.DEFAULT_ALL);
        }
        return b;
    }

    private static int immutable() {
        return Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0;
    }

    private PendingIntent openApp() {
        Intent i = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 0, i, immutable() | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @SuppressWarnings("deprecation")
    private Notification ongoing() {
        String pc = pcName == null || pcName.isEmpty() ? (ar() ? "الكمبيوتر" : "the PC") : pcName;
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, AlertService.class)
                .setAction(ACTION_STOP), immutable() | PendingIntent.FLAG_UPDATE_CURRENT);
        return builder(CH_STATUS, false)
                .setSmallIcon(R.drawable.ic_notify)
                .setColor(0xFF2563EB)
                .setContentTitle(ar() ? "ينتظر " + pc : "Waiting for " + pc)
                .setContentText(ar() ? "ينبهك أول ما يخلص، حتى لو التطبيق مقفل"
                        : "You'll get an alert when it's done, even with the app closed")
                .setOngoing(true)
                .setShowWhen(false)
                .setContentIntent(openApp())
                .addAction(0, ar() ? "إيقاف" : "Stop", stop)
                .build();
    }

    private void show(JSONObject ev) {
        String title = ev.optString("title", "");
        String body = ev.optString("body", "");
        if (title.isEmpty()) {
            title = body;
            body = "";
        }
        if (title.isEmpty()) {
            return;
        }
        Notification.Builder nb = builder(CH_ALERTS, true)
                .setSmallIcon(R.drawable.ic_notify)
                .setColor(0xFF2563EB)
                .setContentTitle(title)
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_STATUS)
                .setContentIntent(openApp());
        if (!body.isEmpty()) {
            nb.setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body));
        }
        try {
            manager().notify(100 + (int) (ev.optLong("id") % 1000), nb.build());
        } catch (RuntimeException ignored) {
            // notifications are turned off for the app
        }
    }
}
