package dev.kidsdash.frame;

import android.content.Context;
import android.media.MediaPlayer;
import android.os.Handler;
import android.util.Log;
import android.view.Gravity;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.widget.FrameLayout;

/**
 * The live camera a Today column shows: the frame's own RTSP camera, played
 * by Android's MediaPlayer (hardware H.264) into a SurfaceView laid over the
 * page's camera window. The page never touches the video; it reports where
 * the window is (setRect) and is told the state ("none", "connecting",
 * "live", "error"). Muted. A failure, or no picture within
 * CameraPolicy.STALL_MS, releases the player and tries again with backoff.
 *
 * The SurfaceView sits above the whole window (media overlay), so it is
 * taken away whenever anything should cover the page: a sheet (the page
 * clears the rect), sleep or the slideshow (setBlocked). Main thread only.
 */
final class CameraFeed implements SurfaceHolder.Callback {
    private static final String TAG = "KidsDash";

    interface Listener {
        void onCameraState(String state);
    }

    private final Handler handler;
    private final Listener listener;
    private final SurfaceView view;
    private String url;
    /** The page's window in page pixels; null while it is not showing. */
    private int[] rect;
    private boolean blocked;
    private boolean surfaceReady;
    private MediaPlayer player;
    private int videoWidth;
    private int videoHeight;
    private int failures;
    private String state = "none";

    private final Runnable retry = this::update;
    private final Runnable stall = () -> fail("no picture after " + CameraPolicy.STALL_MS / 1000 + " s");

    CameraFeed(Context context, Handler handler, Listener listener) {
        this.handler = handler;
        this.listener = listener;
        view = new SurfaceView(context);
        view.setZOrderMediaOverlay(true);
        view.getHolder().addCallback(this);
        view.setVisibility(View.GONE);
    }

    View view() {
        return view;
    }

    /** The camera's RTSP URL (with its login), or null for none on this frame. */
    void setUrl(String url) {
        this.url = url;
        Log.i(TAG, "Camera: " + CameraPolicy.redact(url));
        stopPlayer();
        failures = 0;
        update();
    }

    void setRect(int[] pageRect) {
        rect = pageRect;
        update();
    }

    /** Asleep, or the slideshow is up: nothing may show over them. */
    void setBlocked(boolean blocked) {
        if (this.blocked == blocked) return;
        this.blocked = blocked;
        update();
    }

    /** Tells the listener the current state again (a freshly loaded page). */
    void announce() {
        listener.onCameraState(state);
    }

    void release() {
        handler.removeCallbacks(retry);
        stopPlayer();
    }

    private void update() {
        handler.removeCallbacks(retry);
        boolean play = CameraPolicy.shouldPlay(url != null, rect != null, blocked, false);
        if (!play) {
            stopPlayer();
            view.setVisibility(View.GONE);
            setState(url == null ? "none" : state.equals("error") ? "error" : "connecting");
            return;
        }
        place();
        if (view.getVisibility() != View.VISIBLE) {
            view.setVisibility(View.VISIBLE); // surfaceCreated starts the player
            return;
        }
        if (surfaceReady && player == null) startPlayer();
    }

    /** Lays the view over the window, fitted to the video's shape once known. */
    private void place() {
        View parent = (View) view.getParent();
        int width = parent == null || parent.getWidth() == 0 ? 1920 : parent.getWidth();
        int[] screen = CameraPolicy.fit(CameraPolicy.toScreen(rect, width), videoWidth, videoHeight);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(screen[2], screen[3], Gravity.TOP | Gravity.START);
        lp.leftMargin = screen[0];
        lp.topMargin = screen[1];
        view.setLayoutParams(lp);
    }

    private void startPlayer() {
        if (failures == 0 && !state.equals("live")) setState("connecting");
        MediaPlayer mp = new MediaPlayer();
        player = mp;
        try {
            mp.setVolume(0f, 0f);
            mp.setScreenOnWhilePlaying(false);
            mp.setOnPreparedListener(MediaPlayer::start);
            mp.setOnInfoListener((p, what, extra) -> {
                if (what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START && p == player) {
                    handler.removeCallbacks(stall);
                    failures = 0;
                    Log.i(TAG, "Camera: live (" + videoWidth + "x" + videoHeight + ")");
                    setState("live");
                }
                return false;
            });
            mp.setOnVideoSizeChangedListener((p, w, h) -> {
                if (p != player || w <= 0 || h <= 0) return;
                videoWidth = w;
                videoHeight = h;
                if (rect != null) place();
            });
            mp.setOnErrorListener((p, what, extra) -> {
                if (p == player) fail("error " + what + "/" + extra);
                return true;
            });
            mp.setOnCompletionListener(p -> {
                if (p == player) fail("stream ended");
            });
            // The URL as is: Android's RTSP client takes the login from it verbatim.
            mp.setDataSource(url);
            mp.setDisplay(view.getHolder());
            mp.prepareAsync();
            handler.postDelayed(stall, CameraPolicy.STALL_MS);
        } catch (Exception e) {
            fail(e.getClass().getSimpleName());
        }
    }

    private void fail(String why) {
        failures++;
        long wait = CameraPolicy.retryDelayMs(failures);
        Log.w(TAG, "Camera: " + why + " (" + CameraPolicy.redact(url) + "); retry in " + wait / 1000 + " s");
        stopPlayer();
        setState("error");
        handler.postDelayed(retry, wait);
    }

    private void stopPlayer() {
        handler.removeCallbacks(stall);
        MediaPlayer mp = player;
        player = null;
        if (mp == null) return;
        try {
            mp.reset();
        } catch (IllegalStateException ignored) {
            // released mid-prepare; release() below still frees it
        }
        mp.release();
    }

    private void setState(String next) {
        if (next.equals(state)) return;
        state = next;
        listener.onCameraState(next);
    }

    @Override
    public void surfaceCreated(SurfaceHolder holder) {
        surfaceReady = true;
        update();
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {}

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        surfaceReady = false;
        stopPlayer();
    }
}
