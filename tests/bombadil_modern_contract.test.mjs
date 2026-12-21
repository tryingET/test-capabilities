import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { freezeBudgets } from "./helpers/frozen-budgets.mjs";
import { importRuntimeModule } from "./helpers/runtime-dist.mjs";

const runtime = await importRuntimeModule("core/bombadil-runtime.js");
const { executeDoctorOperation, executeTestOperation } =
  await importRuntimeModule("core/operations.js");
const origin = "http://127.0.0.1:5182";
const remoteDebugger = "http://127.0.0.1:9122";
const target = { command: "cat", args: ["--version", "two words"] };

function fixture(t, extra = {}) {
  const clock = freezeBudgets(t); // first: its cleanup runs before the directory is removed
  const dir = mkdtempSync(path.join(os.tmpdir(), "modern-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "fake.mjs");
  copyFileSync(new URL("./helpers/modern-bombadil.mjs", import.meta.url), bin);
  chmodSync(bin, 0o755);
  const env = { ...process.env, TEST_CAPABILITIES_BOMBADIL_BIN: bin, TMPDIR: dir, ...extra };
  const calls = () =>
    existsSync(`${bin}.calls`)
      ? readFileSync(`${bin}.calls`, "utf8").trim().split("\n").map(JSON.parse)
      : [];
  // Helpers started so far: complete lines only, so a half-written line never counts.
  const spawned = () =>
    existsSync(`${bin}.calls`) ? readFileSync(`${bin}.calls`, "utf8").split("\n").length - 1 : 0;
  const web = (options = {}, durationMs = 2500) =>
    runtime.runBombadil({ origin, durationMs, env, options });
  const terminal = () => runtime.runBombadilTerminalTest({ target, durationMs: 2000, env });
  return { dir, calls, spawned, web, terminal, env, clock };
}

for (const version of [
  "bombadil 0.8.2",
  "",
  "other 0.8.1",
  "bombadil 0.8.1\nbombadil 0.5.0",
  "bombadil 0.8.1-dev",
]) {
  test(`unrecognized version ${JSON.stringify(version)} never gets a target`, async (t) => {
    const { web, calls } = fixture(t, { FAKE_VERSION: version });
    const result = await web();
    assert.deepEqual(calls(), [["--version"]]);
    assert.equal(result.spawnFailed, true);
    assert.equal(result.ranEvidence, false);
    assert.match(result.stderr, /0\.5\.0.*0\.8\.1/);
  });
}
for (const mode of ["probe_error", "probe_warning"]) {
  test(`terminal refuses ${mode} even with a supported version string`, async (t) => {
    const { terminal, calls } = fixture(t, { FAKE_CASE: mode });
    assert.equal((await terminal()).spawnFailed, true);
    assert.deepEqual(calls(), [["--version"]]);
  });
}

test("managed browser: fresh files, native whole seconds and a single read-only decode each", async (t) => {
  const { web, calls } = fixture(t);
  const result = await web({
    width: 950,
    headers: { Authorization: "private-token" },
    instrumentJavaScript: ["files", "inline"],
  });
  assert.equal(result.dialect, "0.8.1");
  assert.equal(result.outcome.basis, "evidence");
  assert.equal(result.traceSummary.actions, 1);
  assert.equal(result.traceSummary.states, 2);
  assert.ok(result.traceBytes > 16);
  const [version, run, read] = calls();
  assert.deepEqual(version, ["--version"]);
  assert.deepEqual(run.slice(0, 2), ["browser", "test"]);
  assert.equal(run.at(-1), origin);
  assert.ok(run.includes("--headless") && run.includes("--exit-on-violation"));
  assert.equal(run[run.indexOf("--time-limit") + 1], "2s");
  assert.equal(run[run.indexOf("--header") + 1], "Authorization=private-token");
  assert.equal(run[run.indexOf("--width") + 1], "950");
  assert.equal(run[run.indexOf("--instrument-javascript") + 1], "files,inline");
  assert.equal(run[run.indexOf("--output-path") + 1], result.tracePath);
  assert.deepEqual(read, ["trace", "--json", result.tracePath]);
  assert.doesNotMatch(JSON.stringify(result), /private-value|private-token/);
  assert.notEqual((await web()).tracePath, result.tracePath);
  assert.equal(calls().length, 6);
});

test("decoder distinguishes valid Unicode including U+FFFD from broken UTF-8", async (t) => {
  const result = await fixture(t, { FAKE_CASE: "unicode" }).web();
  assert.equal(result.outcome.basis, "evidence");
  assert.deepEqual(result.traceSummary, { states: 2, actions: 1, violations: 0 });
  assert.doesNotMatch(JSON.stringify(result), /🎨/);
});

test("browser navigation: Forward is a decoded action on 0.8.1", async (t) => {
  const result = await fixture(t, { FAKE_CASE: "forward" }).web();
  assert.equal(result.outcome.basis, "evidence");
  assert.deepEqual(result.traceSummary, { states: 2, actions: 1, violations: 0 });
});

test("external browser requires remoteDebugger and excludes managed-only flags", async (t) => {
  const { web, calls } = fixture(t);
  const result = await web({ command: "test-external", remoteDebugger, createTarget: true });
  const run = calls()[1];
  assert.deepEqual(run.slice(0, 2), ["browser", "test-external"]);
  assert.ok(
    run.includes("--create-target") && !run.includes("--headless") && !run.includes("--no-sandbox"),
  );
  const golden = new URL("./fixtures/bombadil-browser-external.json", import.meta.url);
  const expected = JSON.parse(readFileSync(golden, "utf8"));
  assert.equal(expected[3], "<fresh-file>");
  assert.deepEqual(run, expected.with(3, result.tracePath));
  assert.equal(run[8], remoteDebugger);
  assert.equal(result.outcome.basis, "evidence");
});

test("incompatible flags and occupied output paths refuse before action", async (t) => {
  const { dir, web, calls } = fixture(t);
  const outputPath = path.join(dir, "existing");
  writeFileSync(outputPath, "not ours");
  for (const options of [
    { command: "test-external" },
    { command: "test-external", remoteDebugger, noSandbox: true },
    { command: "test-external", remoteDebugger, headless: true },
    { remoteDebugger },
    { createTarget: true },
    { headers: { "bad=name": "ok" } },
    { outputPath },
    { outputPath: dir },
    { width: -1 },
    { height: 1.1 },
    { deviceScaleFactor: Infinity },
    { instrumentJavaScript: ["--help"] },
    { chromeGrantPermissions: ["--no-sandbox"] },
    { headers: { Key: "broken\rvalue" } },
    { reproduceTracePath: " " },
    { reproduceTracePath: "--help" },
    { command: "terminal" },
    { command: "test-external", remoteDebugger: "file:///invalid" },
  ]) {
    const result = await web(options);
    assert.equal(result.spawnFailed, true, JSON.stringify(options));
    assert.equal(result.ranEvidence, false);
  }
  assert.equal(readFileSync(outputPath, "utf8"), "not ours");
  assert.ok(calls().every(([command]) => command === "--version"));
});

test("reproduction does not claim ordinary exit evidence or pass conflicting flags", async (t) => {
  const { web, calls, dir } = fixture(t);
  const reproduceTracePath = path.join(dir, "replay.bin");
  writeFileSync(reproduceTracePath, "input");
  const result = await web({ reproduceTracePath, outputPath: path.join(dir, "new.bin") });
  const run = calls()[1];
  assert.equal(run[run.indexOf("--reproduce") + 1], reproduceTracePath);
  assert.ok(!run.includes("--time-limit") && !run.includes("--exit-on-violation"));
  assert.equal(result.outcome.basis, "no_evidence");
  assert.equal(readFileSync(reproduceTracePath, "utf8"), "input");
});

test("terminal native flags precede -- and target argv is untouched", async (t) => {
  const { terminal, calls } = fixture(t);
  const result = await terminal();
  const run = calls()[1];
  assert.deepEqual(run.slice(0, 2), ["terminal", "test"]);
  assert.deepEqual(run.slice(run.indexOf("--")), ["--", target.command, ...target.args]);
  assert.equal(run[run.indexOf("--time-limit") + 1], "2s");
  assert.ok(run.includes("--exit-on-violation"));
  assert.equal(result.outcome.class, "success");
  assert.equal(result.traceSummary.actions, 1);
});

for (const mode of [
  "banner",
  "initial",
  "bad_header",
  "bad_encoding",
  "incomplete_utf8",
  "mixed_kind",
  "bad_snapshot",
  "not_initial",
  "expanded",
  "large_file",
  "old_mtime",
  "bad_tag",
  "no_records",

  "wrong_kind",
  "cut",
  "link",
  "warn",
  "partial",
  "changed",
  "gap",
  "mixed",
  "foreign",
  "stale",
  "empty_action",
  "unknown_action",
  "other_unit",
  "oversize",
  "decode_error",
]) {
  test(`exit zero plus ${mode} cannot prove an action`, async (t) => {
    const { web, calls } = fixture(t, { FAKE_CASE: mode });
    const result = await web();
    assert.equal(result.outcome.basis, "no_evidence");
    assert.equal(result.outcome.payload.empty, true);
    assert.equal(result.ranEvidence, true);
    assert.equal(calls().filter(([command]) => command === "browser").length, 1);
    assert.doesNotMatch(JSON.stringify(result), /private-value/);
    if (mode === "initial") assert.equal(result.traceSummary.actions, 0);
    if (["expanded", "large_file", "old_mtime", "bad_tag", "no_records"].includes(mode))
      assert.equal(calls().length, 2);
  });
}

// Harness self-test, not a product property: on a real clock the product refuses a probe that
// outlives 3000 ms (see 'bounded probe hang is not action evidence'). Host load once delayed
// '--version' past that budget and a no_evidence run was reported as a fault. Here the fake
// answers 500 ms late on purpose; this goes red if the freeze stops reaching the budget timer.
test("frozen budget clock: a --version answer 500 ms past the 3000 ms probe budget does not expire it (harness self-test, AK11249)", async (t) => {
  const { web, calls } = fixture(t, { FAKE_CASE: "gap", FAKE_LAG: "--version:3500" });
  const result = await web();
  assert.equal(result.outcome.basis, "no_evidence");
  assert.equal(calls().filter(([command]) => command === "browser").length, 1);
});

test("outer watchdog terminates a stuck action without replay", async (t) => {
  const { web, calls, spawned, clock } = fixture(t, { FAKE_CASE: "stall" });
  const run = web({}, 1000);
  await clock.until(() => spawned() === 2, run); // the action logged its argv and now stalls
  await clock.expire(run, 6000); // durationMs + 5000 ms of startup and trace flush
  const result = await run;
  assert.equal(result.timedOut, true);
  assert.equal(result.outcome.class, "timeout");
  assert.equal(calls().length, 2);
});

test("refuse unsupported targets and out-of-range budgets before mutation", async (t) => {
  const { web, calls, env } = fixture(t);
  for (const bad of ["--help", "not a URL", "file:///not-an-origin"]) {
    const result = await runtime.runBombadil({ origin: bad, durationMs: 1000, env });
    assert.equal(result.spawnFailed, true);
  }
  for (const duration of [-1, 0, 500, Infinity, 1234.5, 2 ** 31])
    assert.equal((await web({}, duration)).spawnFailed, true);
  assert.ok(calls().every(([command]) => command === "--version"));
});

for (const [stage, nth, budgetMs] of [
  ["probe", 1, 3000],
  ["decode", 3, 5000],
])
  test(`bounded ${stage} hang is not action evidence`, async (t) => {
    const { web, calls, spawned, clock } = fixture(t, { FAKE_CASE: `${stage}_stall` });
    const run = web();
    await clock.until(() => spawned() === nth, run);
    await clock.expire(run, budgetMs);
    const result = await run;
    if (stage === "probe") {
      assert.equal(result.spawnFailed, true);
      assert.match(result.stderr, /timed out/);
      assert.deepEqual(calls(), [["--version"]]);
    } else {
      assert.equal(result.outcome.basis, "no_evidence");
      assert.equal(result.ranEvidence, true);
      assert.equal(calls().length, 3);
    }
  });

function configure(t, extra) {
  const { dir, calls, env } = fixture(t, extra);
  for (const [key, value] of Object.entries({
    TEST_CAPABILITIES_BOMBADIL_BIN: env.TEST_CAPABILITIES_BOMBADIL_BIN,
    TEST_CAPABILITIES_RECEIPTS_DIR: path.join(dir, "receipts"),
    TEST_CAPABILITIES_CDP_ENDPOINT: "http://127.0.0.1:9",
    TMPDIR: dir,
    ...extra,
  })) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (before === undefined) delete process.env[key];
      else process.env[key] = before;
    });
  }
  return { dir, calls };
}

for (const [version, status] of [
  ["0.8.1", "pass"],
  ["0.5.0", "pass"],
  ["9.0.0", "warn"],
]) {
  test(`optional doctor checks ${version} without acting`, async (t) => {
    const { calls } = configure(t, { FAKE_VERSION: `bombadil ${version}` });
    const doctor = await executeDoctorOperation({ json: true });
    const check = doctor.checks.find((c) => c.id === "external.bombadil");
    assert.equal(check.required, false);
    assert.equal(check.status, status);
    assert.ok(
      JSON.stringify(check).includes(
        status === "pass" ? version : "TEST_CAPABILITIES_BOMBADIL_BIN",
      ),
    );
    assert.deepEqual(calls(), [["--version"]]);
    assert.deepEqual(doctor.mutations, []);
  });
}

for (const [mode, exit, property, expected, receipt = "applied"] of [
  ["header", 1, false, "runtime"],
  ["violation", 1, true, "runtime"],
  ["clean", 2, false, "runtime"],
  ["banner", 2, true, "runtime"],
  ["violation", 0, true, "empty"],
  ["initial", 0, false, "empty"],
  ["silent", 0, false, "empty", "unknown"],
  ["probe_error", 1, false, "runtime", "failed"],
  ["stale_condition", 2, true, "runtime"],
  ["untyped", 2, true, "runtime"],
  ["more", 2, true, "runtime"],
  ["warn", 2, true, "runtime"],
  ["violation", 2, true, "property"],
  ["initial_violation", 2, true, "property"],
  ["terminal_violation", 2, true, "property"],
  ["terminal_clean", 0, false, "clean"],
]) {
  test(`public operation: ${mode} exit ${exit} => ${expected}, receipt ${receipt}`, async (t) => {
    const { dir, calls } = configure(t, {
      FAKE_CASE: mode,
      FAKE_EXIT: String(exit),
      FAKE_PROPERTY: property ? "yes" : "",
    });
    const config = path.join(dir, "suite.yaml");
    const terminal = mode.startsWith("terminal");
    writeFileSync(
      config,
      JSON.stringify({
        version: "2.0",
        name: "Evidence",
        targets: { web: origin, cli: "cat" },
        mutation: { allow_origins: [origin] },
        receipts: { ephemeral: true },
        agents: {
          probe: { type: terminal ? "terminal-fuzzer" : "bombadil", enabled: true, duration: "2s" },
        },
      }),
    );
    const { result } = await executeTestOperation({ config });
    const observation = result.observations.find((o) => o.agent === "probe");
    assert.equal(result.coverage.status, "unmeasured");
    assert.equal(result.passed, false);
    assert.deepEqual(
      result.mutations.map((m) => m.outcome),
      [receipt],
    );
    assert.equal(
      result.findings.some((f) => f.id === "probe-property-violation"),
      expected === "property",
    );
    assert.equal(
      result.findings.some((f) => f.id === "probe-runtime-failed"),
      expected === "runtime",
    );
    assert.equal(observation.status === "passed", expected === "clean");
    if (expected === "property")
      assert.equal(observation.semantics.failureClass, "property_violation");
    if (expected === "empty" && receipt === "applied")
      assert.equal(observation.outcome.basis, "no_evidence");
    if (mode === "header") {
      assert.equal(observation.outcome.payload.empty, true);
      assert.match(observation.evidence.join("\n"), /runtime_error.*exit=1.*bytes=16/);
    }
    if (mode === "initial") assert.match(observation.evidence.join("\n"), /no_action/);
    if (mode === "clean" && exit === 2)
      assert.match(observation.evidence.join("\n"), /exit_trace_mismatch/);

    if (terminal) assert.doesNotMatch(observation.summary, /browser/);
    assert.doesNotMatch(JSON.stringify(result), /private-value/);
    assert.equal(
      calls().filter(([cmd]) => ["browser", "terminal"].includes(cmd)).length,
      receipt === "failed" ? 0 : 1,
    );
  });
}

// Child-process runs: the frozen clock of fixture(t) does not reach them. They keep the
// product's real budgets (probe 3000 ms, action duration + 5000 ms, decode 5000 ms) and the
// script's 5 s wait for its fixture server (AK11338). A late probe fails every row: the clean
// row by its status, the others by the browser-call count. A late decode or action fails only
// the clean row; the other rows expect exit 1 and pass. No own deadline: with this fake every
// wait in the script is bounded. If it hangs anyway, on Node 26 the wall bound of
// scripts/with-test-tmpdir.mjs ends the process group; on Node 22 the runner bound cancels the
// file and the script and its fixture server keep running.
for (const [mode, flags, expected] of [
  ["clean", [], 0],
  ["initial", ["--direct-only"], 1],
  ["banner", ["--tc-only"], 1],
  ["header", ["--tc-only"], 1],
]) {
  test(`richer smoke requires action evidence: ${mode}`, (t) => {
    const { env, calls } = fixture(t, {
      FAKE_CASE: mode,
      FAKE_EXIT: mode === "header" ? "1" : "0",
    });
    const script = new URL("../scripts/bombadil-rich-smoke.sh", import.meta.url).pathname;
    const result = spawnSync("bash", [script, "--skip-build", ...flags], {
      env,
      encoding: "utf8",
    });
    assert.equal(result.status, expected, result.stdout + result.stderr);
    assert.equal(calls().filter(([command]) => command === "browser").length, flags.length ? 1 : 2);
    assert.doesNotMatch(result.stdout + result.stderr, /private-value/);
    if (!expected) {
      assert.match(result.stdout, /adapter 0.8.1: states=2 actions=1/);
      assert.match(
        result.stdout,
        /CLI decoded: states=2 actions=1 violations=0 receipt=applied coverage=unmeasured determination=unverified/,
      );
    } else assert.match(result.stderr, /\[fail\]/);
  });
}

// AK10900/10902: substitute synthetic files with the same physical sizes and exits.
for (const [mode, exit, bytes] of [
  ["sampleA", 2, 12881],
  ["sampleB", 0, 32210],
  ["banner", 0, 0],
  ["empty", 0, 0],
  ["old_mtime", 0, 0],
  ["link", 0, 0],
  ["bad_header", 0, 80],
  ["copied", 0, 80],
  ["clean", 1, 80],
]) {
  test(`ordinary replay ${mode} exit ${exit} separates bytes from proof`, async (t) => {
    const { dir, web, calls } = fixture(t, { FAKE_CASE: mode, FAKE_EXIT: String(exit) });
    const reproduceTracePath = path.join(dir, "input.bin");
    const outputPath = path.join(dir, "out.bin");
    const input = mode === "copied" ? (await web()).tracePath : reproduceTracePath;
    if (input === reproduceTracePath) writeFileSync(input, "input");
    const run = await web({ reproduceTracePath: input, outputPath });
    if (mode === "copied") assert.deepEqual(readFileSync(outputPath), readFileSync(input));
    assert.equal(calls().filter((c) => c.includes("--reproduce")).length, 1);
    assert.equal(run.outcome.payload.bytes, bytes);
    assert.equal(run.outcome.payload.empty, !bytes);
    assert.equal(run.outcome.ok, false);
    assert.equal(run.outcome.class, exit === 1 ? "error" : bytes ? "unverified_replay" : "empty");
    assert.equal(run.outcome.basis, exit === 1 ? "fault" : "no_evidence");
  });
}
