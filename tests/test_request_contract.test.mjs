import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { createFakeSurf, readyPages } from "./helpers/fake-surf.mjs";
import { freezeBudgets } from "./helpers/frozen-budgets.mjs";
import { importRuntimeModule, runtimeEnv } from "./helpers/runtime-dist.mjs";

const {
  CLI_OPERATION_REGISTRY,
  createRunContext,
  executeCliOperation,
  executeTestOperation,
  TestCapabilitiesOrchestrator,
} = await importRuntimeModule("index.js");
const operation = CLI_OPERATION_REGISTRY.test;
const first = "http://127.0.0.1:5182";
const second = "http://127.0.0.1:5183";
const dispatch = (input) => executeCliOperation({ command: "test" }, input);

function suite(type, web = first) {
  return {
    version: "2.0",
    name: type,
    targets: { web, cli: "/bin/false" },
    agents: { probe: { type }, off: { type: "terminal-fuzzer", enabled: false } },
    receipts: { dir: "receipts", ephemeral: true },
    mutation: { allow_origins: [web] },
  };
}

function setEnv(t, key, value) {
  const previous = process.env[key];
  process.env[key] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "test-request-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, "suite.yaml");
  const binary = path.join(dir, "fake-bombadil");
  // Log the exact probe and action argv. No target access, trace, or output from the action.
  fs.writeFileSync(
    binary,
    `#!/bin/sh
printf '%s\\n' "$*" >> "$0.log"
if [ "$1" = --version ]; then echo 'bombadil 0.5.0'; fi
`,
    { mode: 0o755 },
  );
  setEnv(t, "TEST_CAPABILITIES_BOMBADIL_BIN", binary);
  setEnv(t, "TEST_CAPABILITIES_RECEIPTS_DIR", "");
  setEnv(t, "TEST_CAPABILITIES_RECEIPTS_EPHEMERAL", "0");
  return {
    config,
    dir,
    binary,
    write: (data) => fs.writeFileSync(config, JSON.stringify(data)),
    calls: () =>
      fs.existsSync(`${binary}.log`)
        ? fs.readFileSync(`${binary}.log`, "utf8").trim().split("\n")
        : [],
  };
}

// Change the actual file as soon as the first snapshot has been acquired, not by timing a race.
function watchConfig(t, f, replacement) {
  const read = fs.readFileSync;
  let count = 0;
  t.mock.method(fs, "readFileSync", (file, ...args) => {
    const result = read(file, ...args);
    if (file === f.config && ++count === 1 && replacement) f.write(replacement);
    return result;
  });
  return () => count;
}

for (const [label, run] of [
  ["dispatcher", dispatch],
  ["direct API", executeTestOperation],
]) {
  test(`${label}: a file swap cannot put a mutating agent under a read-only effect`, async (t) => {
    const f = fixture(t);
    f.write({ ...suite("cli-tester"), quantum: { enabled: true } });
    const reads = watchConfig(t, f, suite("bombadil", second));
    const input = { config: f.config, quick: true, target: process.execPath };
    const pending = run(input);
    input.target = "/bin/false";
    const result = await pending;
    assert.deepEqual({ reads: reads(), calls: f.calls() }, { reads: 1, calls: [] });
    assert.equal(result.effect.effect, "read_only");
    assert.equal(result.effectiveConfig.agents.probe.type, "cli-tester");
    assert.equal(result.effectiveConfig.quantum.enabled, false);
    assert.equal(result.effectiveConfig.targets.cli, process.execPath);
    assert.equal(result.input.target, process.execPath);
    assert.equal(result.summary.health, "pass");
    assert.deepEqual(result.mutations, []);
    assert.equal(fs.existsSync(path.join(f.dir, "receipts")), false);
    for (const value of [
      result.input,
      result.effect,
      result.effectiveConfig.targets,
      result.effectiveConfig.agents.probe,
      result.effectiveConfig.mutation.allowOrigins,
    ]) {
      assert.ok(Object.isFrozen(value));
    }
  });
}

test("a previously minted run cannot lend revoked origin permission to a test", async (t) => {
  const f = fixture(t);
  f.write(suite("bombadil"));
  const input = operation.inputSchema.parse({ config: f.config });
  const context = createRunContext({ operationId: "test", input, effect: operation.effect(input) });
  f.write({ ...suite("bombadil"), mutation: { allowOrigins: [] } });
  await assert.rejects(executeTestOperation(input, context), { code: "config_invalid" });
  assert.deepEqual(f.calls(), []);
});

test("a new test does not inherit Surf mechanisms from an earlier binary at the same path", async (t) => {
  const f = fixture(t);
  f.write(suite("surf"));
  const fake = createFakeSurf({ pages: readyPages({ [`${first}/`]: {} }) });
  const changed = createFakeSurf({ mode: "upstream" });
  t.after(() => {
    fake.cleanup();
    changed.cleanup();
  });
  setEnv(t, "TEST_CAPABILITIES_SURF_BIN", fake.path);
  const input = { config: f.config };
  assert.equal((await dispatch(input)).summary.health, "pass");
  fs.copyFileSync(changed.path, fake.path);
  const result = await executeTestOperation(input);
  assert.deepEqual(changed.calls(), [["--help-full"]]);
  assert.equal(result.summary.health, "fail");
  assert.match(JSON.stringify(result.result.findings), /lacks wait.ready and extract/);
});

function cli(input, expectedStatus) {
  const bin = new URL("../bin/test-capabilities", import.meta.url).pathname;
  const args = [
    bin,
    "test",
    "--json",
    "--config",
    input.config,
    "--target",
    input.target,
    "--quick",
  ];
  const result = spawnSync(process.execPath, args, { encoding: "utf8", env: runtimeEnv() });
  assert.equal(result.status, expectedStatus, result.stderr);
  return JSON.parse(result.stdout);
}

test("CLI and API agree on effective overrides and a changed suite's origin refusal", async (t) => {
  const f = fixture(t);
  const input = { config: f.config, target: process.execPath, quick: true, json: true };
  const compare = (actual, expected) => {
    assert.notEqual(actual.runId, expected.runId);
    for (const key of ["operationId", "input", "mode", "effectiveConfig", "effect", "mutations"]) {
      assert.deepEqual(actual[key], JSON.parse(JSON.stringify(expected[key])), key);
    }
    assert.equal(actual.summary.health, expected.summary.health);
    assert.deepEqual(
      actual.result.findings.map((it) => it.id),
      expected.result.findings.map((it) => it.id),
    );
  };
  f.write(suite("cli-tester"));
  const ok = await executeTestOperation(input);
  assert.equal(ok.summary.health, "pass");
  compare(cli(input, 0), ok);

  f.write(suite("bombadil"));
  input.target = second;
  const denied = await executeTestOperation(input);
  assert.equal(denied.effectiveConfig.targets.web, second);
  assert.equal(denied.effect.effect, "mutating");
  assert.equal(denied.result.findings[0].id, "probe-origin-not-allowed");
  assert.deepEqual(denied.mutations, []);
  compare(cli(input, 1), denied);
  assert.deepEqual(f.calls(), []);
});

test("one mutating snapshot binds target, origins, run identity and receipt store even during a swap", async (t) => {
  freezeBudgets(t); // the fake helper's budgets expire only if this test advances the clock (AK11249)
  const f = fixture(t);
  const original = suite("bombadil");
  const changed = {
    ...suite("bombadil", second),
    receipts: { dir: "other-store", ephemeral: true },
  };
  f.write(original);
  const reads = watchConfig(t, f, changed);
  const input = { config: f.config };
  const result = await dispatch(input);
  assert.equal(reads(), 1);
  assert.equal(result.effect.effect, "mutating");
  assert.equal(result.effectiveConfig.targets.web, first);
  assert.deepEqual(result.effectiveConfig.mutation.allowOrigins, [first]);
  assert.deepEqual(f.calls(), ["--version", `test --exit-on-violation --headless ${first}`]);
  assert.equal(result.summary.determination.value, "indeterminate");
  assert.deepEqual(result.mutations, result.result.mutations);
  assert.equal(result.mutations.length, 1);
  const [receipt] = result.mutations;
  assert.equal(receipt.outcome, "unknown");
  assert.equal(receipt.run_id, result.runId);
  assert.equal(receipt.subject, first);
  assert.equal(
    receipt.path,
    path.join(f.dir, "receipts", result.runId, `${receipt.receipt_id}.json`),
  );
  const stored = fs.readFileSync(receipt.path, "utf8");
  assert.equal(JSON.parse(stored).outcome, "unknown");
  assert.equal(fs.existsSync(path.join(f.dir, "other-store")), false);

  // A distinct request observes revocation even though the previous call permitted the step.
  const denied = await executeTestOperation({ ...input, target: first });
  assert.equal(reads(), 2);
  assert.deepEqual(denied.effectiveConfig.mutation.allowOrigins, [second]);
  assert.equal(denied.result.findings[0].id, "probe-origin-not-allowed");
  assert.deepEqual(denied.mutations, []);
  f.write(original);
  const locked = await executeTestOperation(input);
  assert.equal(reads(), 3);
  assert.notEqual(locked.runId, result.runId);
  assert.equal(locked.result.findings[0].id, "probe-mutation-replay-refused");
  assert.deepEqual(locked.mutations, []);
  assert.equal(fs.readFileSync(receipt.path, "utf8"), stored);
  assert.deepEqual(f.calls(), ["--version", `test --exit-on-violation --headless ${first}`]);
});

test("a standalone effect query cannot bless a different target, plan or schema version", async (t) => {
  const f = fixture(t);
  f.write(suite("cli-tester"));
  const reads = watchConfig(t, f);
  const input = operation.inputSchema.parse({ config: f.config });
  const effect = operation.effect(input);
  assert.equal(effect.effect, "read_only");
  assert.equal(reads(), 1);
  const context = createRunContext({ operationId: "test", input, effect });
  assert.equal(reads(), 2);
  assert.ok(Object.isFrozen(context.config.mutation.allowOrigins));
  assert.ok(!Object.isFrozen(effect));
  f.write(suite("bombadil"));
  await assert.rejects(operation.execute(input, context), { code: "config_invalid" });
  assert.equal(reads(), 3);
  f.write({ ...suite("bombadil", second), mutation: { allowOrigins: [first] } });
  const refused = await dispatch(input);
  assert.equal(reads(), 4);
  assert.equal(refused.effectiveConfig.targets.web, second);
  assert.equal(refused.effect.effect, "mutating");
  assert.equal(refused.result.findings[0].id, "probe-origin-not-allowed");
  f.write({ ...suite("bombadil", second), version: "1.0" });
  await assert.rejects(dispatch(input), /version/);
  assert.equal(reads(), 5);
  assert.deepEqual(f.calls(), []);
  assert.equal(fs.existsSync(path.join(f.dir, "receipts")), false);
});

test("registered execution preserves matching identity but refuses a foreign ledger or store", async (t) => {
  const f = fixture(t);
  f.write(suite("cli-tester"));
  const input = operation.inputSchema.parse({ config: f.config, target: process.execPath });
  const options = { operationId: "test", input, effect: operation.effect(input) };
  const context = createRunContext(options);
  const result = await operation.execute(input, context);
  assert.equal(result.runId, context.runId);
  assert.equal(result.summary.health, "pass");
  const other = createRunContext(options);
  await assert.rejects(operation.execute(input, { ...context, ledger: other.ledger }), {
    code: "config_invalid",
  });
  f.write({ ...suite("cli-tester"), receipts: { dir: "moved", ephemeral: true } });
  await assert.rejects(operation.execute(input, other), { code: "config_invalid" });
});

test("distinct invocations cannot share a run even when their policies match", async (t) => {
  const f = fixture(t);
  f.write(suite("cli-tester"));
  const input = operation.inputSchema.parse({ config: f.config, target: process.execPath });
  const context = createRunContext({ operationId: "test", input, effect: operation.effect(input) });
  const pending = operation.execute(input, context);
  const changed = { ...input, target: "/bin/false" };
  await assert.rejects(operation.execute(changed, context), { code: "config_invalid" });
  assert.equal((await pending).summary.health, "pass");
  await assert.rejects(operation.execute(input, context), { code: "config_invalid" });
  const fresh = await operation.execute(changed);
  assert.notEqual(fresh.runId, context.runId);
  assert.equal(fresh.summary.health, "fail");
});

test("a rejected config must not freeze caller-owned data for later calls", () => {
  const experiment = { name: "opaque" };
  const config = { ...suite("cli-tester"), chaos: { experiments: [experiment] } };
  assert.throws(() => new TestCapabilitiesOrchestrator(config), {
    code: "unsupported_config_section",
  });
  assert.equal(Object.isFrozen(experiment), false);
});

test("an in-memory suite also refuses a run whose policy belongs to another config", async (t) => {
  const f = fixture(t);
  f.write(suite("bombadil"));
  const effect = operation.effect({ config: f.config, quick: false });
  const config = {
    ...suite("bombadil"),
    receipts: { dir: path.join(f.dir, "receipts"), ephemeral: true },
    mutation: { allowOrigins: [first] },
  };
  const context = createRunContext({ operationId: "test", config, effect });
  const runner = new TestCapabilitiesOrchestrator({ ...config, mutation: { allowOrigins: [] } });
  await assert.rejects(runner.run(context), { code: "config_invalid" });
  assert.deepEqual(f.calls(), []);
});

test("a passing doctor is neither permission for another target nor a version check for test", async (t) => {
  freezeBudgets(t); // the fake helper's budgets expire only if this test advances the clock (AK11249)
  const f = fixture(t);
  setEnv(t, "TEST_CAPABILITIES_CDP_ENDPOINT", "off");
  setEnv(t, "TEST_CAPABILITIES_SURF_BIN", path.join(f.dir, "absent"));
  f.write(suite("bombadil"));
  const reads = watchConfig(t, f);
  const input = { config: f.config };
  const doctor = await executeCliOperation({ command: "doctor" }, { ...input, target: first });
  assert.equal(doctor.status, "pass");
  assert.equal(doctor.checks.find(({ id }) => id === "external.bombadil").status, "pass");
  assert.deepEqual(f.calls(), ["--version"]);
  assert.equal(reads(), 1);
  f.write({ ...suite("bombadil", second), mutation: { allowOrigins: [first] } });
  const denied = await dispatch(input);
  assert.equal(reads(), 2);
  assert.notEqual(denied.runId, doctor.runId);
  assert.equal(denied.effectiveConfig.targets.web, second);
  assert.equal(denied.result.findings[0].id, "probe-origin-not-allowed");
  assert.deepEqual(f.calls(), ["--version"]);

  f.write(suite("bombadil", second));
  fs.writeFileSync(f.binary, fs.readFileSync(f.binary, "utf8").replace("0.5.0", "0.99.0"));
  const incompatible = await executeTestOperation(input);
  assert.equal(reads(), 3);
  assert.equal(incompatible.summary.health, "fail");
  assert.match(JSON.stringify(incompatible.result.findings), /0\.99\.0|unsupported.*version/i);
  assert.deepEqual(f.calls(), ["--version", "--version"]);
});
