import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { freezeBudgets } from "./helpers/frozen-budgets.mjs";
import { importRuntimeModule } from "./helpers/runtime-dist.mjs";

const runtime = await importRuntimeModule("core/bombadil-runtime.js");
const { binaryEvidence } = await importRuntimeModule("core/bombadil-binary-trace.js");
const origin = "http://127.0.0.1:8123/";

function fixture(t, mode) {
  freezeBudgets(t); // helper budgets expire only when a test advances the clock (AK11249)
  const dir = mkdtempSync(path.join(os.tmpdir(), "checkbox-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "fake.mjs");
  copyFileSync(new URL("./helpers/modern-bombadil.mjs", import.meta.url), bin);
  chmodSync(bin, 0o755);
  return { ...process.env, TEST_CAPABILITIES_BOMBADIL_BIN: bin, TMPDIR: dir, FAKE_CASE: mode };
}

for (const mode of ["clean", "initial", "violation"]) {
  test(`generic ${mode} without checkbox snapshots is not a checkbox witness`, async (t) => {
    const env = fixture(t, mode);
    if (mode === "violation") {
      env.FAKE_EXIT = "2";
      env.FAKE_PROPERTY = "yes";
    }
    const started = Date.now();
    const run = await runtime.runBombadil({ origin, env, durationMs: 1000 });
    assert.equal(run.traceSummary.states, mode === "initial" ? 1 : 2);
    const decode = () =>
      runtime.bombadilAdapter.invoke({
        command: run.binaryPath,
        args: ["trace", "--json", run.tracePath],
        timeoutMs: 5000,
        env,
      });
    const evidence = await binaryEvidence(run.tracePath, started, origin, decode, {});
    assert.equal(evidence.observed, undefined);
    assert.equal(evidence.traceSummary, undefined);
  });
}

function proof(t, mode, exit, failure) {
  const env = fixture(t, mode);
  env.FAKE_EXIT = String(exit);
  if (failure) env.FAKE_PROPERTY = "yes";
  return { env, file: path.join(env.TMPDIR, "fresh.bin") };
}

test("explicit checkbox evidence: fixed origin, spec, replay input, fresh output and transition", async (t) => {
  const { env, file } = proof(t, "clean", 2, true);
  const bad = await runtime.runCheckboxProbe(env, file);
  const spec = path.resolve("examples/bombadil-rich/checkbox.ts");
  const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
  assert.equal(sha(spec), runtime.checkboxSpecSha256);
  assert.equal(bad.status, "violation");
  assert.deepEqual(bad.traceSummary, { states: 2, actions: 1, violations: 1 });
  assert.deepEqual(bad.checkbox, {
    firstToggle: [true, "Ready: false"],
    checkedStates: 1,
    traceSha256: sha(file),
    violation: "checkboxMatchesReady",
  });
  const output = path.join(env.TMPDIR, "replay.bin");
  const replay = await runtime.runCheckboxProbe(env, output, file);
  assert.notEqual(sha(output), sha(file));
  assert.deepEqual(replay.checkbox, { ...bad.checkbox, traceSha256: sha(output) });
  env.FAKE_EXIT = "0";
  delete env.FAKE_PROPERTY;
  const restored = path.join(env.TMPDIR, "restored.bin");
  const good = await runtime.runCheckboxProbe(env, restored, file);
  assert.equal(good.status, "completed");
  assert.deepEqual(good.traceSummary, { states: 2, actions: 1, violations: 0 });
  assert.deepEqual(good.checkbox, {
    firstToggle: [true, "Ready: true"],
    checkedStates: 1,
    traceSha256: sha(restored),
    violation: null,
  });
  const test = ["browser", "test", "--output-path"];
  const settings = ["--headless", origin, spec];
  const calls = readFileSync(`${env.TEST_CAPABILITIES_BOMBADIL_BIN}.calls`, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(calls, [
    ["--version"],
    [...test, file, "--time-limit", "1s", "--exit-on-violation", ...settings],
    ["trace", "--json", file],
    ["--version"],
    [...test, output, "--reproduce", file, ...settings],
    ["trace", "--json", output],
    ["--version"],
    [...test, restored, "--reproduce", file, ...settings],
    ["trace", "--json", restored],
  ]);
  const collision = await runtime.runCheckboxProbe(env, file, file);
  assert.equal(collision.ranEvidence, false);
  assert.equal(sha(file), bad.checkbox.traceSha256);
});

test("a copied input is not a replay observation even with fresh decoded timestamps", async (t) => {
  const { env, file } = proof(t, "copied", 2, true);
  const bad = await runtime.runCheckboxProbe(env, file);
  assert.equal(bad.status, "violation");
  const output = path.join(env.TMPDIR, "copied.bin");
  const replay = await runtime.runCheckboxProbe(env, output, file);
  assert.deepEqual(readFileSync(output), readFileSync(file));
  assert.equal(replay.status, "runtime_error");
  assert.equal(replay.checkbox, undefined);
});

test("refuse an incomplete replay input before action", async (t) => {
  const { env, file } = proof(t, "cut", 2, true);
  assert.equal((await runtime.runCheckboxProbe(env, file)).status, "runtime_error");
  env.FAKE_CASE = "clean";
  const replay = await runtime.runCheckboxProbe(env, path.join(env.TMPDIR, "out.bin"), file);
  assert.equal(replay.ranEvidence, false);
  assert.equal(replay.checkbox, undefined);
});

for (const [mode, exit = 0, failure = false] of [
  ["initial"],
  ["missing"],
  ["silent_fault"],
  ["no_toggle"],
  ["wrong_action"],
  ["path"],
  ["stale_snapshot"],
  ["old_mtime"],
  ["changed"],
  ["cut"],
  ["partial"],
  ["default_spec"],
  ["unrelated", 2, true],
  ["contradiction", 2, true],
  ["clean", 1, true],
  ["clean", 0, true],
  ["clean", 2],
]) {
  test(`no witness: ${mode}, exit ${exit}`, async (t) => {
    const { env, file } = proof(t, mode, exit, failure);
    const run = await runtime.runCheckboxProbe(env, file);
    assert.equal(run.checkbox, undefined);
    assert.equal(run.status, "runtime_error");
    assert.doesNotMatch(JSON.stringify(run), /private-value/);
  });
}

test("no implicit binary or legacy dialect, no action and no default-spec fallback", async (t) => {
  const { env, file } = proof(t, "clean", 0, false);
  env.FAKE_VERSION = "bombadil 0.5.0";
  assert.equal((await runtime.runCheckboxProbe(env, file)).ranEvidence, false);
  assert.equal((await runtime.runCheckboxProbe({ PATH: "" }, file)).ranEvidence, false);
  assert.equal(
    readFileSync(`${env.TEST_CAPABILITIES_BOMBADIL_BIN}.calls`, "utf8"),
    '["--version"]\n',
  );
});
