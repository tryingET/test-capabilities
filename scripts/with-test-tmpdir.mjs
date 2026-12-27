import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Own only this run's subtree: siblings may belong to another test run or user.
const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("usage: node scripts/with-test-tmpdir.mjs COMMAND [ARG...]");

// node:test has no bound of its own: a test that waits for a fact that never comes would hold the
// gate forever. Pass one unless the caller chose a value. What it bounds depends on the Node
// version: on Node 22 (CI, .nvmrc) each test FILE as a whole, not each test; on Node 26 each
// test at the top level or directly in a suite (a parent's subtests together), neither suites nor
// files, so there the wall bound below is the only bound of a file. It is a hang detector that reports "test timed out"; it
// never decides a product verdict.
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
  let child;
  // Without process groups (Windows) only the direct child is signalled, not its descendants.
  const signalGroup = (signal) => {
    try {
      process.kill(group ? -child.pid : child.pid, signal);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  };
  // A throw inside a timer callback or a signal handler would be an uncaught exception that skips
  // the finally below and leaves the directory behind: report it, end the direct child, remove
  // the directory here and exit with the given code (124 marks a hang).
  const signalGroupOrGiveUp = (signal, exitCode = 124) => {
    try {
      signalGroup(signal);
    } catch (error) {
      console.error(`with-test-tmpdir: could not end the process group: ${error.message}`);
      try {
        child.kill("SIGKILL"); // the direct child at least
      } catch {}
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      } finally {
        process.exit(exitCode);
      }
    }
  };
  // Terminal Ctrl-C reaches us, not the detached test group. Forward it to
  // the runner AND its workers before removing their shared temporary root.
  // The handlers exist before the command does: a signal that arrived between the two would
  // otherwise end this process by default, with the directory and the command left behind.
  let interrupted;
  const forward = (signal) => {
    // the exit code matches the interrupted path at the end of this file
    if (child?.pid) signalGroupOrGiveUp(signal, 128 + constants.signals[interrupted]);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      interrupted ??= signal;
      forward(signal);
    });
  }
  // The command can end while processes it started live on: on Node 22 the runner cancels a hung
  // test file and exits, and the file's child script and fixture server stay (AK11344). Ask what
  // is left to end, force it after the grace, and keep the command's own exit code. Only the
  // command's process group is reached, not a descendant that started its own.
  const endLeftovers = async (exitCode) => {
    if (!group) return; // the pid is free again: a signal could reach an unrelated process
    const left = () => {
      try {
        process.kill(-child.pid, 0);
        return true;
      } catch (error) {
        return error.code !== "ESRCH";
      }
    };
    if (!left()) return;
    console.error("with-test-tmpdir: the command left processes behind; ending them");
    signalGroupOrGiveUp("SIGTERM", exitCode);
    const deadline = performance.now() + KILL_GRACE_MS;
    while (left() && performance.now() < deadline) await delay(20);
    if (left()) signalGroupOrGiveUp("SIGKILL", exitCode);
  };
  child = spawn(command, args, {
    env: { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir },
    stdio: "inherit",
    detached: group,
  });
  if (interrupted) forward(interrupted); // it arrived before there was a command to tell
  let hung = false;
  let grace;
  const wall = setTimeout(() => {
    hung = true;
    console.error(`with-test-tmpdir: no exit after ${wallTimeoutMs} ms; ending the process group`);
    signalGroupOrGiveUp("SIGTERM");
    grace = setTimeout(() => signalGroupOrGiveUp("SIGKILL"), KILL_GRACE_MS);
  }, wallTimeoutMs);
  const [code, signal] = await once(child, "exit");
  clearTimeout(wall);
  clearTimeout(grace);
  const reason = interrupted ?? signal;
  process.exitCode = hung ? 124 : reason ? 128 + constants.signals[reason] : code;
  // Descendants that are still there also still hold the directory removed below.
  await endLeftovers(process.exitCode);
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
