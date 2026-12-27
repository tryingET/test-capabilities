import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { waitForFact } from "./helpers/wait-for-fact.mjs";

// Exercise the real test script in a tiny package: the probe is a test which
// deliberately never removes its directory. Keep harness state outside TMPDIR.
const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const probe = `
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
test('probe', async () => {
  mkdtempSync(join(tmpdir(), 'tc-probe-'));
  writeFileSync('ready', tmpdir());
  if (process.env.PROBE === 'failure') throw Error('intentional probe failure');
  if (process.env.PROBE === 'interrupt') await new Promise(resolve => setTimeout(resolve, 15000));
});
`;

for (const mode of ["success", "failure", "interrupt"]) {
  test(`npm test leaves its parent TMPDIR empty on ${mode}`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), "tc-harness-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const parent = path.join(root, "parent");
    mkdirSync(parent);
    mkdirSync(path.join(root, "tests"));
    symlinkSync(new URL("../scripts", import.meta.url), path.join(root, "scripts"), "dir");
    writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ scripts: { test: scripts.test, build: "node -e ''" } }),
    );
    writeFileSync(path.join(root, "tests/probe.test.mjs"), probe);

    const env = { ...process.env, TMPDIR: parent, PROBE: mode, NODE_DISABLE_COMPILE_CACHE: "1" };
    delete env.NODE_TEST_CONTEXT; // Start a new test runner, not another worker for this one.
    assert.deepEqual(readdirSync(parent), []);
    const child = spawn("npm", ["test"], {
      cwd: root,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => {
        output += chunk;
      });
    // Ctrl-C targets the terminal process group, not just the npm process.
    let interrupted = false;
    const ready = path.join(root, "ready");
    const timer =
      mode === "interrupt" &&
      setInterval(() => {
        if (!interrupted && existsSync(ready)) {
          process.kill(-child.pid, "SIGINT");
          interrupted = true;
        }
      }, 20);
    let code, signal;
    try {
      [code, signal] = await once(child, "close");
    } finally {
      if (timer) clearInterval(timer);
    }
    assert.ok(existsSync(ready), output);
    assert.deepEqual(readdirSync(parent), []);
    assert.equal(path.dirname(readFileSync(ready, "utf8")), parent);
    if (mode === "interrupt") {
      assert.ok(
        interrupted && (code === 130 || signal === "SIGINT"),
        `${code}/${signal}\n${output}`,
      );
    } else {
      assert.equal(code, mode === "failure" ? 1 : 0, output);
      if (mode === "failure") assert.match(output, /intentional probe failure/);
    }
  });
}

// The wrapper is also the gate's hang bound (AK11249: a gate run sat for 15 hours in one test
// file). node --test gets --test-timeout unless the caller chose one, and the whole command
// gets a wall-clock bound, because a leaked handle keeps a test process alive after every test
// has reported, where a bound on a test does not apply.
const wrapper = new URL("../scripts/with-test-tmpdir.mjs", import.meta.url).pathname;
for (const [given, forwarded] of [
  [["--test", "a.test.mjs"], "--test --test-timeout=300000 a.test.mjs"],
  [["--test", "--test-timeout=5", "a.test.mjs"], "--test --test-timeout=5 a.test.mjs"],
  [["--import", "steps.mjs", "a.feature"], "--import steps.mjs a.feature"],
]) {
  test(`wrapper forwards ${given.join(" ")} as ${forwarded}`, () => {
    const result = spawnSync(process.execPath, [wrapper, "/bin/echo", ...given], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), forwarded);
  });
}

const gone = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
};
// Preloaded into the wrapper, this refuses every signal to a process group. The command is not a
// node process, so nothing else is affected.
const refuseGroupSignal = `const kill = process.kill;
process.kill = (pid, signal) => {
  if (pid < 0) throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
  return kill.call(process, pid, signal);
};
`;

// Preloaded into the wrapper: its 300 ms bound expires as soon as PID_FILE has content.
const boundAfterStart = `import { readFileSync } from "node:fs";
const set = globalThis.setTimeout;
const started = () => {
  try {
    return readFileSync(process.env.PID_FILE, "utf8").endsWith("\\n");
  } catch {
    return false;
  }
};
globalThis.setTimeout = (fn, ms, ...rest) => {
  const bound = () => (started() ? fn() : set(bound, 5));
  return ms === 300 ? set(bound, 5) : set(fn, ms, ...rest);
};
`;

test("Given a command that never ends, When the wall-clock bound passes, Then the wrapper ends its process group, reports the hang and exits 124", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "tc-wall-"));
  const wrapped = path.join(root, "wrapped");
  mkdirSync(wrapped);
  const pidFile = path.join(root, "grandchild.pid"); // outside the directory the wrapper removes
  // the wrapper's 300 ms bound passes only once the grandchild runs, on a host of any speed
  const preload = path.join(root, "bound-after-start.mjs");
  writeFileSync(preload, boundAfterStart);
  let pid;
  try {
    // the command and a grandchild both idle; the grandchild survives a signal to the command
    // alone and then keeps the inherited output pipes open, so spawnSync would never return
    const tree = 'sleep 600 & echo "$!" > "$PID_FILE"; wait';
    const result = spawnSync(process.execPath, [wrapper, "/bin/sh", "-c", tree], {
      encoding: "utf8",
      env: {
        ...process.env,
        TMPDIR: wrapped,
        PID_FILE: pidFile,
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(preload).href}`,
        TEST_CAPABILITIES_TEST_WALL_TIMEOUT_MS: "300",
      },
      timeout: 30_000, // a surviving grandchild is a failure here, not a hang
      killSignal: "SIGKILL",
    });
    if (existsSync(pidFile)) pid = Number(readFileSync(pidFile, "utf8"));
    assert.equal(result.error, undefined, "a process of the group outlived the wrapper");
    assert.equal(result.status, 124, result.stderr);
    assert.match(result.stderr, /with-test-tmpdir: no exit after 300 ms; ending the process group/);
    assert.deepEqual(readdirSync(wrapped), []);
    assert.ok(Number.isSafeInteger(pid) && pid > 0, "the bound passed before the grandchild ran");
    // SIGTERM is delivered and the grandchild reaped asynchronously: wait for the fact
    for (let turn = 0; turn < 2000 && !gone(pid); turn += 1)
      await new Promise((resolve) => setTimeout(resolve, 5));
    assert.ok(gone(pid), `grandchild ${pid} outlived the wrapper`);
  } finally {
    if (Number.isSafeInteger(pid) && pid > 0 && !gone(pid)) process.kill(pid, "SIGKILL");
    rmSync(root, { recursive: true, force: true });
  }
});

test("Given a process group that cannot be signalled, When the wall-clock bound passes, Then the wrapper reports it, removes its directory and exits 124", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "tc-wall-"));
  const wrapped = path.join(root, "wrapped");
  mkdirSync(wrapped);
  const pidFile = path.join(root, "command.pid");
  // only the wrapper is a node process here, so only its group signal is refused
  const preload = path.join(root, "refuse-group-signal.mjs");
  writeFileSync(preload, refuseGroupSignal);
  try {
    const command = 'echo "$$" > "$PID_FILE"; exec sleep 600';
    const result = spawnSync(process.execPath, [wrapper, "/bin/sh", "-c", command], {
      encoding: "utf8",
      env: {
        ...process.env,
        TMPDIR: wrapped,
        PID_FILE: pidFile,
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(preload).href}`,
        TEST_CAPABILITIES_TEST_WALL_TIMEOUT_MS: "300",
      },
      timeout: 30_000,
      killSignal: "SIGKILL",
    });
    assert.equal(result.error, undefined, "the command outlived the wrapper");
    assert.equal(result.status, 124, result.stderr);
    assert.match(result.stderr, /with-test-tmpdir: no exit after 300 ms; ending the process group/);
    assert.match(result.stderr, /with-test-tmpdir: could not end the process group: kill EPERM/);
    assert.deepEqual(readdirSync(wrapped), []);
  } finally {
    // the pid is needed only to clean up after a failure, so its absence is not asserted
    const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0;
    if (Number.isSafeInteger(pid) && pid > 0 && !gone(pid)) process.kill(pid, "SIGKILL");
    rmSync(root, { recursive: true, force: true });
  }
});

// A throw inside a signal handler is an uncaught exception: the wrapper would exit 1, keep its
// directory and leave the command running (AK11340).
for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  test(`Given a process group that cannot be signalled, When the wrapper receives ${name}, Then it reports it, ends the command, removes its directory and exits 128 + the signal`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), "tc-signal-"));
    const wrapped = path.join(root, "wrapped");
    mkdirSync(wrapped);
    const pidFile = path.join(root, "command.pid");
    const stderrFile = path.join(root, "stderr");
    const preload = path.join(root, "refuse-group-signal.mjs");
    writeFileSync(preload, refuseGroupSignal);
    // Stderr goes to a file, not a pipe: a command that outlives the wrapper would hold a pipe
    // open, and the output would not be complete when the wrapper exits.
    const fd = openSync(stderrFile, "w");
    const command = 'echo "$$" > "$PID_FILE"; exec sleep 600';
    const child = spawn(process.execPath, [wrapper, "/bin/sh", "-c", command], {
      env: {
        ...process.env,
        TMPDIR: wrapped,
        PID_FILE: pidFile,
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(preload).href}`,
      },
      stdio: ["ignore", "ignore", fd],
    });
    closeSync(fd);
    const exit = once(child, "exit");
    let exited = false;
    const settle = () => {
      exited = true;
    };
    exit.then(settle, settle);
    // The newline shows that the shell finished writing the file.
    const commandPid = () => {
      const text = existsSync(pidFile) ? readFileSync(pidFile, "utf8") : "";
      return text.endsWith("\n") ? Number(text) : 0;
    };
    t.after(() => {
      if (!exited) child.kill("SIGKILL");
      const pid = commandPid();
      try {
        if (pid > 0 && !gone(pid)) process.kill(pid, "SIGKILL");
      } catch {}
      rmSync(root, { recursive: true, force: true });
    });
    // The wrapper installs its handlers before it starts the command, so the command's pid file
    // proves that they exist. Wait for that fact, not for a fixed time.
    while (!commandPid()) {
      assert.equal(
        exited,
        false,
        `the wrapper ended before the command started\n${readFileSync(stderrFile, "utf8")}`,
      );
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    child.kill(name);
    const [code, signal] = await exit;
    const stderr = readFileSync(stderrFile, "utf8");
    assert.equal(code, 128 + os.constants.signals[name], `${code}/${signal}\n${stderr}`);
    assert.match(stderr, /with-test-tmpdir: could not end the process group: kill EPERM/);
    assert.deepEqual(readdirSync(wrapped), []);
    // SIGKILL is delivered and the command reaped asynchronously: wait for the fact. The cap is
    // a miss detector: on Node 22 the runner's own bound ends the file without running t.after.
    const pid = commandPid();
    for (let turn = 0; turn < 2000 && !gone(pid); turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(gone(pid), `command ${pid} outlived the wrapper`);
  });
}

// The command itself ends here; what it started does not. Output goes to files: a survivor would
// hold a pipe open and turn the failure into a hang (AK11344).
for (const [name, trap, exit] of [
  ["ends on request", "", 0],
  ["ends on request, after a failed command", "", 7],
  ["ignores SIGTERM", "trap '' TERM; ", 7],
]) {
  test(`Given a command that exits ${exit} and leaves a process that ${name}, When the wrapper ends, Then that process is gone, its directory is removed and the exit code is the command's`, async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), "tc-left-"));
    const wrapped = path.join(root, "wrapped");
    mkdirSync(wrapped);
    const pidFile = path.join(root, "leftover.pid");
    const stderrFile = path.join(root, "stderr");
    const leftover = () => {
      const text = existsSync(pidFile) ? readFileSync(pidFile, "utf8") : "";
      return text.endsWith("\n") ? Number(text) : 0;
    };
    t.after(() => {
      const pid = leftover();
      if (pid > 0 && !gone(pid)) process.kill(pid, "SIGKILL");
      rmSync(root, { recursive: true, force: true });
    });
    // the leftover writes its own pid after its trap is set, and the command waits for that
    const tree = `sh -c '${trap.replaceAll("'", `'\\''`)}echo "$$" > "$PID_FILE"; while :; do sleep 1; done' &
      while [ ! -s "$PID_FILE" ]; do sleep 0.01; done; exit ${exit}`;
    const fd = openSync(stderrFile, "w");
    const child = spawn(process.execPath, [wrapper, "/bin/sh", "-c", tree], {
      env: { ...process.env, TMPDIR: wrapped, PID_FILE: pidFile },
      stdio: ["ignore", "ignore", fd],
    });
    closeSync(fd);
    const [code, signal] = await once(child, "exit");
    const stderr = readFileSync(stderrFile, "utf8");
    assert.equal(code, exit, `${code}/${signal}\n${stderr}`);
    assert.match(stderr, /with-test-tmpdir: the command left processes behind; ending them/);
    assert.deepEqual(readdirSync(wrapped), []);
    const pid = leftover();
    assert.ok(pid > 0, "the leftover never ran");
    // SIGKILL is delivered and the process reaped asynchronously: wait for the fact
    assert.ok(await waitForFact(() => gone(pid)), `process ${pid} outlived the wrapper`);
  });
}

test("Given an unusable wall-clock bound, When the wrapper starts, Then it refuses before running the command", () => {
  for (const value of ["0", "-5", "soon", "1.5"]) {
    const result = spawnSync(process.execPath, [wrapper, "/bin/echo", "ran"], {
      encoding: "utf8",
      env: { ...process.env, TEST_CAPABILITIES_TEST_WALL_TIMEOUT_MS: value },
    });
    assert.notEqual(result.status, 0, value);
    assert.equal(result.stdout, "", value);
    assert.match(result.stderr, /TEST_CAPABILITIES_TEST_WALL_TIMEOUT_MS/, value);
  }
});
