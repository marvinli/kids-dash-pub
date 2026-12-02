package dev.kidsdash.frame;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The decisions behind the live camera (CameraFeed), free of Android so they
 * run on the JVM: what a camera config may hold, when the feed plays, how
 * long to wait before trying again, where the video goes in the page's
 * window, and how to log it without the password.
 *
 * The camera's login lives only on this frame (provisioned over adb, like the
 * token): the cloud never sees it, and the page only learns the state.
 */
final class CameraPolicy {
    private CameraPolicy() {}

    /** No first picture within this long counts as a failure (and is retried). */
    static final long STALL_MS = 20_000;
    /** Waits between attempts after failures in a row; the last repeats. */
    private static final long[] RETRY_MS = {3_000, 5_000, 10_000, 30_000, 60_000};

    private static final Pattern HOST = Pattern.compile("^[A-Za-z0-9.-]{1,253}$");
    private static final Pattern PATH = Pattern.compile("^[A-Za-z0-9._~/-]{0,200}$");

    /**
     * The RTSP URL for a camera, or null if a field cannot be put in one.
     * Android's RTSP client splits the login out of the URL verbatim (it
     * never percent-decodes), so the login goes in as is: a username may not
     * hold ':', '@' or '/', a password not '@' or '/'.
     */
    static String rtspUrl(String host, int port, String username, String password, String path) {
        if (host == null || !HOST.matcher(host).matches()) return null;
        if (port < 1 || port > 65535) return null;
        if (path == null) path = "";
        if (path.startsWith("/")) path = path.substring(1);
        if (!PATH.matcher(path).matches()) return null;
        String login = "";
        if (username != null && !username.isEmpty()) {
            if (!loginSafe(username, ":@/")) return null;
            if (password != null && !loginSafe(password, "@/")) return null;
            login = username + (password == null || password.isEmpty() ? "" : ":" + password) + "@";
        }
        return "rtsp://" + login + host + ":" + port + "/" + path;
    }

    private static boolean loginSafe(String value, String forbidden) {
        for (char c : value.toCharArray()) {
            if (c < 0x21 || c > 0x7e || forbidden.indexOf(c) >= 0) return false;
        }
        return true;
    }

    /** The URL for logs: the login is never written anywhere. */
    static String redact(String url) {
        if (url == null) return "none";
        return url.replaceFirst("^(rtsps?://)[^@/]*@", "$1***@");
    }

    /** Play only with a camera, a window showing it, and the screen lit and not under the slideshow. */
    static boolean shouldPlay(boolean hasCamera, boolean windowShowing, boolean dark, boolean slideshow) {
        return hasCamera && windowShowing && !dark && !slideshow;
    }

    /** How long to wait after `failures` failed attempts in a row (1 or more). */
    static long retryDelayMs(int failures) {
        int i = Math.max(0, Math.min(failures, RETRY_MS.length) - 1);
        return RETRY_MS[i];
    }

    private static final Pattern RECT = Pattern.compile(
            "\"(x|y|width|height)\"\\s*:\\s*(-?\\d{1,5})");

    /**
     * The page's window as {x, y, width, height} in page pixels, from its JSON
     * (see frame-web bridge setCameraRect); null for "" (hidden) or anything odd.
     */
    static int[] parseRect(String json) {
        if (json == null || json.trim().isEmpty()) return null;
        int[] rect = {-1, -1, -1, -1};
        Matcher m = RECT.matcher(json);
        while (m.find()) {
            int value = Integer.parseInt(m.group(2));
            switch (m.group(1)) {
                case "x": rect[0] = value; break;
                case "y": rect[1] = value; break;
                case "width": rect[2] = value; break;
                default: rect[3] = value; break;
            }
        }
        if (rect[0] < 0 || rect[1] < 0 || rect[2] <= 0 || rect[3] <= 0) return null;
        if (rect[0] + rect[2] > 1920 || rect[1] + rect[3] > 1080) return null;
        return rect;
    }

    /**
     * Where the video goes in a window (both in screen pixels): as large as
     * fits, its own shape kept, centred. Before the video's size is known it
     * fills the window.
     */
    static int[] fit(int[] window, int videoWidth, int videoHeight) {
        if (videoWidth <= 0 || videoHeight <= 0) return window.clone();
        int w = window[2];
        int h = (int) Math.round((double) w * videoHeight / videoWidth);
        if (h > window[3]) {
            h = window[3];
            w = (int) Math.round((double) h * videoWidth / videoHeight);
        }
        return new int[] {window[0] + (window[2] - w) / 2, window[1] + (window[3] - h) / 2, w, h};
    }

    /** A page rect scaled to the screen (the page is laid out at 1920 wide). */
    static int[] toScreen(int[] rect, int screenWidth) {
        double s = screenWidth > 0 ? screenWidth / 1920.0 : 1;
        return new int[] {
            (int) Math.round(rect[0] * s), (int) Math.round(rect[1] * s),
            (int) Math.round(rect[2] * s), (int) Math.round(rect[3] * s),
        };
    }
}
