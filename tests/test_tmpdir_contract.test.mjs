import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
