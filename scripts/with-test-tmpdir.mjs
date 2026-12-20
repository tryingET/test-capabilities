import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import path from "node:path";

// Own only this run's subtree: siblings may belong to another test run or user.
const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("usage: node scripts/with-test-tmpdir.mjs COMMAND [ARG...]");

// node:test has no bound of its own: a test that waits for a fact that never comes would hold the
// gate forever. Bound every test and test file unless the caller chose a value. This is a hang
// detector that reports "test timed out"; it never decides a product verdict.
const TEST_TIMEOUT_MS = 300_000;
const testFlag = args.indexOf("--test");
if (testFlag >= 0 && !args.some((arg) => arg.startsWith("--test-timeout"))) {
  args.splice(testFlag + 1, 0, `--test-timeout=${TEST_TIMEOUT_MS}`);
}
// A leaked handle keeps a test process alive after every test has reported, where no per-test
// bound applies (AK11249: 15 hours). Bound the whole command too; a hang then is a failure.
const WALL_TIMEOUT_NAME = "TEST_CAPABILITIES_TEST_WALL_TIMEOUT_MS";
const wallTimeoutMs = Number(process.env[WALL_TIMEOUT_NAME] ?? 1_800_000);
if (!Number.isSafeInteger(wallTimeoutMs) || wallTimeoutMs <= 0 || wallTimeoutMs > 2_147_483_647) {
  throw new Error(
    `${WALL_TIMEOUT_NAME} must be an integer number of milliseconds from 1 to 2147483647`,
  );
}
const KILL_GRACE_MS = 5_000;
const dir = mkdtempSync(path.join(path.resolve(tmpdir()), "tc-"));
try {
  const group = process.platform !== "win32";
  const child = spawn(command, args, {
    env: { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir },
    stdio: "inherit",
    detached: group,
  });
  // Terminal Ctrl-C reaches us, not the detached test group. Forward it to
  // the runner AND its workers before removing their shared temporary root.
  let interrupted;
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      interrupted ??= signal;
      if (!child.pid) return;
      try {
        process.kill(group ? -child.pid : child.pid, signal);
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    });
  }
  const signalGroup = (signal) => {
    try {
      process.kill(group ? -child.pid : child.pid, signal);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  };
  let hung = false;
  let grace;
  const wall = setTimeout(() => {
    hung = true;
    console.error(`with-test-tmpdir: no exit after ${wallTimeoutMs} ms; ending the process group`);
    signalGroup("SIGTERM");
    grace = setTimeout(() => signalGroup("SIGKILL"), KILL_GRACE_MS);
  }, wallTimeoutMs);
  const [code, signal] = await once(child, "exit");
  clearTimeout(wall);
  if (hung) {
    // the command is gone; its descendants may have ignored SIGTERM and still hold the directory
    clearTimeout(grace);
    signalGroup("SIGKILL");
  }
  const reason = interrupted ?? signal;
  process.exitCode = hung ? 124 : reason ? 128 + constants.signals[reason] : code;
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
