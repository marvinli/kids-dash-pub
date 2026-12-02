import { html, type Raw } from "../html";
import { paletteStyle } from "../theme";

/**
 * What the shell says about the camera this frame plays (setCamera):
 * `none` (no camera set up on this frame, or a shell without cameras),
 * `connecting`, `live` (video is showing over the window) or `error` (it
 * keeps retrying).
 */
export type CameraState = "none" | "connecting" | "live" | "error";
export const CAMERA_STATES: readonly CameraState[] = ["none", "connecting", "live", "error"];

const MESSAGES: Record<CameraState, string> = {
  none: "No camera on this frame",
  connecting: "Connecting…",
  live: "",
  error: "Can't reach the camera. Trying again…",
};

/**
 * A Today column showing a live camera. The page has no network: the shell
 * plays the feed in a native view laid exactly over `[data-camera-window]`
 * (App reports where it is). Under the video, the window shows what the
 * shell last said, so a dropped feed explains itself.
 */
export function cameraColumn(title: string, state: CameraState): Raw {
  return html`<section class="card kid-column camera-column" style="${paletteStyle("purple")}">
    <div class="kid-name-row">
      ${cameraIcon()}
      <h2>${title}</h2>
      ${state === "live" ? html`<span class="camera-live">LIVE</span>` : ""}
    </div>
    <div class="camera-window" data-camera-window>
      <p class="camera-message" data-camera-message>${MESSAGES[state]}</p>
    </div>
  </section>`;
}

/** Updates a rendered camera column in place (no re-render of Today). */
export function showCameraState(root: ParentNode, state: CameraState): void {
  for (const el of root.querySelectorAll<HTMLElement>("[data-camera-message]")) {
    el.textContent = MESSAGES[state];
  }
  for (const row of root.querySelectorAll<HTMLElement>(".camera-column .kid-name-row")) {
    const live = row.querySelector(".camera-live");
    if (state === "live" && !live) {
      row.insertAdjacentHTML("beforeend", '<span class="camera-live">LIVE</span>');
    } else if (state !== "live") {
      live?.remove();
    }
  }
}

function cameraIcon(): Raw {
  return html`<svg class="camera-icon" width="84" height="84" viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="40" fill="#fff"/><rect x="16" y="28" width="38" height="30" rx="8" fill="#b9a6f0" stroke="#564a72" stroke-width="4"/><path d="M54 37l14-8v26l-14-8z" fill="#b9a6f0" stroke="#564a72" stroke-width="4" stroke-linejoin="round"/><circle cx="26" cy="37" r="3.5" fill="#ff7a9a"/></svg>`;
}
