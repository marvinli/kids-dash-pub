# Frameo 159K: SD card ADB setup

This guide describes initial authenticated Wi-Fi ADB access on the Bigasuo
15.6-inch Frameo 159K used by kids-dash. A manufacturer SD maintenance path
executes a diagnostic script as root; a second, guarded script authorizes your
computer and starts the firmware's existing ADB daemon. The firmware already
includes `su`. Persistent ADB is a separate step after the first connection.

The frame must boot normally into Frameo. This procedure does not recover a
frame that cannot boot, install a replacement OS, or write bootloader headers.
Read the [device precautions](frameo.md#do-not) before starting. Use a frame
you own and a trusted LAN; keep TCP 5555 off the public Internet.

## Compatibility and tooling

The locally tested target is:

| Property | Value |
| --- | --- |
| Model | `159K` |
| Platform | `rk3326` |
| Android | `8.1.0`, API `27` |
| Android build | `RK3326_8.1_AY_FRAMEO_202605131837` |
| Build fingerprint | `rockchip/rk3326_evb/rk3326_evb:8.1.0/OC/183608:user/release-keys` |
| Frameo app | `1.32.18` (versionCode `80340`) |
| ADB authentication | `ro.adb.secure=1` |

Matching the model alone is insufficient. Check the app and firmware versions
in the frame's settings, then confirm the remaining properties with the probe
before enabling ADB. Stop on a mismatch rather than removing a guard.

The SD auto-run and APK-filename command-injection mechanism comes from
[dusty-du/frameo-159k-jailbreak-builder](https://github.com/dusty-du/frameo-159k-jailbreak-builder).
[Simopich/frameo-159k-adb-tools](https://github.com/Simopich/frameo-159k-adb-tools)
provides a diagnostic-first workflow and guarded authenticated ADB tooling.
Their reports cover other app/firmware versions. Review their source and
compatibility checks before building; their defaults are not a ready-made
package for the target above.

This repository contains the guide, not an SD package or builder. Use the
linked source projects for package construction. Building requires JDK 17 and
Android SDK build-tools; the Simopich builder also requires PowerShell 7.
Adapting a builder to the target above requires a diagnostic APK versionCode
above `80340` (the local test used `80341`) and enabler guards matching every
property in the table. Changing a versionCode alone does not establish
compatibility. Keep generated packages and signing material outside the
tracked source tree.

## 1. Prepare and run a diagnostic card

Use a backed-up SD card formatted FAT32 that the frame can read. The reference
frame has a full-size SD slot. Identify the physical card before formatting;
no raw disk or bootloader writes are needed for this procedure.

Build a diagnostic package first. It should only read identity, firmware,
authentication and root-execution information, and write its result to the
card. The expected layout is:

```text
SD root/
  Frameo_utilities/
    frameo_utilities.config
    <one specially named diagnostic APK>
  p_frameo_jb
```

The config contains `auto_run=action_update_version`. Preserve the generated
APK filename exactly: it carries the command-injection trigger. Treat it as
data, never paste it into a shell or interpolate it into a shell command.
Keep exactly one APK in `Frameo_utilities`, excluding macOS `._` sidecars.
The local diagnostic APK had no DEX code, used package `net.frameo.frame`,
and had a verified v1 signature from a local diagnostic signer.

Safely eject the card. With Frameo running and its Settings screen open,
insert it and wait for the maintenance task. Tap **Complete task** if shown,
then eject the card and inspect `frameo-159k-probe.txt` on your computer.
A green task or installation message alone does not establish success.

Require root execution (`uid=0`) and the exact target properties above in the
probe result. If there is no log or a mismatch, stop and inspect the package
and firmware. Keep probe logs private. Retire the diagnostic trigger before
preparing the ADB package.

## 2. Enable temporary authenticated ADB

Use the public key from the computer and ADB installation you will connect
from, normally `~/.android/adbkey.pub`. Preserve the existing key pair. Never
put the private `adbkey` on the card, use another person's key, or run ADB
under `sudo`.

Build a separate one-shot ADB package with the same utility layout and a
`frameo-159k-adb/adbkey.pub` file containing your public key. The enabler must:

- Require root execution, the exact firmware properties, and `ro.adb.secure=1`.
- Save existing authorized keys, their metadata, and ADB property/daemon state
  to the card before changing anything.
- Preserve all existing authorizations and add only your public key.
- Set `service.adb.tcp.port=5555`, restart `adbd`, and verify a listener while
  leaving authentication and persistent properties unchanged.
- Attempt rollback on failure, record the outcome, and block blind retries
  after an interrupted attempt.
- Retire the auto-run config after success and write a completion marker.

Insert the card with Frameo Settings open as above. Inspect
`frameo-159k-adb/result.txt` afterward. Require the listener/authentication
checks and completion marker; inspect any error or incomplete rollback before
another attempt. Do not clear a `started` marker merely to force a retry.

Keep the frame powered on and on the same Wi-Fi as your computer. Find its
current IP from settings or your router, then follow
[Connecting](frameo.md#connecting), including the macOS Terminal workaround:

```sh
export FRAME_ADB="<frame-ip>:5555"
adb connect "$FRAME_ADB"
adb -s "$FRAME_ADB" shell id
adb -s "$FRAME_ADB" shell su -c id
adb -s "$FRAME_ADB" shell getprop ro.adb.secure
```

Require an authorized connection, shell UID `2000`, root UID `0` via `su`,
and authentication value `1`. The temporary setup alone does not establish
access after reboot. Save the card's state directory privately: it includes
authorization files and device settings. Remove the card after verification.

## 3. Enable persistence through the existing firmware hook

With authenticated root-capable ADB working, record the original values of
`persist.adb.tcp.port`, `persist.internet.adb.enable`,
`service.adb.tcp.port`, and `ro.adb.secure`. Save a private backup and checksum
of `/data/misc/adb/adb_keys`, and record the current boot ID:

```sh
adb -s "$FRAME_ADB" shell cat /proc/sys/kernel/random/boot_id
```

Inspect `/init.rk30board.rc` through the existing connection. The tested
firmware has this rule:

```text
on property:persist.internet.adb.enable=1
    setprop service.adb.tcp.port 5555
    restart adbd
```

Only after verifying the exact firmware, authentication and this existing
rule, set the persistent properties through root ADB:

```sh
adb -s "$FRAME_ADB" shell su -c 'setprop persist.adb.tcp.port 5555'
adb -s "$FRAME_ADB" shell su -c 'setprop persist.internet.adb.enable 1'
```

The second property can disconnect ADB by invoking the vendor rule. Reconnect
and verify both persistent values, the active port (`5555`), authentication
(`1`) and unchanged authorized-key bytes. No init-file edits are needed.

When ready to test persistence, shut down through the frame's menu, disconnect
power, and boot it again without the SD card. Recheck its IP, reconnect, and
verify a changed boot ID, `sys.boot_completed=1`, both port properties `5555`,
the enable flag `1`, authentication `1`, and shell/root access. Record your own
result; a working connection before shutdown does not prove persistence.

## Recovery and normal use

Keep each attempt's baseline and results privately. Restore properties and
authorizations from that device's saved baseline if rollback is needed;
do not assume previous properties were empty or overwrite the key file with
another device's backup. Hardware rollback is not established by host tests.
Never invalidate eMMC bootloader headers to force recovery.

After successful setup, use [normal ADB access](frameo.md#connecting) and
continue with [installing the dashboard](../../README.md#11-install-the-frame).
The SD card is no longer needed. Do not rerun enablement or persistence scripts
for routine access. Preserve your authorized keys and a working
Terminal-started ADB server.
