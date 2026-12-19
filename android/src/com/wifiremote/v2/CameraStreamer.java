package com.wifiremote.v2;

import android.content.Context;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.graphics.YuvImage;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Size;
import android.view.Surface;
import android.view.WindowManager;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.util.Arrays;

final class CameraStreamer {
    interface Listener {
        void onState(boolean on, String error, String size);
    }

    private static final int QUALITY = 70;

    private final Context ctx;
    private final Listener listener;
    private final Object lock = new Object();
    private volatile boolean running;
    private volatile String url;
    private volatile String token;
    private volatile HandlerThread thread;
    private volatile Handler handler;
    private volatile CameraDevice device;
    private volatile CameraCaptureSession session;
    private volatile ImageReader reader;
    private byte[] pending;
    private String pendingSize = "";
    private boolean busy;
    private int sensor;
    private boolean front;
    private int width;
    private int height;

    CameraStreamer(Context ctx, Listener listener) {
        this.ctx = ctx;
        this.listener = listener;
    }

    boolean running() {
        return running;
    }

    void start(String base, String tok, boolean wantFront, final int maxWidth) {
        stop(false);
        url = base + "/webcam/frame";
        token = tok;
        front = wantFront;
        running = true;
        HandlerThread t = new HandlerThread("camera");
        t.start();
        thread = t;
        handler = new Handler(t.getLooper());
        Thread sender = new Thread(new Runnable() {
            @Override
            public void run() {
                sendLoop();
            }
        }, "camera-send");
        sender.setDaemon(true);
        sender.start();
        handler.post(new Runnable() {
            @Override
            public void run() {
                open(maxWidth);
            }
        });
    }

    void stop() {
        stop(true);
    }

    private void stop(boolean notify) {
        boolean was = running;
        running = false;
        synchronized (lock) {
            pending = null;
            busy = false;
            lock.notifyAll();
        }
        CameraCaptureSession s = session;
        CameraDevice d = device;
        ImageReader r = reader;
        HandlerThread t = thread;
        session = null;
        device = null;
        reader = null;
        thread = null;
        handler = null;
        try {
            if (s != null) {
                s.close();
            }
        } catch (RuntimeException ignored) {
        }
        try {
            if (d != null) {
                d.close();
            }
        } catch (RuntimeException ignored) {
        }
        try {
            if (r != null) {
                r.close();
            }
        } catch (RuntimeException ignored) {
        }
        if (t != null) {
            t.quitSafely();
        }
        if (notify && was) {
            listener.onState(false, null, null);
        }
    }

    private void fail(String error) {
        if (!running) {
            return;
        }
        stop(false);
        listener.onState(false, error == null ? "error" : error, null);
    }

    private void open(int maxWidth) {
        try {
            CameraManager cm = (CameraManager) ctx.getSystemService(Context.CAMERA_SERVICE);
            int want = front ? CameraCharacteristics.LENS_FACING_FRONT : CameraCharacteristics.LENS_FACING_BACK;
            String id = null;
            CameraCharacteristics chars = null;
            for (String c : cm.getCameraIdList()) {
                CameraCharacteristics ch = cm.getCameraCharacteristics(c);
                Integer facing = ch.get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == want) {
                    id = c;
                    chars = ch;
                    break;
                }
            }
            if (id == null) {
                String[] all = cm.getCameraIdList();
                if (all.length == 0) {
                    fail("no camera");
                    return;
                }
                id = all[0];
                chars = cm.getCameraCharacteristics(id);
            }
            Integer so = chars.get(CameraCharacteristics.SENSOR_ORIENTATION);
            sensor = so == null ? 90 : so;
            StreamConfigurationMap map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            Size size = pick(map.getOutputSizes(ImageFormat.YUV_420_888), maxWidth);
            width = size.getWidth();
            height = size.getHeight();
            ImageReader r = ImageReader.newInstance(width, height, ImageFormat.YUV_420_888, 3);
            reader = r;
            r.setOnImageAvailableListener(new ImageReader.OnImageAvailableListener() {
                @Override
                public void onImageAvailable(ImageReader ir) {
                    frame(ir);
                }
            }, handler);
            cm.openCamera(id, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(CameraDevice d) {
                    if (!running) {
                        d.close();
                        return;
                    }
                    device = d;
                    capture();
                }

                @Override
                public void onDisconnected(CameraDevice d) {
                    d.close();
                    fail("disconnected");
                }

                @Override
                public void onError(CameraDevice d, int error) {
                    d.close();
                    fail(error == ERROR_CAMERA_IN_USE || error == ERROR_MAX_CAMERAS_IN_USE ? "in use" : "camera error " + error);
                }
            }, handler);
        } catch (CameraAccessException | SecurityException | IllegalArgumentException | NullPointerException e) {
            fail(String.valueOf(e.getMessage()));
        }
    }

    private void capture() {
        final CameraDevice d = device;
        final ImageReader r = reader;
        if (d == null || r == null) {
            return;
        }
        try {
            d.createCaptureSession(Arrays.asList(r.getSurface()), new CameraCaptureSession.StateCallback() {
                @Override
                public void onConfigured(CameraCaptureSession s) {
                    if (!running) {
                        s.close();
                        return;
                    }
                    session = s;
                    try {
                        CaptureRequest.Builder b = d.createCaptureRequest(CameraDevice.TEMPLATE_RECORD);
                        b.addTarget(r.getSurface());
                        b.set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO);
                        s.setRepeatingRequest(b.build(), null, handler);
                        listener.onState(true, null, width + "x" + height);
                    } catch (CameraAccessException | IllegalStateException | IllegalArgumentException e) {
                        fail(String.valueOf(e.getMessage()));
                    }
                }

                @Override
                public void onConfigureFailed(CameraCaptureSession s) {
                    fail("configure failed");
                }
            }, handler);
        } catch (CameraAccessException | IllegalStateException | IllegalArgumentException e) {
            fail(String.valueOf(e.getMessage()));
        }
    }

    private static Size pick(Size[] sizes, int maxWidth) {
        Size best = null;
        for (Size s : sizes) {
            if (s.getWidth() > maxWidth || s.getHeight() > maxWidth) {
                continue;
            }
            if (best == null) {
                best = s;
                continue;
            }
            boolean wide = s.getWidth() * 9 == s.getHeight() * 16;
            boolean bestWide = best.getWidth() * 9 == best.getHeight() * 16;
            if (wide && !bestWide) {
                best = s;
            } else if (wide == bestWide && s.getWidth() * s.getHeight() > best.getWidth() * best.getHeight()) {
                best = s;
            }
        }
        if (best == null) {
            best = sizes[0];
            for (Size s : sizes) {
                if (s.getWidth() * s.getHeight() < best.getWidth() * best.getHeight()) {
                    best = s;
                }
            }
        }
        return best;
    }

    private void frame(ImageReader r) {
        Image img = null;
        try {
            img = r.acquireLatestImage();
            if (img == null || !running) {
                return;
            }
            synchronized (lock) {
                if (busy) {
                    return;
                }
                busy = true;
            }
            int w = img.getWidth();
            int h = img.getHeight();
            byte[] nv21 = nv21(img);
            img.close();
            img = null;
            int rot = rotation();
            if (rot != 0) {
                nv21 = rotate(nv21, w, h, rot);
                if (rot != 180) {
                    int t = w;
                    w = h;
                    h = t;
                }
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream(w * h / 4);
            new YuvImage(nv21, ImageFormat.NV21, w, h, null).compressToJpeg(new Rect(0, 0, w, h), QUALITY, out);
            synchronized (lock) {
                pending = out.toByteArray();
                pendingSize = w + "x" + h;
                lock.notifyAll();
            }
        } catch (RuntimeException e) {
            synchronized (lock) {
                busy = false;
            }
        } finally {
            if (img != null) {
                img.close();
            }
        }
    }

    private static byte[] nv21(Image img) {
        int w = img.getWidth();
        int h = img.getHeight();
        Image.Plane[] p = img.getPlanes();
        byte[] out = new byte[w * h * 3 / 2];
        ByteBuffer y = p[0].getBuffer();
        int yRow = p[0].getRowStride();
        int pos = 0;
        if (yRow == w) {
            y.get(out, 0, w * h);
            pos = w * h;
        } else {
            for (int row = 0; row < h; row++) {
                y.position(row * yRow);
                y.get(out, pos, w);
                pos += w;
            }
        }
        ByteBuffer u = p[1].getBuffer();
        ByteBuffer v = p[2].getBuffer();
        int uvRow = p[1].getRowStride();
        int uvPix = p[1].getPixelStride();
        int cw = w / 2;
        int ch = h / 2;
        for (int row = 0; row < ch; row++) {
            int base = row * uvRow;
            for (int col = 0; col < cw; col++) {
                int i = base + col * uvPix;
                out[pos++] = v.get(i);
                out[pos++] = u.get(i);
            }
        }
        return out;
    }

    @SuppressWarnings("deprecation")
    private int rotation() {
        int d;
        switch (((WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE)).getDefaultDisplay().getRotation()) {
            case Surface.ROTATION_90:
                d = 90;
                break;
            case Surface.ROTATION_180:
                d = 180;
                break;
            case Surface.ROTATION_270:
                d = 270;
                break;
            default:
                d = 0;
        }
        return front ? (sensor + d) % 360 : (sensor - d + 360) % 360;
    }

    private static byte[] rotate(byte[] in, int w, int h, int rot) {
        byte[] out = new byte[in.length];
        int frame = w * h;
        int i = 0;
        if (rot == 90) {
            for (int x = 0; x < w; x++) {
                for (int y = h - 1; y >= 0; y--) {
                    out[i++] = in[y * w + x];
                }
            }
            for (int x = 0; x < w; x += 2) {
                for (int y = h / 2 - 1; y >= 0; y--) {
                    out[i++] = in[frame + y * w + x];
                    out[i++] = in[frame + y * w + x + 1];
                }
            }
        } else if (rot == 270) {
            for (int x = w - 1; x >= 0; x--) {
                for (int y = 0; y < h; y++) {
                    out[i++] = in[y * w + x];
                }
            }
            for (int x = w - 2; x >= 0; x -= 2) {
                for (int y = 0; y < h / 2; y++) {
                    out[i++] = in[frame + y * w + x];
                    out[i++] = in[frame + y * w + x + 1];
                }
            }
        } else {
            for (int k = 0; k < frame; k++) {
                out[k] = in[frame - 1 - k];
            }
            for (int k = 0; k < frame / 2; k += 2) {
                out[frame + k] = in[in.length - 2 - k];
                out[frame + k + 1] = in[in.length - 1 - k];
            }
        }
        return out;
    }

    private void sendLoop() {
        int fails = 0;
        while (true) {
            byte[] jpg;
            String size;
            synchronized (lock) {
                while (running && pending == null) {
                    try {
                        lock.wait();
                    } catch (InterruptedException e) {
                        return;
                    }
                }
                if (!running) {
                    return;
                }
                jpg = pending;
                size = pendingSize;
                pending = null;
            }
            int code = post(jpg, size);
            synchronized (lock) {
                busy = false;
            }
            if (code == 401) {
                fail("not paired");
                return;
            }
            fails = code > 0 && code < 400 ? 0 : fails + 1;
            if (fails >= 25) {
                fail("PC unreachable");
                return;
            }
            if (code <= 0) {
                try {
                    Thread.sleep(300);
                } catch (InterruptedException e) {
                    return;
                }
            }
        }
    }

    private int post(byte[] jpg, String size) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(4000);
            c.setReadTimeout(6000);
            c.setDoOutput(true);
            c.setRequestMethod("POST");
            c.setRequestProperty("Content-Type", "image/jpeg");
            String tok = token;
            if (tok != null) {
                c.setRequestProperty("X-Auth-Token", tok);
            }
            c.setRequestProperty("X-Frame-Size", size);
            c.setFixedLengthStreamingMode(jpg.length);
            OutputStream o = c.getOutputStream();
            o.write(jpg);
            o.close();
            int code = c.getResponseCode();
            InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
            if (in != null) {
                byte[] b = new byte[512];
                while (in.read(b) > 0) {
                    continue;
                }
                in.close();
            }
            return code;
        } catch (Exception e) {
            return -1;
        }
    }
}
