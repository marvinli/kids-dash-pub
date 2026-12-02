/**
 * A camera file's fields, checked. The login goes into the RTSP URL as is
 * (Android does not decode it; CameraPolicy.rtspUrl), so characters that
 * would break it are refused here, before anything reaches the frame.
 */
export function cameraConfig(text) {
  const c = JSON.parse(text);
  const out = {
    host: String(c.host ?? ""),
    port: c.port === undefined ? 554 : Number(c.port),
    username: c.username === undefined ? "" : String(c.username),
    password: c.password === undefined ? "" : String(c.password),
    path: String(c.path ?? "").replace(/^\//, ""),
  };
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(out.host)) throw new Error("camera: bad host");
  if (!Number.isInteger(out.port) || out.port < 1 || out.port > 65535) {
    throw new Error("camera: bad port");
  }
  if (!/^[A-Za-z0-9._~/-]{0,200}$/.test(out.path)) throw new Error("camera: bad path");
  const printable = /^[\x21-\x7e]*$/;
  if (!printable.test(out.username) || /[:@/]/.test(out.username)) {
    throw new Error("camera: the username may not hold spaces, ':', '@' or '/'");
  }
  if (!printable.test(out.password) || /[@/]/.test(out.password)) {
    throw new Error("camera: the password may not hold spaces, '@' or '/'");
  }
  return out;
}
