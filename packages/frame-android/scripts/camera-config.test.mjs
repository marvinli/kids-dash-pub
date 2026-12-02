import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { cameraConfig } from "./camera-config.mjs";

test("a camera file keeps the login as is, with defaults for the rest", () => {
  assert.deepEqual(
    cameraConfig(
      JSON.stringify({
        host: "192.0.2.10",
        username: "admin",
        password: "a!5x%b",
        path: "/Preview_01_sub",
        extra: "dropped",
      }),
    ),
    {
      host: "192.0.2.10",
      port: 554,
      username: "admin",
      password: "a!5x%b",
      path: "Preview_01_sub",
    },
  );
  assert.deepEqual(cameraConfig('{"host":"cam.local","port":8554}'), {
    host: "cam.local",
    port: 8554,
    username: "",
    password: "",
    path: "",
  });
});

test("a camera file the frame could not use is refused before it is sent", () => {
  const bad = (fields, message) =>
    assert.throws(() => cameraConfig(JSON.stringify({ host: "192.0.2.10", ...fields })), message);
  bad({ host: "evil/host" }, /bad host/);
  bad({ port: 0 }, /bad port/);
  bad({ port: "x" }, /bad port/);
  bad({ path: "a?b" }, /bad path/);
  bad({ username: "a:b" }, /username/);
  bad({ username: "a b" }, /username/);
  bad({ password: "p@ss" }, /password/);
  bad({ password: "p/ss" }, /password/);
});

for (const command of ["camera", "camera-remove"]) {
  test(`${command} refuses to contact a device without an explicit FRAME_ADB`, () => {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("./frame.mjs", import.meta.url)), command],
      { env: { ...process.env, FRAME_ADB: "" }, encoding: "utf8" },
    );
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Set FRAME_ADB/);
  });
}
