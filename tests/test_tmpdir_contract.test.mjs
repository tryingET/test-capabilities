import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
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

// /bin/sh, not node, starts the idle tree: it has to exist before the 300 ms bound passes.
const gone = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
};

test("Given a command that never ends, When the wall-clock bound passes, Then the wrapper ends its process group, reports the hang and exits 124", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "tc-wall-"));
  const wrapped = path.join(root, "wrapped");
  mkdirSync(wrapped);
  const pidFile = path.join(root, "grandchild.pid"); // outside the directory the wrapper removes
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
  writeFileSync(
    preload,
    `const kill = process.kill;
process.kill = (pid, signal) => {
  if (pid < 0) throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
  return kill.call(process, pid, signal);
};
`,
  );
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
