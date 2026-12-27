import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { checkShape } from "./helpers/check-shape.mjs";
import { freezeBudgets } from "./helpers/frozen-budgets.mjs";
import { HANG_BOUND_MS } from "./helpers/hang-bound.mjs";
import { legacyScript } from "./helpers/legacy-bombadil.mjs";
import { importRuntimeModule, runtimeEnv } from "./helpers/runtime-dist.mjs";
import { UNHURRIED_CLI } from "./helpers/unhurried-cli.mjs";

const bin = new URL("../bin/test-capabilities", import.meta.url).pathname;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const canary = `private-${randomUUID()}`;
const cli = { type: "cli-tester" };
const terminal = { type: "terminal-fuzzer" };
const capture = ["test", "--capture", "--json"];
const flags = ({ runId, sha256 }) => ["--run-id", runId, "--sha256", sha256];

const schema = (name) =>
  JSON.parse(
    fs.readFileSync(
      new URL(`../schemas/testcapabilities.${name}.v1.schema.json`, import.meta.url),
      "utf8",
    ),
  );
const savedSchema = schema("saved-result");
const reportSchema = schema("explain");
assert.equal(reportSchema.properties.saved.$ref, savedSchema.$id.split("/").at(-1));
reportSchema.properties.saved = savedSchema;

// The operation call and the capture call bin/test-capabilities makes for `test --capture
// --json`. A test that makes them in its own process puts the fake helper's budgets on its
// frozen clock.
const { VERSION, executeCliOperation } = await importRuntimeModule("index.js");
const { captureResult } = await importRuntimeModule("core/saved-result.js");

// Even a swallowed side effect is a failure: neither discover nor consult the store.
const guard = `data:text/javascript,${encodeURIComponent(`
  import child from 'node:child_process'; import fs from 'node:fs';
  import net from 'node:net'; import dns from 'node:dns';
  import {syncBuiltinESMExports} from 'node:module';
  function deny(){console.error(new Error('side effect').stack); process.exit(85)}
  for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork']) child[name]=deny;
  dns.lookup=dns.promises.lookup=dns.resolve=net.Socket.prototype.connect=globalThis.fetch=deny;
  for(const api of [fs,fs.promises]){
    for(const name of ['mkdir','mkdtemp','writeFile','appendFile','truncate','unlink','rename','rm','chmod','createWriteStream','readdir']){
      for(const key of [name,name+'Sync']) if(api[key]) api[key]=deny;
    }
    for(const key of ['readFile','readFileSync','createReadStream','open','openSync','stat','statSync','lstat','lstatSync']){
      const original=api[key];
      if(original) api[key]=function(file,flags,...rest){
        if(String(file).split('/').some(part=>['receipts','${canary}','test-capabilities.yaml'].includes(part))) deny();
        if(key.startsWith('open') && (typeof flags==='string'?flags!=='r':flags&(fs.constants.O_WRONLY|fs.constants.O_RDWR|fs.constants.O_CREAT|fs.constants.O_TRUNC))) deny();
        return original.call(this,file,flags,...rest);
      };
    }
  }
  syncBuiltinESMExports();
`)}`;

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ax-${canary}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "result");
  const config = path.join(dir, "test-capabilities.yaml");
  const tool = path.join(dir, canary);
  const binary = path.join(dir, "fake-bombadil");
  const env = runtimeEnv({
    TEST_CAPABILITIES_BOMBADIL_BIN: binary,
    TEST_CAPABILITIES_RECEIPTS_DIR: "",
    TEST_CAPABILITIES_RECEIPTS_EPHEMERAL: "0",
  });
  function write(agents = { probe: cli }, target = tool) {
    fs.writeFileSync(
      config,
      JSON.stringify({
        version: "2.0",
        name: canary,
        targets: { cli: target },
        agents,
        receipts: { dir: "receipts", ephemeral: true },
      }),
    );
  }
  write();
  function script(body) {
    fs.writeFileSync(tool, `#!/bin/sh\necho called >> "$0.log"\n${body}\n`, { mode: 0o755 });
  }
  script(`echo ${canary}; echo ${canary} >&2`);
  function command(args, exit = 0) {
    const preload = [
      ...UNHURRIED_CLI,
      ...(args[0] === "explain" && args[1] === file ? ["--import", guard] : []),
    ];
    const { status, stdout, stderr } = spawnSync(process.execPath, [...preload, bin, ...args], {
      encoding: "utf8",
      cwd: dir,
      env,
      timeout: HANG_BOUND_MS,
    });
    assert.ok(!(stdout + stderr).includes(canary), "leaked private data");
    assert.equal(status, exit, stdout + stderr);
    return { stdout, stderr };
  }
  // The capture run in this process: the same environment settings as the CLI child, and its
  // two outputs. The exit code, the real streams, the last-result slot and the child's working
  // directory are not part of it.
  async function captureInProcess() {
    const names = [
      "TEST_CAPABILITIES_BOMBADIL_BIN",
      "TEST_CAPABILITIES_RECEIPTS_DIR",
      "TEST_CAPABILITIES_RECEIPTS_EPHEMERAL",
      "TEST_CAPABILITIES_CDP_ENDPOINT",
    ];
    const previous = names.map((name) => process.env[name]);
    // Registered, and only while this fixture still owns the environment: a body that a bound
    // ended settles under a later test and must not undo that test's values.
    const restore = () => {
      if (process.env.TEST_CAPABILITIES_BOMBADIL_BIN !== binary) return;
      names.forEach((name, index) => {
        if (previous[index] === undefined) delete process.env[name];
        else process.env[name] = previous[index];
      });
    };
    t.after(restore);
    for (const name of names) process.env[name] = env[name];
    try {
      const input = { config, json: true, capture: true };
      const output = await executeCliOperation({ command: "test" }, input);
      const { bytes, pins } = captureResult(output, VERSION);
      return { stdout: bytes, stderr: `${JSON.stringify(pins)}\n` };
    } finally {
      restore();
    }
  }
  function roundTrip(expected, produced) {
    const { stdout, stderr } = produced ?? command(capture, expected === "verified" ? 0 : 1);
    if (produced) assert.ok(!(stdout + stderr).includes(canary), "leaked private data");
    const doc = JSON.parse(stdout);
    assert.equal(doc.determination?.value, expected, stdout);
    const pins = JSON.parse(stderr);
    assert.deepEqual(pins, { runId: doc.runId, sha256: digest(stdout) });
    fs.writeFileSync(file, stdout, { flag: "wx" });
    const args = ["explain", file, ...flags(pins)];
    const result = command([...args, "--json"]);
    assert.equal(result.stderr, "");
    const report = JSON.parse(result.stdout);
    checkShape(reportSchema, report, "explanation");
    assert.deepEqual(report.saved, doc);
    assert.equal(report.sha256, pins.sha256);
    assert.equal(report.scope, "historical_only");
    assert.equal(report.authorization, "not_granted");
    assert.ok(report.nextSteps.some((s) => s.actor === "operator"));
    assert.match(report.uncertainty[0], /Historical/);
    return { args, bytes: stdout, pins, report, ...doc };
  }
  function refuse(args, code, kind = "refusal") {
    const { stdout, stderr } = command(args, 1);
    assert.equal(stderr, "");
    const { error, saved, determination } = JSON.parse(stdout);
    assert.equal(saved, undefined);
    assert.equal(determination, undefined);
    assert.equal(error.code, code);
    assert.equal(error.details.kind, kind);
  }
  return {
    dir,
    env,
    file,
    config,
    tool,
    binary,
    write,
    script,
    command,
    captureInProcess,
    roundTrip,
    refuse,
  };
}

test("capture binds one observed CLI step without payload, paths, agents, stderr or a second call", (t) => {
  const f = fixture(t);
  const { args, runId, observed, determination, report } = f.roundTrip("verified");
  f.refuse(["witness", "inspect", "result", "--json"], "witness_schema");
  assert.equal(determination.basis, "evidence");
  assert.deepEqual(observed.steps, [{ source: "cli", class: "success", basis: "evidence" }]);
  assert.deepEqual(observed.issues, []);
  assert.ok(report.nextSteps.some((s) => s.actor === "agent"));
  fs.unlinkSync(f.config);
  const { stdout } = f.command(args);
  assert.ok(stdout.includes(runId));
  assert.match(stdout, /verified \/ evidence/);
  assert.match(stdout, /operator:/);
  assert.equal(fs.readFileSync(`${f.tool}.log`, "utf8"), "called\n");
});

for (const [label, body, verdict, basis, issue] of [
  ["silent zero", "exit 0", "unverified", "no_evidence", "inconclusive"],
  ["nonzero target", `echo ${canary} >&2; exit 7`, "failed", "fault", "target_failure"],
  ["missing executable", null, "failed", "fault", "runtime_fault"],
]) {
  test(`${label} keeps its cause distinct from the determination`, (t) => {
    const f = fixture(t);
    if (body === null) fs.unlinkSync(f.tool);
    else f.script(body);
    const result = f.roundTrip(verdict);
    assert.deepEqual(result.observed.issues, [issue]);
    assert.equal(result.determination.basis, basis);
  });
}

test("a policy refusal blocks without target failure; no probe runs", (t) => {
  const f = fixture(t);
  fs.writeFileSync(
    f.config,
    JSON.stringify({
      version: "2.0",
      name: canary,
      agents: { probe: { type: "bombadil" } },
      targets: { web: "http://127.0.0.1:5182" },
      receipts: { dir: "receipts", ephemeral: true },
    }),
  );
  const { observed } = f.roundTrip("failed");
  assert.deepEqual(observed.issues, ["refusal"]);
  assert.deepEqual(observed.steps, []);
  assert.equal(fs.existsSync(path.join(f.dir, "receipts")), false);
});

// Rows marked "process" run the suite in this process on a frozen budget clock: explain is the
// subject, the Bombadil run only arranges the saved result. The banner row is the named CLI smoke
// for a Bombadil-backed capture; its budgets cannot expire (tests/helpers/unhurried-cli.mjs).
for (const [label, body, mixed, expected, settlement, via] of [
  ["silent mutation", "exit 0", false, "indeterminate", "unknown", "process"],
  ["fault and silent mutation", "exit 0", true, "failed", "unknown", "process"],
  [
    "a banner settles the receipt but proves no target behavior",
    `echo ${canary}`,
    false,
    "unverified",
    "applied",
    "cli",
  ],
]) {
  test(`${label}: explain leaves receipts and call count unchanged`, async (t) => {
    if (via === "process") freezeBudgets(t); // first: its cleanup runs before the directory goes
    const f = fixture(t);
    f.script("exit 2");
    fs.writeFileSync(f.binary, legacyScript(`#!/bin/sh\necho call >> "$0.log"\n${body}\n`), {
      mode: 0o755,
    });
    f.write(mixed ? { probe: cli, exercise: terminal } : { exercise: terminal });
    const produced = via === "process" ? await f.captureInProcess() : undefined;
    const { report, runId, args, observed } = f.roundTrip(expected, produced);
    const folder = path.join(f.dir, "receipts", runId);
    const [name] = fs.readdirSync(folder);
    const receipt = path.join(folder, name);
    const original = fs.readFileSync(receipt, "utf8");
    assert.equal(JSON.parse(original).outcome, settlement);
    assert.equal(observed.effectUnresolved, settlement === "unknown");
    if (mixed) assert.ok(observed.issues.includes("target_failure"));
    if (settlement === "unknown") {
      assert.ok(
        report.nextSteps.some(
          (s) => s.actor === "operator" && s.instruction.includes("Preserve the lock"),
        ),
      );
      f.refuse(
        ["explain", receipt, ...flags({ runId, sha256: digest(original) }), "--json"],
        "saved_result_invalid",
      );
    }
    fs.writeFileSync(f.file, '{"partial":');
    f.refuse([...args, "--json"], "saved_result_invalid");
    assert.equal(fs.readFileSync(receipt, "utf8"), original);
    assert.deepEqual(fs.readdirSync(folder), [name]);
    assert.equal(fs.readFileSync(`${f.binary}.log`, "utf8"), "call\n");
  });
}

test("explicit file and one independent identity pair only; no latest, receipt or foreign fallback", (t) => {
  const f = fixture(t);
  const { args, pins, bytes } = f.roundTrip("verified");
  const start = ["explain", f.file, "--json"];
  for (const bad of [
    ["explain", ...flags(pins), "--json"],
    start,
    [...start, "--sha256", pins.sha256],
    [...start, "--run-id", pins.runId],
    [...start, ...flags(pins), "--run-id", pins.runId],
    [...start, ...flags(pins), "--sha256", pins.sha256],
    [...start, ...flags(pins), canary],
    [...start, ...flags(pins), `--${canary}`],
    [...start, ...flags(pins), "--supersede-receipt", canary],
  ])
    f.refuse(bad, "unsupported_option");
  for (const runId of [canary, randomUUID()])
    f.refuse([...start, ...flags({ ...pins, runId })], "saved_result_identity");
  f.refuse([...start, ...flags({ ...pins, sha256: canary })], "saved_result_identity");
  f.refuse([...start, ...flags({ ...pins, sha256: digest("other") })], "saved_result_invalid");
  fs.unlinkSync(f.file);
  f.refuse([...args, "--json"], "saved_result_unreadable", "runtime_fault");
  const other = path.join(f.dir, "other");
  fs.writeFileSync(other, bytes);
  fs.symlinkSync(other, f.file);
  f.refuse([...args, "--json"], "saved_result_invalid");
  f.refuse(["explain", f.dir, ...flags(pins), "--json"], "saved_result_invalid");
});

test("matching digests cannot turn an incomplete, foreign or contradictory document into evidence", (t) => {
  const f = fixture(t);
  const {
    bytes,
    pins,
    report: { saved: doc },
  } = f.roundTrip("verified");
  const args = (value) => {
    fs.writeFileSync(f.file, value);
    return ["explain", f.file, ...flags({ ...pins, sha256: digest(value) }), "--json"];
  };
  const encode = (changes) => `${JSON.stringify({ ...doc, ...changes })}\n`;
  for (const bad of [
    "",
    "{",
    "null\n",
    bytes.slice(0, -1),
    bytes.slice(0, -4),
    bytes + bytes,
    bytes.replace("{", `{"runId":"${canary}",`),
    Buffer.alloc(262145),
    encode({ schemaVersion: undefined }),
    encode({ schemaVersion: "testcapabilities.saved-result.v2" }),
    encode({ producerVersion: undefined }),
    encode({ runId: undefined }),
    encode({ operationId: "doctor" }),
    encode({ capturedAt: new Date(Date.now() + 3600000).toISOString() }),
    encode({ capturedAt: "2025-01-01T00:00:00Z" }),
    encode({ payload: canary }),
    encode({ determination: { ...doc.determination, value: "failed" } }),
    encode({ determination: { ...doc.determination, basis: "no_evidence" } }),
    encode({ determination: { ...doc.determination, candidates: ["failed"] } }),
    ...[
      { steps: [] },
      { steps: [{ source: "cli", class: "empty", basis: "evidence" }] },
      { issues: ["target_failure"] },
      { coverageStatus: "unmeasured" },
      { effectUnresolved: true },
      { steps: [{ ...doc.observed.steps[0], stderr: canary }] },
    ].map((changes) => encode({ observed: { ...doc.observed, ...changes } })),
  ])
    f.refuse(args(bad), "saved_result_invalid");
  f.refuse(args(encode({ producerVersion: "old" })), "saved_result_identity");
  f.refuse(args(encode({ runId: randomUUID() })), "saved_result_identity");
  const old = encode({ capturedAt: "2001-01-01T00:00:00.000Z" });
  fs.writeFileSync(f.file, old);
  f.refuse(["explain", f.file, ...flags(pins), "--json"], "saved_result_invalid");
  const historical = JSON.parse(f.command(args(old)).stdout);
  assert.ok(historical.ageSeconds > 86400);
  assert.equal(historical.scope, "historical_only");
  assert.equal(historical.authorization, "not_granted");
});

test("unstarted capture redacts config faults and cannot override a receipt", (t) => {
  const f = fixture(t);
  f.refuse([...capture, "--supersede-receipt", canary], "unsupported_option");
  f.refuse([...capture, canary], "unsupported_option");
  f.refuse([...capture, "--capture"], "unsupported_option");
  f.refuse(["test", `--capture=${canary}`, "--json"], "unsupported_option");
  f.refuse(["test", "--config", "--capture", "--json"], "unsupported_option");
  f.refuse([...capture, `--${canary}`], "unsupported_option");
  f.refuse([...capture, "--autonomous"], "unsupported_option");
  f.refuse([...capture, "--config", canary], "config_invalid");
  f.refuse([...capture, "--config", `${canary}-missing`], "config_not_found");

  assert.match(f.command(["test", "--capture"], 1).stderr, /unsupported_option/);
  fs.writeFileSync(f.config, `${canary}: [`);
  f.refuse(capture, "config_invalid");
  assert.equal(fs.existsSync(`${f.tool}.log`), false);
});

test("a growing file is refused even when the prefix exactly matches both pins", async (t) => {
  const { explainResult } = await importRuntimeModule("core/saved-result.js");
  const f = fixture(t);
  const { bytes, pins, producerVersion } = f.roundTrip("verified");
  const read = fs.readSync;
  const pending = '{"incomplete":';
  t.mock.method(fs, "readSync", (...args) => {
    const n = read(...args);
    fs.appendFileSync(f.file, pending);
    return n;
  });
  assert.throws(() => explainResult(f.file, pins, producerVersion), {
    code: "saved_result_invalid",
  });
  assert.equal(fs.statSync(f.file).size, Buffer.byteLength(bytes + pending));
});

test("a runtime exception or inconsistent finalization cannot manufacture a saved run", async (t) => {
  const { captureError, captureResult, explainResult } =
    await importRuntimeModule("core/saved-result.js");
  const fault = captureError(new Error(canary));
  assert.equal(fault.code, "capture_failed");
  assert.equal(fault.details.kind, "runtime_fault");
  assert.ok(!fault.message.includes(canary));
  const f = fixture(t);
  const {
    pins,
    report: { saved: doc },
  } = f.roundTrip("verified");
  const output = {
    operationId: "test",
    runId: doc.runId,
    effect: { effect: "read_only" },
    result: {
      passed: false,
      determination: doc.determination,
      coverage: { status: "verified", overall: 100 },
      outcomes: doc.observed.steps,
      findings: [],
    },
  };
  assert.throws(() => captureResult(output, doc.producerVersion), { code: "capture_failed" });
  output.result.passed = true;
  output.result.outcomes = Array(7000).fill(doc.observed.steps[0]);
  assert.throws(() => captureResult(output, doc.producerVersion), { code: "capture_failed" });
  for (const missing of [{}, { runId: pins.runId }])
    assert.throws(() => explainResult(f.file, missing, doc.producerVersion), {
      code: "saved_result_identity",
    });
  t.mock.method(fs, "readSync", () => 0);
  assert.throws(() => explainResult(f.file, pins, doc.producerVersion), {
    code: "saved_result_invalid",
  });
});
