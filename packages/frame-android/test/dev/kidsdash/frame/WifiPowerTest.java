package dev.kidsdash.frame;

/** Plain-JVM tests: `node build.mjs --test`. */
public final class WifiPowerTest {
    private static int passed;

    public static void main(String[] args) {
        check("power saving on needs a reload", WifiPower.needsReload("Y\n"));
        check("already off", !WifiPower.needsReload("N\n"));
        check("no driver or no root: leave it", !WifiPower.needsReload("cat: No such file or directory"));
        check("nothing read", !WifiPower.needsReload(null) && !WifiPower.needsReload(""));

        check("bus at another speed needs a reload", WifiPower.clockWrong("25000000\n"));
        check("bus already right", !WifiPower.clockWrong(WifiPower.SDIO_HZ + "\n"));
        check("clock unreadable: leave it", !WifiPower.clockWrong(null) && !WifiPower.clockWrong("")
                && !WifiPower.clockWrong("cat: " + WifiPower.SDIO_CLOCK + ": No such file or directory\n"));

        check("reloaded without power saving", WifiPower.reloaded("N\n"));
        check("reload fell back to defaults", !WifiPower.reloaded("Y\n"));
        check("driver missing after reload",
                !WifiPower.reloaded("insmod: failed\ncat: " + WifiPower.PS_PARAM + ": No such file or directory\n"));

        check("driver loaded after a reload, either setting",
                WifiPower.driverLoaded("N\n") && WifiPower.driverLoaded("Y\n"));
        check("driver missing or no output", !WifiPower.driverLoaded(null)
                && !WifiPower.driverLoaded("cat: " + WifiPower.PS_PARAM + ": No such file or directory\n"));

        String script = WifiPower.reloadScript();
        check("asks for power saving off", script.contains("ps_on=0"));
        check("Wi-Fi comes back on whatever happened",
                script.indexOf("svc wifi enable") > script.lastIndexOf("fi;"));
        check("reports the result last", script.trim().endsWith("cat " + WifiPower.PS_PARAM));
        check("runs the bus at 12.5 MHz", WifiPower.SDIO_HZ == 12_500_000L);
        int clock = script.indexOf("echo 12500000 > " + WifiPower.SDIO_CLOCK);
        check("slows the bus after the driver loads, before Wi-Fi is back",
                clock > script.lastIndexOf("fi;") && clock < script.indexOf("svc wifi enable"));

        check("never remounts debugfs over Android's (that blanks the WebView)",
                script.contains("[ -e " + WifiPower.SDIO_CLOCK + " ] || mount")
                        && !script.contains("mount -t debugfs none"));
        check("debugfs left open as Android had it",
                script.indexOf("chmod 755 /sys/kernel/debug") < clock);

        check("driver swap runs in the background, waited on for a bounded time",
                script.contains(") & p=$!") && script.contains("[ $i -lt " + WifiPower.DRIVER_SWAP_MAX_S + " ]")
                        && script.indexOf("kill -0 $p") < script.indexOf("svc wifi enable"));
        check("a hung rmmod still ends with Wi-Fi switched on", hungRmmodStillEnables());
        check("a healthy swap reloads with power saving off", healthySwapReloads());

        check("checks the real debugfs", WifiPower.DEBUGFS.equals("/sys/kernel/debug"));
        try {
            java.io.File dir = java.nio.file.Files.createTempDirectory("debugfs").toFile();
            check("open debugfs is left alone", !WifiPower.debugfsClosed(dir));
            check("can close the test directory", dir.setExecutable(false, false));
            check("debugfs the app cannot enter is closed", WifiPower.debugfsClosed(dir));
            dir.setExecutable(true, false);
            check("no debugfs: nothing to reopen", !WifiPower.debugfsClosed(new java.io.File(dir, "missing")));
            dir.delete();
        } catch (java.io.IOException e) {
            throw new AssertionError(e);
        }

        System.out.println("WifiPowerTest: " + passed + " passed");
    }

    /**
     * Runs the real script under sh with stand-ins for svc, rmmod and insmod
     * that record their calls. rmmod hangs, as it did on a wedged chip.
     */
    private static boolean hungRmmodStillEnables() {
        String calls = runScript("sleep 600");
        return calls.contains("svc wifi disable") && calls.contains("rmmod")
                && calls.endsWith("svc wifi enable\n") && !calls.contains("insmod");
    }

    private static boolean healthySwapReloads() {
        String calls = runScript("exit 0");
        return calls.contains("insmod " + WifiPower.MODULE + " ps_on=0") && calls.endsWith("svc wifi enable\n");
    }

    /** The recorded calls, or "" if the script took more than 15 s. */
    private static String runScript(String rmmodBody) {
        try {
            java.nio.file.Path bin = java.nio.file.Files.createTempDirectory("wifi-bin");
            java.nio.file.Path log = bin.resolve("calls.log");
            stub(bin, "svc", "echo \"svc $*\" >> " + log);
            stub(bin, "rmmod", "echo rmmod >> " + log + "; " + rmmodBody);
            stub(bin, "insmod", "echo \"insmod $*\" >> " + log);
            stub(bin, "mount", "exit 0");
            stub(bin, "chmod", "exit 0");
            // `sleep 3` and `sleep 1` in the script are real: about 6 s.
            ProcessBuilder pb = new ProcessBuilder("sh", "-c", WifiPower.reloadScript(2));
            pb.environment().put("PATH", bin + ":" + System.getenv("PATH"));
            pb.redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD);
            Process p = pb.start();
            boolean done = p.waitFor(15, java.util.concurrent.TimeUnit.SECONDS);
            if (!done) p.destroyForcibly();
            String calls = java.nio.file.Files.exists(log) ? java.nio.file.Files.readString(log) : "";
            // The hung stand-in rmmod is left running; end it.
            new ProcessBuilder("pkill", "-f", bin.toString()).start().waitFor();
            return done ? calls : "";
        } catch (java.io.IOException e) {
            throw new AssertionError(e);
        } catch (InterruptedException e) {
            throw new AssertionError(e);
        }
    }

    private static void stub(java.nio.file.Path bin, String name, String body) throws java.io.IOException {
        java.nio.file.Path f = bin.resolve(name);
        java.nio.file.Files.writeString(f, "#!/bin/sh\n" + body + "\n");
        if (!f.toFile().setExecutable(true)) throw new java.io.IOException("chmod " + f);
    }

    private static void check(String what, boolean ok) {
        if (!ok) throw new AssertionError(what);
        passed++;
    }
}
