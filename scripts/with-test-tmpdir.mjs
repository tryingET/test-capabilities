import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import path from "node:path";

// Own only this run's subtree: siblings may belong to another test run or user.
const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("usage: node scripts/with-test-tmpdir.mjs COMMAND [ARG...]");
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
  const [code, signal] = await once(child, "exit");
  const reason = interrupted ?? signal;
  process.exitCode = reason ? 128 + constants.signals[reason] : code;
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
