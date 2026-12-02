package dev.kidsdash.frame;

import java.util.Arrays;

/** Plain-JVM tests: `node build.mjs --test`. */
public final class CameraPolicyTest {
    private static int passed;

    public static void main(String[] args) {
        check("builds the URL with the login as is (Android never decodes it)",
                "rtsp://admin:a!5x%b@192.0.2.10:554/Preview_01_sub".equals(
                        CameraPolicy.rtspUrl("192.0.2.10", 554, "admin", "a!5x%b", "/Preview_01_sub")));
        check("no login, no path",
                "rtsp://cam.local:8554/".equals(CameraPolicy.rtspUrl("cam.local", 8554, null, null, null)));
        check("a username without a password",
                "rtsp://viewer@192.0.2.10:554/x".equals(CameraPolicy.rtspUrl("192.0.2.10", 554, "viewer", "", "x")));
        check("a password with a colon is fine",
                CameraPolicy.rtspUrl("192.0.2.10", 554, "u", "p:w", "x") != null);
        check("refuses a password the RTSP client would misread",
                CameraPolicy.rtspUrl("192.0.2.10", 554, "u", "p@ss", "x") == null
                        && CameraPolicy.rtspUrl("192.0.2.10", 554, "u", "p/ss", "x") == null
                        && CameraPolicy.rtspUrl("192.0.2.10", 554, "u", "p ss", "x") == null);
        check("refuses a username with a colon",
                CameraPolicy.rtspUrl("192.0.2.10", 554, "u:x", "p", "x") == null);
        check("refuses odd hosts, ports and paths",
                CameraPolicy.rtspUrl("evil/host", 554, null, null, "x") == null
                        && CameraPolicy.rtspUrl(null, 554, null, null, "x") == null
                        && CameraPolicy.rtspUrl("192.0.2.10", 0, null, null, "x") == null
                        && CameraPolicy.rtspUrl("192.0.2.10", 70000, null, null, "x") == null
                        && CameraPolicy.rtspUrl("192.0.2.10", 554, null, null, "a?b") == null);

        check("redacts the login for logs",
                "rtsp://***@192.0.2.10:554/x".equals(CameraPolicy.redact("rtsp://admin:secret@192.0.2.10:554/x")));
        check("leaves a URL without a login",
                "rtsp://192.0.2.10:554/x".equals(CameraPolicy.redact("rtsp://192.0.2.10:554/x")));
        check("redacts nothing to none", "none".equals(CameraPolicy.redact(null)));

        check("plays with a camera, a window, lit and no slideshow",
                CameraPolicy.shouldPlay(true, true, false, false));
        check("not without a camera", !CameraPolicy.shouldPlay(false, true, false, false));
        check("not with the window hidden", !CameraPolicy.shouldPlay(true, false, false, false));
        check("not in the dark", !CameraPolicy.shouldPlay(true, true, true, false));
        check("not under the slideshow", !CameraPolicy.shouldPlay(true, true, false, true));

        check("backs off, then holds at a minute",
                CameraPolicy.retryDelayMs(1) == 3_000 && CameraPolicy.retryDelayMs(2) == 5_000
                        && CameraPolicy.retryDelayMs(5) == 60_000 && CameraPolicy.retryDelayMs(50) == 60_000
                        && CameraPolicy.retryDelayMs(0) == 3_000);

        check("reads the page's rect",
                Arrays.equals(new int[] {1200, 330, 560, 520},
                        CameraPolicy.parseRect("{\"x\":1200,\"y\":330,\"width\":560,\"height\":520}")));
        check("hidden is null", CameraPolicy.parseRect("") == null && CameraPolicy.parseRect(null) == null);
        check("refuses incomplete or off-screen rects",
                CameraPolicy.parseRect("{\"x\":1}") == null
                        && CameraPolicy.parseRect("{\"x\":1800,\"y\":0,\"width\":200,\"height\":10}") == null
                        && CameraPolicy.parseRect("{\"x\":-5,\"y\":0,\"width\":20,\"height\":10}") == null
                        && CameraPolicy.parseRect("{\"x\":0,\"y\":0,\"width\":0,\"height\":10}") == null);

        int[] window = {100, 200, 560, 520};
        check("a 4:3 picture fills the width, centred",
                Arrays.equals(new int[] {100, 250, 560, 420}, CameraPolicy.fit(window, 640, 480)));
        check("a tall picture fills the height, centred",
                Arrays.equals(new int[] {250, 200, 260, 520}, CameraPolicy.fit(window, 480, 960)));
        check("fills the window before the size is known",
                Arrays.equals(window, CameraPolicy.fit(window, 0, 0)));
        check("scales page pixels to the screen",
                Arrays.equals(new int[] {50, 100, 280, 260}, CameraPolicy.toScreen(window, 960))
                        && Arrays.equals(window, CameraPolicy.toScreen(window, 1920))
                        && Arrays.equals(window, CameraPolicy.toScreen(window, 0)));
        System.out.println("CameraPolicyTest: " + passed + " passed");
    }

    private static void check(String name, boolean ok) {
        if (!ok) throw new AssertionError(name);
        passed++;
    }
}
