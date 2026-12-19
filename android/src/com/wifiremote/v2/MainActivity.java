package com.wifiremote.v2;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.drawable.ColorDrawable;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.DisplayCutout;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Wi-Fi Remote v2.2: the v2 and v3 apps in one (same package and signing key as v2, so it updates v2).
 *
 * Two pages in one window:
 * <ul>
 * <li>the connect page (assets/connect): the PCs on this network, the QR scanner and the address field, drawn
 * with the remote's own styles (server/web/base.css and app.css, copied in when the app is built);</li>
 * <li>the remote: the web app the PC itself serves, exactly what iPhone users get.</li>
 * </ul>
 * The remote page keeps its session in localStorage, which belongs to one address. Before it opens, the app
 * puts the PC's saved state into the page's storage at the address it is on now, so the phone stays paired when
 * the PC's address changes.
 */
public final class MainActivity extends Activity {
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String CONNECT_URL = "https://" + APP_HOST + "/connect/index.html";
    /** Answered by the app itself, never by the PC: it fills localStorage, then goes on to the remote. */
    private static final String START_PATH = "/__wifiremote_app__/start";
    static final String VERSION = "2.3";  // the same as android:versionName
    private static final String UA_TAG = " WifiRemoteApp/" + VERSION;
    private static final int REQ_FILE = 1;
    private static final int REQ_CAMERA = 2;
    private static final int REQ_STORAGE = 3;
    private static final int REQ_NOTIFY = 4;
    private static final int REQ_WEBCAM = 5;
    private CameraStreamer streamer;
    private Uri pendingCamera;
    private static final String SNAP_JS = "(function(){try{var o={};for(var i=0;i<localStorage.length;i++){"
            + "var k=localStorage.key(i);if(k&&k.indexOf('wr.')===0)o[k]=localStorage.getItem(k);}"
            + "var m=document.querySelector('meta[name=\"theme-color\"]');"
            + "return JSON.stringify({o:o,c:m?m.getAttribute('content'):'',u:location.href});}catch(e){return '';}})()";

    /** The app is on screen (the page shows alerts itself then). */
    static volatile boolean visible;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newCachedThreadPool();
    private Store store;
    private Net net;
    private FrameLayout root;
    private WebView connectView;
    private WebView remoteView;
    private boolean remoteShown;
    private boolean connectReady;

    // the PC the remote page is open on (read by WebView threads)
    private volatile String curId;
    private volatile String curName = "";
    private volatile String curIp;
    private volatile String curBase;  // http://192.168.1.5:47801
    private volatile String startHtml = "";
    private boolean sessionAlive;  // the remote page loaded and is still there behind the connect page
    private boolean clearHistoryNext;
    private String lastSnap = "";
    private volatile String token;

    // connect page
    private final Map<String, Net.Found> online = new LinkedHashMap<>();
    private boolean searching;
    private int searchGen;
    private String connecting;
    private String error;
    private boolean autoOpen = true;  // open the last PC by itself when it turns up (until the user picks)
    private boolean scanNext;

    private ValueCallback<Uri[]> fileCallback;
    private PermissionRequest cameraRequest;
    private String[] pendingDownload;
    private ConnectivityManager.NetworkCallback netWatch;
    private long lastBusyCheck;
    private int barColor = Color.BLACK;
    private boolean destroyed;
    private boolean fullScreen;  // the remote's live screen fills the phone: no bars, sideways for a wide screen

    // ------------------------------------------------------------------ lifecycle

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        store = new Store(this);
        net = new Net(this);
        edgeToEdge();
        root = new FrameLayout(this);
        root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets in) {
                return fitInsets(v, in);
            }
        });
        remoteView = makeRemoteView();
        connectView = makeConnectView();
        root.addView(remoteView, full());
        root.addView(connectView, full());
        remoteView.setVisibility(View.INVISIBLE);
        setContentView(root);
        paintBars(pageColor());
        connectView.loadUrl(CONNECT_URL);
        watchNetworks();
        search(true);
    }

    @Override
    protected void onStart() {
        super.onStart();
        visible = true;
        if (remoteShown) {
            remoteView.onResume();
            ui.removeCallbacks(tick);
            ui.post(tick);
            recheckSoon(800);
        } else {
            connectView.onResume();
            search(false);
        }
    }

    @Override
    protected void onStop() {
        visible = false;
        if (streamer != null) {
            streamer.stop();
        }
        ui.removeCallbacks(tick);
        if (remoteShown) {
            snapshot();
        }
        remoteView.onPause();
        connectView.onPause();
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        visible = false;
        destroyed = true;
        if (streamer != null) {
            streamer.stop();
        }
        ui.removeCallbacksAndMessages(null);
        if (netWatch != null) {
            try {
                ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).unregisterNetworkCallback(netWatch);
            } catch (RuntimeException ignored) {
                // already gone
            }
        }
        io.shutdownNow();
        root.removeAllViews();
        remoteView.destroy();
        connectView.destroy();
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (remoteShown) {
            if (canGoBackInPage()) {
                remoteView.goBack();
            } else {
                autoOpen = false;
                showConnect(false);
            }
            return;
        }
        // the connect page closes its scanner or a sheet first; otherwise the app goes to the background
        connectView.evaluateJavascript("window.app?app.back():false", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String handled) {
                if (!"true".equals(handled)) {
                    moveTaskToBack(true);
                }
            }
        });
    }

    /** Back inside the remote page (from a tool to the home page), never back to another address. */
    private boolean canGoBackInPage() {
        android.webkit.WebBackForwardList list = remoteView.copyBackForwardList();
        int i = list.getCurrentIndex();
        if (i <= 0 || curBase == null) {
            return false;
        }
        String prev = list.getItemAtIndex(i - 1).getUrl();
        return prev != null && prev.startsWith(curBase + "/") && !prev.contains(START_PATH);
    }

    // ------------------------------------------------------------------ window

    private static FrameLayout.LayoutParams full() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    /** The pages draw edge to edge; the window's padding keeps them clear of the bars, the notch and the keyboard. */
    @SuppressWarnings("deprecation")
    private void edgeToEdge() {
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) {
            w.setStatusBarContrastEnforced(false);
            w.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            w.setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(false);
        } else {
            w.getDecorView().setSystemUiVisibility(legacyFlags(false));
        }
    }

    @SuppressWarnings("deprecation")
    private int legacyFlags(boolean light) {
        int f = View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
        if (fullScreen) {  // the bars hide; a swipe from the edge shows them for a moment
            return f | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
        }
        f |= View.SYSTEM_UI_FLAG_LAYOUT_STABLE;
        if (light) {
            f |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        return f;
    }

    /** The remote's live screen asked to fill the phone (its square button), or to stop. The phone turns on its
     *  side for a wide PC screen, and the display stays on while you watch. */
    private void setFullScreen(boolean on, boolean wide) {
        if (on == fullScreen) {
            return;
        }
        fullScreen = on;
        setRequestedOrientation(on && wide ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        Window w = getWindow();
        if (on) {
            w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
            w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = w.getInsetsController();
            if (c != null) {
                if (on) {
                    c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                    c.hide(WindowInsets.Type.systemBars());
                } else {
                    c.show(WindowInsets.Type.systemBars());
                }
            }
        } else {
            boolean light = (0.299 * Color.red(barColor) + 0.587 * Color.green(barColor)
                    + 0.114 * Color.blue(barColor)) > 160;
            w.getDecorView().setSystemUiVisibility(legacyFlags(light));
        }
        root.requestApplyInsets();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && fullScreen && Build.VERSION.SDK_INT < 30) {  // a dialog or the keyboard brought the bars back
            getWindow().getDecorView().setSystemUiVisibility(legacyFlags(false));
        }
    }

    @SuppressWarnings("deprecation")
    private WindowInsets fitInsets(View v, WindowInsets in) {
        int l;
        int t;
        int r;
        int b;
        if (Build.VERSION.SDK_INT >= 30) {
            Insets bars = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            Insets ime = in.getInsets(WindowInsets.Type.ime());
            l = bars.left;
            t = bars.top;
            r = bars.right;
            b = Math.max(bars.bottom, ime.bottom);
        } else {
            l = in.getSystemWindowInsetLeft();
            t = in.getSystemWindowInsetTop();
            r = in.getSystemWindowInsetRight();
            b = in.getSystemWindowInsetBottom();
            if (Build.VERSION.SDK_INT >= 28) {
                DisplayCutout dc = in.getDisplayCutout();
                if (dc != null) {
                    l = Math.max(l, dc.getSafeInsetLeft());
                    t = Math.max(t, dc.getSafeInsetTop());
                    r = Math.max(r, dc.getSafeInsetRight());
                }
            }
        }
        v.setPadding(l, t, r, b);
        return Build.VERSION.SDK_INT >= 30 ? WindowInsets.CONSUMED : in.consumeSystemWindowInsets();
    }

    /** The colour behind the status and navigation bars follows the page (black, or pale grey in light mode). */
    @SuppressWarnings("deprecation")
    private void paintBars(int color) {
        barColor = color;
        root.setBackgroundColor(color);
        getWindow().setBackgroundDrawable(new ColorDrawable(color));
        boolean light = (0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)) > 160;
        // before Android 6 (status bar) and 8 (navigation bar) the bar icons are always white: shade a light page
        Window w = getWindow();
        if (Build.VERSION.SDK_INT < 23) {
            w.setStatusBarColor(light ? 0x66000000 : Color.TRANSPARENT);
        }
        if (Build.VERSION.SDK_INT < 26) {
            w.setNavigationBarColor(light ? 0x66000000 : Color.TRANSPARENT);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance(light ? mask : 0, mask);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(legacyFlags(light));
        }
    }

    /** The connect page's background: the remote's theme ("auto" follows the phone's dark mode). */
    private int pageColor() {
        String th = store.theme();
        boolean night = (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        boolean light = "light".equals(th) || ("auto".equals(th) && !night);
        return light ? Color.parseColor("#f2f2f7") : Color.BLACK;
    }

    private void paintBars(String css) {
        if (css == null || !css.matches("#[0-9a-fA-F]{6}")) {
            return;
        }
        int c = Color.parseColor(css);
        if (c != barColor) {
            paintBars(c);
        }
    }

    // ------------------------------------------------------------------ the two pages

    @SuppressWarnings("deprecation")
    private void baseSettings(WebView v) {
        WebSettings s = v.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);  // the remote is drawn to size, like on iPhone
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (Build.VERSION.SDK_INT >= 26) {
            s.setSafeBrowsingEnabled(false);  // pages from the PC on this network only
        }
        s.setSupportMultipleWindows(false);
        // the page names this phone from its model: drop the build number, and say it is this app
        String ua = WebSettings.getDefaultUserAgent(this).replaceAll(" Build/[^;)]+", "");
        s.setUserAgentString(ua + UA_TAG);
        v.setBackgroundColor(Color.TRANSPARENT);
        v.setOverScrollMode(View.OVER_SCROLL_NEVER);
        v.setVerticalScrollBarEnabled(false);
        v.setHorizontalScrollBarEnabled(false);
    }

    private WebView makeConnectView() {
        WebView v = new WebView(this);
        baseSettings(v);
        v.addJavascriptInterface(new Bridge(), "App");
        v.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return asset(req.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return !APP_HOST.equals(req.getUrl().getHost());  // this page never goes anywhere else
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {  // Android 5 and 6
                return !APP_HOST.equals(Uri.parse(url).getHost());
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                rebuild(view);
                return true;
            }
        });
        v.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest r) {
                camera(r);
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest r) {
                if (cameraRequest == r) {
                    cameraRequest = null;
                }
            }
        });
        return v;
    }

    private WebView makeRemoteView() {
        WebView v = new WebView(this);
        baseSettings(v);
        v.addJavascriptInterface(new OldPageBridge(), "WRApp");
        v.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                String base = curBase;
                String u = req.getUrl().toString();
                if (base != null && u.startsWith(base + START_PATH)) {
                    return page(startHtml);
                }
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return route(req.getUrl());
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {  // Android 5 and 6
                return route(Uri.parse(url));
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                setFullScreen(false, false);  // a page that (re)loads starts in the normal view
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                String base = curBase;
                if (base == null || url == null || !url.startsWith(base + "/") || url.contains(START_PATH)) {
                    return;
                }
                sessionAlive = true;
                if (!remoteShown) {
                    pushState();  // the connect page offers "Back to <PC>"
                }
                if (clearHistoryNext) {
                    clearHistoryNext = false;
                    view.clearHistory();  // back never leads to an older address of the PC
                }
                ui.postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        snapshot();
                    }
                }, 600);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) {
                    remoteFailed();
                }
            }

            @Override
            @SuppressWarnings("deprecation")
            public void onReceivedError(WebView view, int code, String description, String url) {
                if (Build.VERSION.SDK_INT < 23) {  // Android 5: the page itself did not load
                    remoteFailed();
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                rebuild(view);
                return true;
            }
        });
        v.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> cb, FileChooserParams params) {
                return chooseFiles(cb, params);
            }

            @Override
            public void onPermissionRequest(PermissionRequest r) {
                r.deny();  // the remote needs no camera or microphone (voice typing is the keyboard's own)
            }
        });
        v.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String ua, String disposition, String mime, long length) {
                download(url, disposition, mime);
            }
        });
        return v;
    }

    /** A page's renderer died (the system needed memory): put a fresh one in its place. */
    private void rebuild(WebView dead) {
        boolean remote = dead == remoteView;
        root.removeView(dead);
        dead.destroy();
        if (remote) {
            remoteView = makeRemoteView();
            root.addView(remoteView, 0, full());
            remoteView.setVisibility(View.INVISIBLE);
            sessionAlive = false;
            if (remoteShown) {
                showConnect(false);
            }
        } else {
            connectReady = false;
            connectView = makeConnectView();
            root.addView(connectView, full());
            connectView.setVisibility(remoteShown ? View.INVISIBLE : View.VISIBLE);
            connectView.loadUrl(CONNECT_URL);
        }
    }

    private void showRemote() {
        remoteShown = true;
        remoteView.setVisibility(View.VISIBLE);
        connectView.setVisibility(View.INVISIBLE);
        connectView.evaluateJavascript("window.app&&app.hidden()", null);
        connectView.onPause();
        remoteView.onResume();
        remoteView.requestFocus();
        ui.removeCallbacks(tick);
        ui.postDelayed(tick, 1500);
    }

    /** Back to the list of PCs; the remote page stays alive behind it. */
    private void showConnect(boolean scan) {
        setFullScreen(false, false);
        if (remoteShown) {
            snapshot();
        }
        remoteShown = false;
        ui.removeCallbacks(tick);
        connectView.setVisibility(View.VISIBLE);
        remoteView.setVisibility(View.INVISIBLE);
        remoteView.onPause();
        connectView.onResume();
        paintBars(pageColor());
        scanNext = scan;
        pushState();
        search(false);
    }

    /** Links inside the remote: the same PC stays here; anything else opens in the browser. */
    private boolean route(Uri u) {
        String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
        if ("wifiremote".equals(scheme)) {  // the remote page asks for the app's own screens
            if ("camera".equals(u.getHost())) {
                camera(u);
                return true;
            }
            if ("full".equals(u.getHost())) {  // ?on=1&wide=1 (older pages send no "wide": sideways)
                setFullScreen(remoteShown && "1".equals(u.getQueryParameter("on")), !"0".equals(u.getQueryParameter("wide")));
                return true;
            }
            autoOpen = false;
            showConnect("scan".equals(u.getHost()));
            return true;
        }
        String base = curBase;
        if (base != null && "http".equals(scheme) && sameOrigin(u, Uri.parse(base))) {
            return false;
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException | SecurityException ignored) {
            // nothing on the phone opens it
        }
        return true;
    }

    private void camera(Uri u) {
        if (!"1".equals(u.getQueryParameter("on"))) {
            pendingCamera = null;
            if (streamer != null) {
                streamer.stop();
            }
            return;
        }
        if (Build.VERSION.SDK_INT >= 23 && !granted(Manifest.permission.CAMERA)) {
            pendingCamera = u;
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_WEBCAM);
            return;
        }
        startCamera(u);
    }

    private void startCamera(final Uri u) {
        final String base = curBase;
        if (base == null) {
            camState(false, "no PC", null);
            return;
        }
        remoteView.evaluateJavascript("(function(){try{return JSON.parse(localStorage.getItem('wr.token')||'null')}catch(e){return null}})()",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        String tok = token;
                        try {
                            Object v = new JSONTokener(value == null ? "null" : value).nextValue();
                            if (v instanceof String && !((String) v).isEmpty()) {
                                tok = (String) v;
                            }
                        } catch (JSONException ignored) {
                        }
                        int w = 1280;
                        try {
                            w = Integer.parseInt(u.getQueryParameter("w"));
                        } catch (NumberFormatException ignored) {
                        }
                        if (streamer == null) {
                            streamer = new CameraStreamer(MainActivity.this, new CameraStreamer.Listener() {
                                @Override
                                public void onState(boolean on, String error, String size) {
                                    camState(on, error, size);
                                }
                            });
                        }
                        streamer.start(base, tok, "front".equals(u.getQueryParameter("facing")), Math.max(320, Math.min(w, 1920)));
                    }
                });
    }

    private void camState(final boolean on, final String error, final String size) {
        post(new Runnable() {
            @Override
            public void run() {
                remoteView.setKeepScreenOn(on);
                JSONObject o = new JSONObject();
                try {
                    o.put("on", on);
                    if (error != null) {
                        o.put("error", error);
                    }
                    if (size != null) {
                        o.put("size", size);
                    }
                } catch (JSONException ignored) {
                }
                remoteView.evaluateJavascript("window.wrCam&&wrCam(" + o + ")", null);
            }
        });
    }

    private static boolean sameOrigin(Uri a, Uri b) {
        int pa = a.getPort() < 0 ? 80 : a.getPort();
        int pb = b.getPort() < 0 ? 80 : b.getPort();
        return a.getHost() != null && a.getHost().equalsIgnoreCase(b.getHost()) && pa == pb;
    }

    // ------------------------------------------------------------------ files the connect page is made of

    private WebResourceResponse asset(Uri u) {
        if (!"https".equals(u.getScheme()) || !APP_HOST.equals(u.getHost())) {
            return null;
        }
        String path = u.getPath() == null ? "" : u.getPath().replaceFirst("^/+", "");
        if (path.isEmpty() || path.contains("..")) {
            return missing();
        }
        try {
            InputStream in = getAssets().open(path);
            String type = typeOf(path);
            WebResourceResponse r = new WebResourceResponse(type, type.startsWith("font/") || type.startsWith("image/png")
                    ? null : "utf-8", in);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-cache");
            r.setResponseHeaders(h);
            return r;
        } catch (IOException e) {
            return missing();
        }
    }

    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<String, String>(),
                new ByteArrayInputStream(new byte[0]));
    }

    private static WebResourceResponse page(String html) {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/html", "utf-8", 200, "OK", h,
                new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
    }

    private static String typeOf(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html")) {
            return "text/html";
        }
        if (p.endsWith(".css")) {
            return "text/css";
        }
        if (p.endsWith(".js")) {
            return "text/javascript";
        }
        if (p.endsWith(".svg")) {
            return "image/svg+xml";
        }
        if (p.endsWith(".png")) {
            return "image/png";
        }
        if (p.endsWith(".woff2")) {
            return "font/woff2";
        }
        return "application/octet-stream";
    }

    // ------------------------------------------------------------------ the connect page's calls

    /** Called by assets/connect/connect.js (only that page has it: it never loads anything else). */
    public final class Bridge {
        @JavascriptInterface
        public void ready() {
            post(new Runnable() {
                @Override
                public void run() {
                    connectReady = true;
                    pushState();
                }
            });
        }

        @JavascriptInterface
        public void search() {
            post(new Runnable() {
                @Override
                public void run() {
                    MainActivity.this.search(false);
                }
            });
        }

        @JavascriptInterface
        public void open(final String id) {
            post(new Runnable() {
                @Override
                public void run() {
                    openSaved(id);
                }
            });
        }

        @JavascriptInterface
        public void address(final String text) {
            post(new Runnable() {
                @Override
                public void run() {
                    openAddress(text);
                }
            });
        }

        @JavascriptInterface
        public void scanned(final String text) {
            post(new Runnable() {
                @Override
                public void run() {
                    openScanned(text);
                }
            });
        }

        @JavascriptInterface
        public void forget(final String id) {
            post(new Runnable() {
                @Override
                public void run() {
                    store.forget(id);
                    online.remove(id);
                    if (id.equals(curId)) {
                        endSession();
                    }
                    pushState();
                }
            });
        }

        @JavascriptInterface
        public void lang(final String l) {
            post(new Runnable() {
                @Override
                public void run() {
                    store.setLang(l);
                    pushState();
                }
            });
        }

        @JavascriptInterface
        public void cancel() {
            post(new Runnable() {
                @Override
                public void run() {
                    autoOpen = false;
                    connecting = null;
                    searchGen++;  // a search still running must not open anything now
                    searching = false;
                    pushState();
                }
            });
        }

        @JavascriptInterface
        public void resume() {
            post(new Runnable() {
                @Override
                public void run() {
                    if (sessionAlive) {
                        showRemote();
                    }
                }
            });
        }

        @JavascriptInterface
        public void settings() {
            post(new Runnable() {
                @Override
                public void run() {
                    try {
                        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.fromParts("package", getPackageName(), null)));
                    } catch (ActivityNotFoundException ignored) {
                        // no settings screen
                    }
                }
            });
        }
    }

    /**
     * What v2.1 offered the remote page, for a PC program older than this app: its page does not know 2.2 yet
     * and asks for full screen and "change PC" this way. Newer pages use wifiremote:// links instead.
     * Only the PC's own pages load in this view (route() sends anything else to the browser).
     */
    public final class OldPageBridge {
        @JavascriptInterface
        public void immersive(final boolean on, final boolean landscape) {
            post(new Runnable() {
                @Override
                public void run() {
                    setFullScreen(remoteShown && on, landscape);
                }
            });
        }

        @JavascriptInterface
        public void home() {
            post(new Runnable() {
                @Override
                public void run() {
                    autoOpen = false;
                    showConnect(false);
                }
            });
        }

        @JavascriptInterface
        public String version() {
            return VERSION;
        }
    }

    /** Runs r on the main thread, unless the window has closed meanwhile. */
    private void post(final Runnable r) {
        ui.post(new Runnable() {
            @Override
            public void run() {
                if (!destroyed) {
                    r.run();
                }
            }
        });
    }

    /** Everything the connect page shows. */
    private void pushState() {
        if (!connectReady) {
            return;
        }
        JSONObject s = new JSONObject();
        try {
            s.put("lang", store.lang());
            s.put("theme", store.theme());
            s.put("searching", searching);
            s.put("connecting", connecting == null ? JSONObject.NULL : connecting);
            s.put("error", error == null ? JSONObject.NULL : error);
            s.put("session", sessionAlive && curId != null ? (curName.isEmpty() ? curIp : curName) : JSONObject.NULL);
            s.put("scan", scanNext);
            scanNext = false;
            JSONArray pcs = new JSONArray();
            Set<String> listed = new HashSet<>();
            for (Store.Pc pc : store.pcs()) {
                Net.Found f = online.get(pc.id);
                JSONObject o = new JSONObject();
                o.put("id", pc.id);
                o.put("name", f != null && !f.name.isEmpty() ? f.name : pc.name);
                o.put("ip", f != null ? f.ip : (pc.ips.isEmpty() ? "" : pc.ips.get(0)));
                o.put("online", f != null);
                o.put("saved", true);
                o.put("paired", pc.token() != null);
                pcs.put(o);
                listed.add(pc.id);
            }
            for (Net.Found f : online.values()) {
                if (listed.contains(f.id)) {
                    continue;
                }
                JSONObject o = new JSONObject();
                o.put("id", f.id);
                o.put("name", f.name);
                o.put("ip", f.ip);
                o.put("online", true);
                o.put("saved", false);
                o.put("paired", false);
                pcs.put(o);
            }
            s.put("pcs", pcs);
        } catch (JSONException e) {
            return;
        }
        String json = s.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
        connectView.evaluateJavascript("window.app&&app.update(" + json + ")", null);
    }

    private String t(String ar, String en) {
        return "ar".equals(store.lang()) ? ar : en;
    }

    // ------------------------------------------------------------------ finding the PC

    /** Broadcast for PCs, and try the saved ones at their last addresses; launch: open the last PC if it's there. */
    private void search(final boolean launch) {
        if (searching && !launch) {
            return;
        }
        final int gen = ++searchGen;
        searching = true;
        pushState();
        final List<Store.Pc> saved = store.pcs();
        final String lastId = store.lastId();
        io.execute(new Runnable() {
            @Override
            public void run() {
                if (launch && lastId == null) {  // just updated from v2.1, which kept the last PC's address only
                    Uri old = Uri.parse(store.legacyUrl());
                    if (old.getHost() != null && !old.getHost().isEmpty()) {
                        Net.Found f = net.probe(old.getHost(), old.getPort() > 0 ? old.getPort() : Net.HTTP_PORT, 1500);
                        if (f != null) {
                            store.dropLegacy();
                            found(gen, f);  // its page at that address still has the session: no new code needed
                        }
                    }
                }
                if (launch && lastId != null) {  // the usual case: the same PC at the same address
                    Store.Pc last = null;
                    for (Store.Pc pc : saved) {
                        if (pc.id.equals(lastId)) {
                            last = pc;
                        }
                    }
                    if (last != null && !last.ips.isEmpty()) {
                        Net.Found f = net.probe(last.ips.get(0), Net.HTTP_PORT, 1500);
                        if (f != null && f.id.equals(lastId)) {
                            found(gen, f);
                        }
                    }
                }
                final List<Net.Found> all = new ArrayList<>(net.discover(1600));
                // saved PCs that did not answer the broadcast (some routers drop broadcasts): ask them directly
                Set<String> have = new HashSet<>();
                for (Net.Found f : all) {
                    have.add(f.id);
                }
                List<Future<Net.Found>> asks = new ArrayList<>();
                for (final Store.Pc pc : saved) {
                    if (have.contains(pc.id)) {
                        continue;
                    }
                    for (int i = 0; i < Math.min(2, pc.ips.size()); i++) {
                        final String ip = pc.ips.get(i);
                        asks.add(io.submit(new java.util.concurrent.Callable<Net.Found>() {
                            @Override
                            public Net.Found call() {
                                Net.Found f = net.probe(ip, Net.HTTP_PORT, 1800);
                                return f != null && f.id.equals(pc.id) ? f : null;
                            }
                        }));
                    }
                }
                for (Future<Net.Found> a : asks) {
                    try {
                        Net.Found f = a.get(2500, TimeUnit.MILLISECONDS);
                        if (f != null && !have.contains(f.id)) {
                            all.add(f);
                            have.add(f.id);
                        }
                    } catch (Exception ignored) {
                        // not there
                    }
                }
                post(new Runnable() {
                    @Override
                    public void run() {
                        if (gen != searchGen) {
                            return;
                        }
                        searching = false;
                        online.clear();
                        for (Net.Found f : all) {
                            if (!online.containsKey(f.id)) {
                                online.put(f.id, f);
                            }
                        }
                        pushState();
                        if (launch && autoOpen && !remoteShown && lastId != null && online.containsKey(lastId)) {
                            openPc(online.get(lastId), "/");
                        }
                    }
                });
            }
        });
    }

    /** The launch shortcut found the last PC before the broadcast finished. */
    private void found(final int gen, final Net.Found f) {
        post(new Runnable() {
            @Override
            public void run() {
                if (gen == searchGen && autoOpen && !remoteShown) {
                    online.put(f.id, f);
                    openPc(f, "/");
                }
            }
        });
    }

    /** A PC in the list. */
    private void openSaved(String id) {
        autoOpen = false;
        if (id == null) {
            return;
        }
        if (sessionAlive && id.equals(curId)) {
            Net.Found here = online.get(id);
            if (here == null || here.ip.equals(curIp)) {
                showRemote();
                return;
            }
        }
        Net.Found f = online.get(id);
        if (f != null) {
            openPc(f, "/");
            return;
        }
        Store.Pc pc = store.get(id);
        final String name = pc == null || pc.name.isEmpty() ? id : pc.name;
        error = t("ما لقيت «" + name + "» على هذي الشبكة. تأكد إن البرنامج شغال على الكمبيوتر، وإن الجوال والكمبيوتر على نفس الواي فاي أو نقطة الاتصال.",
                "Couldn't find “" + name + "” on this network. Make sure the program is running on the PC and that the phone and the PC are on the same Wi-Fi or hotspot.");
        pushState();
        search(false);
    }

    /** What the user typed: 192.168.1.5, 192.168.1.5:47801, a PC name or a whole link. */
    private void openAddress(String text) {
        autoOpen = false;
        if (text != null && text.trim().matches("(?i)^http://[^/]+/p/.+")) {  // the QR code's link, pasted
            openScanned(text);
            return;
        }
        final String[] hp = Net.hostPort(text);
        if (hp == null) {
            error = t("اكتب عنوان الكمبيوتر، مثل 192.168.1.23", "Type the PC's address, like 192.168.1.23");
            pushState();
            return;
        }
        connecting = hp[0];
        error = null;
        pushState();
        final int gen = ++searchGen;
        searching = false;
        io.execute(new Runnable() {
            @Override
            public void run() {
                String ip = resolve(hp[0]);
                final Net.Found f = ip == null ? null : net.probe(ip, Integer.parseInt(hp[1]), 4000);
                post(new Runnable() {
                    @Override
                    public void run() {
                        if (gen != searchGen) {
                            return;
                        }
                        connecting = null;
                        if (f == null) {
                            error = t("ما رد الكمبيوتر على «" + hp[0] + "». تأكد من العنوان (يطلع في نافذة البرنامج على الكمبيوتر) وإن البرنامج شغال.",
                                    "No answer from “" + hp[0] + "”. Check the address (it shows in the program's window on the PC) and that the program is running.");
                            pushState();
                            return;
                        }
                        openPc(f, "/");
                    }
                });
            }
        });
    }

    /** The QR code from the PC's window: http://192.168.1.5:47801/p/<one-time secret>. */
    private void openScanned(String text) {
        autoOpen = false;
        final Uri u = text == null ? null : Uri.parse(text.trim());
        final String path = u == null ? null : u.getEncodedPath();
        if (u == null || !"http".equalsIgnoreCase(u.getScheme()) || u.getHost() == null || path == null
                || !path.startsWith("/p/") || path.length() < 4) {
            error = t("هذا الرمز مو حق برنامج الريموت. امسح الرمز اللي يطلع في نافذة البرنامج على الكمبيوتر.",
                    "That code isn't from the remote program. Scan the one in the program's window on the PC.");
            pushState();
            return;
        }
        final int port = u.getPort() < 0 ? 80 : u.getPort();
        connecting = u.getHost();
        error = null;
        pushState();
        final int gen = ++searchGen;
        searching = false;
        io.execute(new Runnable() {
            @Override
            public void run() {
                String ip = resolve(u.getHost());
                final Net.Found f = ip == null ? null : net.probe(ip, port, 4000);
                post(new Runnable() {
                    @Override
                    public void run() {
                        if (gen != searchGen) {
                            return;
                        }
                        connecting = null;
                        if (f == null) {
                            error = t("ما وصلت للكمبيوتر اللي في الرمز. لازم يكون الجوال والكمبيوتر على نفس الشبكة، وجرّب الرمز الجديد اللي في النافذة.",
                                    "Couldn't reach the PC in that code. The phone and the PC must be on the same network; try the new code in the window.");
                            pushState();
                            return;
                        }
                        openPc(f, path);
                    }
                });
            }
        });
    }

    /** An IPv4 address for host (a name is looked up on each local network too). */
    private String resolve(String host) {
        if (Net.v4(host) != null) {
            return host;
        }
        List<Network> nets = net.localNetworks();
        nets.add(null);
        for (Network n : nets) {
            try {
                InetAddress[] all = n != null ? n.getAllByName(host) : InetAddress.getAllByName(host);
                for (InetAddress a : all) {
                    if (a instanceof Inet4Address) {
                        return a.getHostAddress();
                    }
                }
            } catch (IOException | RuntimeException ignored) {
                // not known there
            }
        }
        return null;
    }

    // ------------------------------------------------------------------ the remote

    /** Opens the remote on f; path is "/" or the QR link's "/p/<secret>". */
    private void openPc(Net.Found f, String path) {
        openPc(f, path, true);
    }

    /** show false: the page moves to the PC's new address behind the connect page. */
    private void openPc(Net.Found f, String path, boolean show) {
        setFullScreen(false, false);  // the page starts over, not in full screen
        store.remember(f.id, f.name, f.ip);
        store.setLastId(f.id);
        net.bindFor(f.ip);
        curId = f.id;
        curName = f.name;
        curIp = f.ip;
        curBase = "http://" + f.ip + ":" + f.port;
        startHtml = startPage(store.get(f.id), path);
        lastSnap = "";
        token = null;
        sessionAlive = false;
        clearHistoryNext = true;
        connecting = null;
        error = null;
        remoteView.loadUrl(curBase + START_PATH);
        if (AlertService.running) {
            AlertService.retarget(curBase, null, null, f.name);  // same PC, same session: only the address changed
        }
        if (show) {
            showRemote();
        }
        pushState();
    }

    /** The PC was forgotten: close its page. */
    private void endSession() {
        curId = null;
        curBase = null;
        curIp = null;
        curName = "";
        sessionAlive = false;
        token = null;
        remoteView.loadUrl("about:blank");
    }

    private String startPage(Store.Pc pc, String path) {
        return StartPage.html(pc == null ? null : pc.snap, store.deviceKey(), store.hasLang() ? store.lang() : null,
                store.hasTheme() ? store.theme() : null, path);
    }

    private void remoteFailed() {
        if (curId == null) {
            return;
        }
        String name = curName.isEmpty() ? curIp : curName;
        sessionAlive = false;
        remoteView.loadUrl("about:blank");
        error = t("ما قدرت أفتح «" + name + "». تأكد إن البرنامج شغال على الكمبيوتر وإنكم على نفس الشبكة.",
                "Couldn't open “" + name + "”. Make sure the program is running on the PC and that you're on the same network.");
        autoOpen = false;
        if (remoteShown) {
            showConnect(false);
        } else {
            pushState();
        }
    }

    /** Every few seconds while the remote is on screen: save its state, follow its colours, look for busy work. */
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (!remoteShown || !visible) {
                return;
            }
            snapshot();
            long now = System.currentTimeMillis();
            if (now - lastBusyCheck > 10_000) {
                lastBusyCheck = now;
                checkBusy();
            }
            ui.postDelayed(this, 2500);
        }
    };

    private void snapshot() {
        final String id = curId;
        final String base = curBase;
        if (id == null || base == null || !sessionAlive) {
            return;
        }
        remoteView.evaluateJavascript(SNAP_JS, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                gotSnapshot(id, base, value);
            }
        });
    }

    private void gotSnapshot(String id, String base, String value) {
        if (value == null || !id.equals(curId) || !base.equals(curBase)) {
            return;
        }
        try {
            Object outer = new JSONTokener(value).nextValue();
            if (!(outer instanceof String) || ((String) outer).isEmpty()) {
                return;
            }
            JSONObject r = new JSONObject((String) outer);
            String url = r.optString("u", "");
            if (!url.startsWith(base + "/") || url.contains(START_PATH)) {
                return;
            }
            if (remoteShown) {
                paintBars(r.optString("c", ""));
            }
            JSONObject snap = r.optJSONObject("o");
            if (snap == null) {
                return;
            }
            String text = snap.toString();
            if (text.equals(lastSnap)) {
                return;
            }
            lastSnap = text;
            store.saveSnap(id, snap);
            String l = Store.unquote(snap.optString("wr.lang", null));
            if (l != null) {
                store.setLang(l);
            }
            String th = Store.unquote(snap.optString("wr.theme", null));
            if (th != null) {
                store.setTheme(th);
            }
            String pcName = Store.unquote(snap.optString("wr.pc_name", null));
            if (pcName != null && !pcName.isEmpty() && !pcName.equals(curName)) {
                curName = pcName;
                store.remember(id, pcName, null);
            }
            token = Store.unquote(snap.optString("wr.token", null));
            if (AlertService.running) {
                AlertService.retarget(base, token, store.lang(), curName);
            }
        } catch (JSONException ignored) {
            // the page is between states
        }
    }

    /** The PC is working on something for this phone: keep listening for its alert after the app closes. */
    private void checkBusy() {
        final String base = curBase;
        final String tok = token;
        final String lang = store.lang();
        if (base == null || tok == null || AlertService.running) {
            return;
        }
        io.execute(new Runnable() {
            @Override
            public void run() {
                final Boolean busy = AlertService.busy(base, tok, lang);
                post(new Runnable() {
                    @Override
                    public void run() {
                        if (Boolean.TRUE.equals(busy) && visible && base.equals(curBase)) {
                            startAlerts();
                        }
                    }
                });
            }
        });
    }

    private void startAlerts() {
        if (Build.VERSION.SDK_INT >= 33 && !granted(Manifest.permission.POST_NOTIFICATIONS)) {
            if (!store.flag("asked_notify")) {
                store.setFlag("asked_notify");
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY);
            }
            return;
        }
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 24 && nm != null && !nm.areNotificationsEnabled()) {
            return;
        }
        AlertService.start(this, curBase, token, store.lang(), curName);
    }

    // ------------------------------------------------------------------ networks

    /** When the phone changes network, find the PC again (its address may have changed). */
    private void watchNetworks() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        NetworkRequest req = new NetworkRequest.Builder()
                .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build();
        netWatch = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network n) {
                recheckSoon(1500);
            }

            @Override
            public void onLost(Network n) {
                recheckSoon(1500);
            }
        };
        try {
            cm.registerNetworkCallback(req, netWatch);
        } catch (RuntimeException e) {
            netWatch = null;
        }
    }

    private final Runnable recheck = new Runnable() {
        @Override
        public void run() {
            recheckNow();
        }
    };

    private void recheckSoon(long ms) {
        ui.removeCallbacks(recheck);
        ui.postDelayed(recheck, ms);
    }

    /** Is the PC still where the remote page is? If not, find it and move the page to its new address. */
    private void recheckNow() {
        final String id = curId;
        final String ip = curIp;
        if (id == null || ip == null || !sessionAlive) {
            if (!remoteShown) {
                search(false);
            }
            return;
        }
        net.bindFor(ip);
        io.execute(new Runnable() {
            @Override
            public void run() {
                Net.Found here = net.probe(ip, Net.HTTP_PORT, 2500);
                if (here != null && here.id.equals(id)) {
                    return;
                }
                Net.Found moved = null;
                for (Net.Found f : net.discover(1600)) {
                    if (f.id.equals(id)) {
                        moved = f;
                        break;
                    }
                }
                final Net.Found to = moved;
                post(new Runnable() {
                    @Override
                    public void run() {
                        if (to == null || !id.equals(curId)) {
                            return;  // not found: the page keeps trying by itself and recovers on the same address
                        }
                        if (to.ip.equals(curIp)) {
                            net.bindFor(to.ip);
                            return;
                        }
                        snapshot();  // the latest state goes along to the new address
                        final Net.Found target = to;
                        ui.postDelayed(new Runnable() {
                            @Override
                            public void run() {
                                if (!destroyed && id.equals(curId)) {
                                    openPc(target, "/", remoteShown);
                                }
                            }
                        }, 300);
                    }
                });
            }
        });
    }

    // ------------------------------------------------------------------ camera (QR code), files, downloads

    /** Before Android 6 every permission in the manifest is granted at install. */
    private boolean granted(String permission) {
        return Build.VERSION.SDK_INT < 23 || checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private void camera(final PermissionRequest r) {
        boolean wantsVideo = false;
        for (String res : r.getResources()) {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                wantsVideo = true;
            }
        }
        if (!wantsVideo) {
            r.deny();
            return;
        }
        if (granted(Manifest.permission.CAMERA)) {
            r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            return;
        }
        if (cameraRequest != null) {
            cameraRequest.deny();
        }
        cameraRequest = r;
        requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
    }

    private boolean chooseFiles(ValueCallback<Uri[]> cb, WebChromeClient.FileChooserParams params) {
        if (fileCallback != null) {
            fileCallback.onReceiveValue(null);
        }
        Intent i;
        try {
            i = params.createIntent();
        } catch (RuntimeException e) {
            i = new Intent(Intent.ACTION_GET_CONTENT).setType("*/*");
        }
        i.addCategory(Intent.CATEGORY_OPENABLE);
        if (params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
            i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        try {
            startActivityForResult(i, REQ_FILE);
        } catch (ActivityNotFoundException e) {
            fileCallback = null;
            return false;
        }
        fileCallback = cb;
        return true;
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != REQ_FILE) {
            return;
        }
        ValueCallback<Uri[]> cb = fileCallback;
        fileCallback = null;
        if (cb == null) {
            return;
        }
        Uri[] picked = null;
        if (result == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null && clip.getItemCount() > 0) {
                picked = new Uri[clip.getItemCount()];
                for (int i = 0; i < picked.length; i++) {
                    picked[i] = clip.getItemAt(i).getUri();
                }
            } else if (data.getData() != null) {
                picked = new Uri[]{data.getData()};
            }
        }
        cb.onReceiveValue(picked);
    }

    private void download(final String url, final String disposition, final String mime) {
        Uri u = Uri.parse(url);
        String base = curBase;
        if (base == null || !"http".equals(u.getScheme()) || !sameOrigin(u, Uri.parse(base))) {
            return;  // only files from the PC
        }
        if (Build.VERSION.SDK_INT < 29 && !granted(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
            pendingDownload = new String[]{url, disposition, mime};
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE);
            return;
        }
        final String name = Saver.fileName(url, disposition, mime);
        toast(t("يحمّل «" + name + "»…", "Downloading “" + name + "”…"));
        io.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    final String saved = Saver.save(getApplicationContext(), url, disposition, mime);
                    toast(t("انحفظ «" + saved + "» في التنزيلات", "Saved “" + saved + "” in Downloads"));
                } catch (Net.HttpError e) {
                    toast(e.code == 404 ? t("انتهت صلاحية الرابط، اضغط نزّله مرة ثانية", "The link expired, tap Download again")
                            : t("ما قدرت أحمّل الملف", "Couldn't download the file"));
                } catch (IOException | RuntimeException e) {
                    toast(t("ما قدرت أحمّل الملف", "Couldn't download the file"));
                }
            }
        });
    }

    private void toast(final String text) {
        post(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, text, Toast.LENGTH_LONG).show();
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] perms, int[] results) {
        boolean ok = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (request == REQ_CAMERA) {
            PermissionRequest r = cameraRequest;
            cameraRequest = null;
            if (r != null) {
                if (ok) {
                    r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                } else {
                    r.deny();
                }
            }
        } else if (request == REQ_STORAGE) {
            String[] d = pendingDownload;
            pendingDownload = null;
            if (d != null && ok) {
                download(d[0], d[1], d[2]);
            } else if (d != null) {
                toast(t("التطبيق يحتاج إذن التخزين عشان يحفظ الملف", "The app needs storage access to save the file"));
            }
        } else if (request == REQ_WEBCAM) {
            Uri u = pendingCamera;
            pendingCamera = null;
            if (u != null && ok) {
                startCamera(u);
            } else if (u != null) {
                camState(false, "denied", null);
            }
        } else if (request == REQ_NOTIFY && ok && visible && curBase != null) {
            AlertService.start(this, curBase, token, store.lang(), curName);
        }
    }
}
