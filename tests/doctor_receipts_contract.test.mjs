import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { importRuntimeModule, runtimeEnv, runtimeModuleUrl } from "./helpers/runtime-dist.mjs";

const { TEST_OPERATION } = await importRuntimeModule("core/operations/test-operation.js");
const { mintOperationContext } = await importRuntimeModule("core/run-context.js");
const bin = fileURLToPath(new URL("../bin/test-capabilities", import.meta.url));
const file = "deep/conf/suite.yaml";
const defaults = ".test-capabilities/receipts";
const header = "version: '2.0'\nname: local\ntargets: {}\n";
const custom = "receipts: {dir: local-store, ephemeral: true}\n";

function fixture(t, section = custom) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "doctor-store-"));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  const config = path.resolve(cwd, file);
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, header + section);
  fs.writeFileSync(path.join(cwd, "target"), "#!/bin/sh\necho ran > invoked\n", { mode: 0o700 });
  const env = runtimeEnv({
    HOME: cwd,
    PATH: path.dirname(process.execPath),
    CI: "",
    TMPDIR: path.join(cwd, "tmp"),
    TMP: "",
    TEMP: "",
    TEST_CAPABILITIES_RECEIPTS_DIR: "",
    TEST_CAPABILITIES_RECEIPTS_EPHEMERAL: "",
    TEST_CAPABILITIES_SURF_BIN: path.join(cwd, "absent"),
    TEST_CAPABILITIES_BOMBADIL_BIN: path.join(cwd, "absent"),
    TEST_CAPABILITIES_BOMBADIL_REPO: "",
    TEST_CAPABILITIES_CDP_ENDPOINT: "off",
  });
  return {
    cwd,
    env,
    config,
    store: path.resolve(path.dirname(config), "local-store"),
    fallback: path.resolve(cwd, defaults),
  };
}

function seed(dir, id, outcome = "unknown") {
  const run = path.join(dir, "run");
  fs.mkdirSync(run, { recursive: true });
  const dest = path.join(run, `${id}.json`);
  fs.writeFileSync(
    dest,
    JSON.stringify({
      artifact_kind: "test-capabilities.mutation.receipt",
      receipt_id: id,
      run_id: "run",
      subject: "local",
      idempotency_key: "sha256:abc",
      outcome,
      details: { value: "private-payload" },
    }),
  );
  return dest;
}

function snapshot(cwd) {
  return ["", ...fs.readdirSync(cwd, { recursive: true }).sort()].map((name) => {
    const { ino, size, ctimeNs } = fs.lstatSync(path.join(cwd, name), { bigint: true });
    return [name, ino, size, ctimeNs];
  });
}

function diagnose({ cwd, env }, { explicit = true, valid = true } = {}) {
  const before = snapshot(cwd);
  const args = [bin, "doctor", "--target", "./target", ...(explicit ? ["--config", file] : [])];
  function run(flags) {
    const child = spawnSync(process.execPath, [...args, ...flags], { cwd, env, encoding: "utf8" });
    assert.deepEqual(
      snapshot(cwd),
      before,
      "no receipt writes, store creation or target invocation",
    );
    assert.doesNotMatch(child.stdout + child.stderr, /private-payload/);
    assert.equal(child.status, valid ? 0 : 1, child.stderr || child.stdout);
    return child.stdout;
  }
  const report = JSON.parse(run(["--json"]));
  assert.equal(report.effect.effect, "read_only");
  assert.ok(report.runId);
  assert.deepEqual(report.mutations, []);
  const check = (id) => report.checks.find((entry) => entry.id === id);
  assert.equal(check("target.cli").status, "pass");
  assert.equal(check("config.shape").status, valid ? "pass" : "fail");
  const receipts = check("runtime.receipts");
  assert.equal(receipts.required, false);
  const human = run([]);
  assert.ok(
    human.includes(`${receipts.status} Mutation receipt store (optional): ${receipts.detail}`),
    human,
  );
  return receipts;
}

// Exercise the real test effect and store, without ever executing a suite or an act.
async function compareExecution(f, expected, ids) {
  const input = TEST_OPERATION.inputSchema.parse({ config: f.config });
  const context = mintOperationContext(TEST_OPERATION.id, TEST_OPERATION.effect, input, {
    cwd: f.cwd,
    env: f.env,
  });
  const settings = context.config.receipts;
  assert.equal(context.receiptStore.dir, expected);
  const locked = await context.receiptStore.list({ inDoubt: true });
  assert.deepEqual(
    locked.map((r) => r.receipt_id),
    ids,
  );
  const check = diagnose(f);
  assert.equal(check.data.dir, expected);
  assert.equal(check.data.ephemeralAccepted, settings.ephemeral);
  assert.equal(check.data.ephemeralDetected, settings.ephemeralDetected ?? null);
  assert.equal(check.data.inDoubt, ids.length);
  assert.deepEqual(
    check.data.receipts,
    locked.map(({ receipt_id, outcome, subject }) => ({ receipt_id, outcome, subject })),
  );
  assert.ok(check.detail.includes(expected));
  assert.equal(
    check.status,
    ids.length || (settings.ephemeralDetected && !settings.ephemeral) ? "warn" : "pass",
  );
  return check;
}

test("doctor observes a nested config's unresolved mutation instead of a clean cwd", async (t) => {
  const f = fixture(t);
  seed(f.store, "blocked");
  const check = await compareExecution(f, f.store, ["blocked"]);
  assert.match(check.detail, /blocked \(unknown\).*Inspect/);
  assert.match(check.data.source, /receipts.dir.*--config/);
});

test("doctor ignores a cwd lock when the configured store is clean", async (t) => {
  const f = fixture(t);
  seed(f.fallback, "unrelated");
  seed(f.store, "settled", "applied");
  await compareExecution(f, f.store, []);
});

test("a nested default follows --config, but the packaged sample never relocates receipts", async (t) => {
  const f = fixture(t, "");
  seed(f.fallback, "cwd");
  f.env.TEST_CAPABILITIES_RECEIPTS_DIR = "   ";
  await compareExecution(f, path.resolve(path.dirname(f.config), defaults), []);
  const check = diagnose(f, { explicit: false });
  assert.equal(check.status, "warn");
  assert.equal(check.data.dir, f.fallback);
  assert.equal(check.data.receipts[0].receipt_id, "cwd");
});

test("relative environment override wins from cwd; acceptance remains independent", async (t) => {
  const f = fixture(t, "receipts: {dir: local-store}\n");
  const store = path.join(f.cwd, "by-env");
  seed(f.store, "shadowed");
  seed(store, "pending", "attempting");
  f.env.TEST_CAPABILITIES_RECEIPTS_DIR = " by-env ";
  f.env.TEST_CAPABILITIES_RECEIPTS_EPHEMERAL = "1";
  const check = await compareExecution(f, store, ["pending"]);
  assert.equal(check.data.source, "TEST_CAPABILITIES_RECEIPTS_DIR");
});

test("an ephemeral refusal does not conceal an unresolved receipt", async (t) => {
  const f = fixture(t, "receipts: {dir: local-store}\n");
  f.env.TMPDIR = f.cwd;
  seed(f.store, "pending", "attempting");
  const check = await compareExecution(f, f.store, ["pending"]);
  assert.match(check.detail, /mutation_receipts_ephemeral/);
  assert.match(check.detail, /pending \(attempting\)/);
});

test("a damaged outcome is unknown, not permission to retry", async (t) => {
  const f = fixture(t);
  seed(f.store, "damaged", "bad-outcome");
  const check = await compareExecution(f, f.store, ["damaged"]);
  assert.match(check.detail, /damaged \(unknown\).*Do not retry/);
});

test("library doctor preserves run identity and rejects a different injected config", (t) => {
  const { cwd, env, store } = fixture(t);
  seed(store, "locked");
  const before = snapshot(cwd);
  const code = `
    import { mintOperationContext } from ${JSON.stringify(runtimeModuleUrl("core/run-context.js"))};
    import { DOCTOR_OPERATION, executeDoctorOperation } from ${JSON.stringify(runtimeModuleUrl("core/operations/doctor-operation.js"))};
    const input = { config: ${JSON.stringify(file)} };
    const ctx = mintOperationContext("doctor", DOCTOR_OPERATION.effect, input);
    console.log(JSON.stringify([ctx.runId, await executeDoctorOperation(input, ctx),
      await executeDoctorOperation({config: "other.yaml"}, ctx)]));
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    cwd,
    env,
    encoding: "utf8",
  });
  assert.equal(child.status, 0, child.stderr);
  const [id, report, mismatch] = JSON.parse(child.stdout);
  assert.deepEqual(snapshot(cwd), before);
  assert.equal(report.runId, id);
  assert.equal(report.checks.find((c) => c.id === "runtime.receipts").data.inDoubt, 1);
  assert.equal(mismatch.status, "fail");
  assertUncertain(mismatch.checks.find((c) => c.id === "runtime.receipts"));
});

function assertUncertain(check) {
  assert.equal(check.status, "warn");
  assert.notEqual(check.data?.inDoubt, 0);
  assert.doesNotMatch(check.detail, /0 receipts in doubt|unrelated|--supersede/);
  assert.match(check.detail, /not inspected|incomplete/i);
}

test("invalid receipts, broken YAML and missing config cannot bless a fallback", (t) => {
  const f = fixture(t, "receipts: {dir: [private-payload]}\n");
  seed(f.fallback, "unrelated");
  const invalid = () => assertUncertain(diagnose(f, { valid: false }));
  invalid();
  fs.writeFileSync(f.config, "receipts: [private-payload\n");
  invalid();
  fs.rmSync(f.config);
  invalid();
});

test("a non-directory or symlink store is not a clean, usable directory", (t) => {
  const f = fixture(t);
  fs.writeFileSync(f.store, "private-payload");
  assertUncertain(diagnose(f));
  fs.rmSync(f.store);
  seed(f.fallback, "unrelated");
  fs.symlinkSync(f.fallback, f.store, "dir");
  assertUncertain(diagnose(f));
});

test("a broken receipt cannot imply zero or hide a readable lock", (t) => {
  const f = fixture(t);
  fs.writeFileSync(seed(f.store, "bad"), "{private-payload");
  assertUncertain(diagnose(f));
  seed(f.store, "locked");
  const partial = diagnose(f);
  assertUncertain(partial);
  assert.match(partial.detail, /locked \(unknown\)/);
  assert.equal(partial.data.receipts[0].receipt_id, "locked");
});

test(
  "unreadable receipt and config fail visibly without reporting zero",
  { skip: process.getuid?.() === 0 || process.platform === "win32" },
  (t) => {
    const f = fixture(t);
    fs.chmodSync(seed(f.store, "denied"), 0);
    assertUncertain(diagnose(f));
    fs.chmodSync(f.config, 0);
    assertUncertain(diagnose(f, { valid: false }));
  },
);
