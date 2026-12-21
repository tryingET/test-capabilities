import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkShape } from "./helpers/check-shape.mjs";
import { createFakeSurf } from "./helpers/fake-surf.mjs";
import { runtimeEnv, runtimeModuleUrl } from "./helpers/runtime-dist.mjs";

const bin = fileURLToPath(new URL("../bin/test-capabilities", import.meta.url));
const schema = JSON.parse(
  fs.readFileSync(
    new URL("../schemas/testcapabilities.doctor-test.v1.schema.json", import.meta.url),
    "utf8",
  ),
);
const cli = { type: "cli-tester" };
const surf = { type: "surf" };
const terminal = { type: "terminal-fuzzer" };
const bombadil = { type: "bombadil" };
const web = "http://127.0.0.1:5789";
const flags = ["--config", "suite.yaml"];
// No accidental HTTP, browser CDP, or DNS from the doctor process, even on a caught error.
const guard = `data:text/javascript,${encodeURIComponent(`
  import net from 'node:net'; import dns from 'node:dns';
  function deny(){console.error('unexpected network access');process.exit(86)}
  globalThis.fetch = net.Socket.prototype.connect = dns.lookup = dns.promises.lookup = deny;
`)}`;
function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "doctor-test-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const file = (name) => path.join(cwd, name);
  const env = runtimeEnv({
    HOME: cwd,
    PATH: cwd,
    TMPDIR: cwd,
    CI: "",
    TMP: "",
    TEMP: "",
    TEST_CAPABILITIES_RECEIPTS_DIR: "",
    TEST_CAPABILITIES_RECEIPTS_EPHEMERAL: "",
    TEST_CAPABILITIES_SURF_BIN: file("absent"),
    TEST_CAPABILITIES_SURF_BROWSER: "chromium",
    TEST_CAPABILITIES_BOMBADIL_BIN: file("absent"),
    TEST_CAPABILITIES_BOMBADIL_REPO: file("absent-repo"),
    TEST_CAPABILITIES_CDP_ENDPOINT: "off",
  });
  function executable(name, body) {
    fs.writeFileSync(file(name), `#!/bin/sh\n${body}\n`, { mode: 0o700 });
    return file(name);
  }
  executable("local cli", 'echo "$*" >> invoked; echo "Usage: local"');
  function suite(agents, targets = { cli: "'./local cli'", web }, extra = {}) {
    const config = {
      version: "2.0",
      name: "audit",
      targets,
      agents,
      receipts: { dir: "store", ephemeral: true },
      mutation: { allowOrigins: [web] },
      ...extra,
    };
    fs.writeFileSync(file("suite.yaml"), JSON.stringify(config));
  }
  function run(args, expected) {
    const child = spawnSync(process.execPath, ["--import", guard, ...args], {
      cwd,
      env,
      encoding: "utf8",
      timeout: 15000,
    });
    assert.ifError(child.error);
    assert.equal(
      child.status,
      expected,
      `${args.join(" ")}: ${child.stderr} ${child.stdout.slice(-1600)}`,
    );
    return child;
  }
  function diagnose(status, { target, intent = "test", config = flags, human = false } = {}) {
    const args = [
      bin,
      "doctor",
      ...config,
      "--for",
      intent,
      ...(target === undefined ? [] : ["--target", target]),
    ];
    const child = run(human ? args : [...args, "--json"], status === "ready" ? 0 : 1);
    assert.equal(fs.existsSync(file("invoked")), false, "no CLI invocation");
    assert.doesNotMatch(child.stdout + child.stderr, /private-marker|--supersede/);
    if (human) return child.stdout;
    const out = JSON.parse(child.stdout);
    assert.equal(out.operationId, "doctor");
    assert.equal(out.status, status === "ready" ? "pass" : "fail");
    assert.equal(out.summary.requiredFailed === 0, status === "ready");
    assert.equal(out.effect.effect, "read_only");
    assert.deepEqual(out.mutations, []);
    assert.ok(out.runId);
    assert.equal(out.input.target, undefined);
    const p = out.preflight;
    checkShape(schema, p, "preflight");
    assert.equal(p.status, status);
    assert.equal(p.operation, intent === "test" ? "test" : null);
    assert.equal(p.authorization, "not_granted");
    assert.equal(p.targetEvidence, "not_checked");
    assert.ok(p.nextActions.length);
    if (status === "ready")
      assert.ok(
        p.nextActions.some((a) => a.code === "confirm_authorization" && a.requiresAuthorization),
      );
    else assert.ok(p.nextActions.every((a) => a.code !== "confirm_authorization"));
    return p;
  }
  // Every `doctor --for test` that needs Bombadil probes this fake from a CLI child, on the
  // product's real 3000 ms budget (AK11338). The frozen clock of tests/helpers/frozen-budgets.mjs
  // cannot reach a child. A slower answer reports bombadil_incompatible: a "ready" or "unknown"
  // expectation then fails. A "blocked" one passes only if its code is still reported, and
  // duration_invalid of a Bombadil agent is not. Named CLI smoke: 'mixed suite keeps…'.
  function tool(version = "0.8.1") {
    env.TEST_CAPABILITIES_BOMBADIL_BIN = executable(
      "bombadil",
      `echo "$*" >> probes; echo 'bombadil ${version}'`,
    );
  }
  function browser(options) {
    const fake = createFakeSurf(options);
    t.after(fake.cleanup);
    env.TEST_CAPABILITIES_SURF_BIN = fake.path;
    return fake;
  }
  return { file, env, suite, diagnose, run, tool, browser, executable };
}
function dep(row, code, status, required = true) {
  const item = row.dependencies.find((d) => d.code === code);
  assert.ok(item, `${code}: ${JSON.stringify(row.dependencies)}`);
  assert.equal(item.status, status, code);
  assert.equal(item.required, required, code);
  return item;
}

test("generic doctor still passes missing implicit CLI; test preflight resolves quoted commands, PATH and effective overrides", (t) => {
  const f = fixture(t);
  f.suite({ one: cli, disabled: { ...surf, enabled: false } }, { cli: "./missing" });
  const generic = JSON.parse(f.run([bin, "doctor", ...flags, "--json"], 0).stdout);
  assert.equal(generic.preflight, undefined);
  assert.equal(generic.checks.find((c) => c.id === "external.surf").required, false);
  for (const target of [undefined, "./missing private-marker", "./"]) {
    const p = f.diagnose("blocked", { target });
    dep(p.agents[0], "cli_not_executable", "blocked");
    assert.equal(p.agents[0].overridden, !!target);
    assert.equal(p.nextActions[0].agent, "one");
  }
  const p = f.diagnose("ready", { target: "'local cli' private-marker" });
  assert.equal(p.agents.length, 1);
  assert.equal(p.agents[0].overridden, true);
  dep(p.agents[0], "cli_executable", "ready");
  dep(p, "bombadil_missing", "blocked", false);
  dep(p, "surf_missing", "blocked", false);
  assert.match(p.effect.reason, /assumed read-only/);
  dep(f.diagnose("blocked", { target: web }), "target_unused", "blocked");
  for (const target of ["'unterminated", "   ", "' '"])
    dep(f.diagnose("blocked", { target }).agents[0], "cli_invalid", "blocked");
  f.suite({ one: cli }, {});
  dep(f.diagnose("blocked").agents[0], "cli_missing", "blocked");
  f.suite({ one: cli });
  const ready = f.diagnose("ready");
  assert.equal(ready.agents[0].overridden, false);
  const actual = JSON.parse(f.run([bin, "test", ...flags, "--json"], 0).stdout);
  assert.deepEqual(ready.effect, actual.effect);
  assert.equal(actual.summary.health, "pass");
  assert.equal(
    fs.readFileSync(f.file("invoked"), "utf8"),
    "--help\n",
    "only separate test ran fixture",
  );
});

test("unsupported intent, missing/invalid config and unsupported suite never inherit package success", (t) => {
  const f = fixture(t);
  f.suite({ api: { type: "api-fuzzer" } }, { api: "https://api.invalid/private-marker" });
  dep(f.diagnose("blocked", { intent: "private-marker" }), "intent_unsupported", "blocked");
  dep(f.diagnose("blocked", { config: [] }), "config_required", "blocked");
  const p = f.diagnose("blocked");
  dep(p, "suite_unsupported", "blocked");
  dep(p.agents[0], "agent_unsupported", "blocked");
  assert.equal(p.agents[0].effect, null);
  assert.match(f.diagnose("blocked", { human: true }), /test: blocked[\s\S]*agent_unsupported/);
  f.suite({});
  dep(f.diagnose("blocked"), "suite_unsupported", "blocked");
  fs.writeFileSync(f.file("suite.yaml"), "broken: [private-marker");
  dep(f.diagnose("blocked"), "config_invalid", "blocked");
});

test("mixed suite keeps local results and worst effect; missing, fallback, incompatible and supported Bombadil are distinct", (t) => {
  const f = fixture(t);
  f.suite({
    one: cli,
    fuzz: bombadil,
    term: { ...terminal, terminal: { command: "./local cli" } },
  });
  const p = f.diagnose("blocked");
  assert.deepEqual(
    p.agents.map((a) => a.status),
    ["ready", "blocked", "blocked"],
  );
  assert.equal(p.effect.effect, "mutating");
  dep(p.agents[1], "bombadil_missing", "blocked");
  assert.equal(p.agents[2].target, "terminal.command");
  f.tool();
  f.env.TEST_CAPABILITIES_BOMBADIL_BIN = "";
  dep(f.diagnose("unknown").agents[1], "bombadil_unchecked", "unknown");
  assert.match(f.diagnose("unknown", { human: true }), /test: unknown[\s\S]*bombadil_unchecked/);
  assert.equal(fs.existsSync(f.file("probes")), false, "fallback never spawned");
  f.tool("private-marker");
  dep(f.diagnose("blocked").agents[1], "bombadil_incompatible", "blocked");
  for (const version of ["0.5.0", "0.8.1"]) {
    f.tool(version);
    const ok = f.diagnose("ready");
    assert.equal(dep(ok.agents[2], "bombadil_supported", "ready").dialect, version);
    dep(ok.agents[1], "origin_listed", "ready");
    dep(ok.agents[2], "receipt_scan_clear", "ready");
    assert.match(ok.limitations.join(" "), /fuzzers alone cannot verify/);
  }
  assert.equal(
    fs.readFileSync(f.file("probes"), "utf8"),
    "--version\n".repeat(3),
    "one probe per request, no action",
  );
  assert.equal(fs.existsSync(f.file("store")), false);
  const denied = f.diagnose("blocked", { target: "https://example.invalid/private-marker" });
  dep(denied.agents[1], "origin_not_allowed", "blocked");
  assert.ok(
    denied.nextActions.some(
      (a) => a.agent === "fuzz" && a.code === "origin_not_allowed" && a.requiresAuthorization,
    ),
  );
});

test("a diagnostic tool that aliases the CLI target must not run, even for an earlier sensor", (t) => {
  const f = fixture(t);
  fs.linkSync(f.file("local cli"), f.file("hard-link"));
  fs.symlinkSync(f.file("local cli"), f.file("sym-link"));
  f.env.TEST_CAPABILITIES_BOMBADIL_BIN = f.file("hard-link");
  f.env.TEST_CAPABILITIES_SURF_BIN = f.file("sym-link");
  f.suite({ one: surf, two: bombadil, three: cli });
  const p = f.diagnose("blocked");
  for (const a of p.agents.slice(0, 2)) dep(a, "tool_is_target", "blocked");
});

test("Surf mechanisms, selected browser and CDP policy are separate; mixed required/optional observations share only the probes", (t) => {
  const f = fixture(t);
  f.suite({ s: surf });
  dep(f.diagnose("blocked").agents[0], "surf_missing", "blocked");
  f.browser({ mode: "upstream" });
  dep(f.diagnose("blocked").agents[0], "surf_mechanisms_missing", "blocked");
  f.browser({ doctor: "socket-missing" });
  dep(f.diagnose("blocked").agents[0], "surf_browser_failed", "blocked");
  f.env.TEST_CAPABILITIES_SURF_BIN = f.executable("bad", "echo private-marker; exit 1");
  dep(f.diagnose("unknown").agents[0], "surf_probe_failed", "unknown");
  const fake = f.browser();
  const optional = { ...surf, observation: { a11ySnapshot: "optional" } };
  const required = { ...surf, observation: { a11ySnapshot: "required" } };
  f.suite({ optional, required });
  const p = f.diagnose("blocked");
  assert.deepEqual(fake.calls(), [["--help-full"], ["doctor", "--browser", "chromium", "--json"]]);
  assert.deepEqual(
    p.agents.map((a) => a.status),
    ["ready", "blocked"],
  );
  dep(p.agents[0], "a11y_endpoint_invalid", "blocked", false);
  dep(p.agents[1], "a11y_endpoint_invalid", "blocked");
  f.env.TEST_CAPABILITIES_CDP_ENDPOINT = "http://127.0.0.1:9222";
  dep(f.diagnose("unknown").agents[1], "a11y_unchecked", "unknown");
  f.suite({ optional });
  const ok = f.diagnose("ready");
  dep(ok.agents[0], "surf_browser", "ready");
  dep(ok.agents[0], "surf_mechanisms", "ready");
  dep(ok.agents[0], "a11y_unchecked", "unknown", false);
  dep(ok.agents[0], "web_syntax_only", "ready");
  dep(
    f.diagnose("unknown", { target: "https://never.invalid/private-marker" }).agents[0],
    "web_reserved",
    "unknown",
  );
  dep(
    f.diagnose("blocked", { target: "file:///private-marker" }).agents[0],
    "web_invalid",
    "blocked",
  );
  f.suite({ s: surf }, {});
  dep(f.diagnose("blocked").agents[0], "web_missing", "blocked");
  assert.ok(fake.calls().every(([command]) => ["--help-full", "doctor"].includes(command)));
});

test("a partial scan cannot hide an unknown outcome or authorize replay; preflight never writes or supersedes", (t) => {
  const f = fixture(t);
  f.tool();
  f.suite({ t: terminal }, { cli: "./local cli" }, { receipts: { dir: "store" } });
  dep(f.diagnose("blocked").agents[0], "receipt_ephemeral", "blocked");
  f.suite({ t: terminal }, { cli: "./local cli" });
  const dir = f.file("store/run");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "bad.json"), "private-marker");
  dep(f.diagnose("unknown").agents[0], "receipt_scan_incomplete", "unknown");
  const lock = path.join(dir, "unknown.json");
  const bytes = JSON.stringify({
    artifact_kind: "test-capabilities.mutation.receipt",
    run_id: "run",
    receipt_id: "unknown",
    subject: "private-marker",
    outcome: "unknown",
    idempotency_key: "sha256:abc",
  });
  fs.writeFileSync(lock, bytes);
  const before = fs.statSync(lock, { bigint: true });
  const p = f.diagnose("blocked");
  dep(p.agents[0], "receipt_in_doubt", "blocked");
  assert.ok(
    p.nextActions.some(
      (a) =>
        a.code === "receipt_in_doubt" &&
        a.requiresAuthorization &&
        a.instruction.includes("never retry"),
    ),
  );
  f.suite({ one: cli });
  dep(f.diagnose("ready"), "receipt_in_doubt", "blocked", false);
  assert.equal(fs.statSync(lock, { bigint: true }).ctimeNs, before.ctimeNs);
  assert.equal(fs.readFileSync(lock, "utf8"), bytes);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["bad.json", "unknown.json"]);
});

test("duration, quantum, and Bombadil replay options are checked without allocating a trace", (t) => {
  const f = fixture(t);
  f.tool();
  f.suite({ a: { ...cli, duration: "0" }, b: { ...bombadil, duration: "100ms" } });
  for (const a of f.diagnose("blocked").agents) dep(a, "duration_invalid", "blocked");
  f.suite(
    { a: cli },
    { web, cli: "'./local cli'" },
    { quantum: { enabled: true, timeout: "bad" } },
  );
  dep(f.diagnose("blocked"), "duration_invalid", "blocked");
  for (const options of [
    { reproduceTrace: "absent.trace" },
    { outputPath: "suite.yaml" },
    { command: "test-external" },
  ]) {
    f.suite({ b: { ...bombadil, bombadil: options } });
    dep(f.diagnose("blocked").agents[0], "bombadil_options_invalid", "blocked");
  }
  f.suite({ b: { ...bombadil, duration: "1s", bombadil: { outputPath: "new.trace" } } });
  f.diagnose("ready");
  assert.equal(fs.existsSync(f.file("new.trace")), false);
});

test("direct doctor API uses one private snapshot per run; later calls cannot reuse it", (t) => {
  const f = fixture(t);
  f.suite({ one: cli });
  const code = `
    import fs from 'node:fs';
    import {mintOperationContext} from ${JSON.stringify(runtimeModuleUrl("core/run-context.js"))};
    import {DOCTOR_OPERATION,executeDoctorOperation} from ${JSON.stringify(runtimeModuleUrl("core/operations/doctor-operation.js"))};
    const input={config:"suite.yaml",for:"test"};
    const ctx=mintOperationContext("doctor",DOCTOR_OPERATION.effect,input);
    fs.writeFileSync(input.config,"private-marker");
    console.log(JSON.stringify([ctx.runId,await executeDoctorOperation(input,ctx),await executeDoctorOperation(input,ctx),await executeDoctorOperation(input)]));`;
  const { stdout } = f.run(["--input-type=module", "-e", code], 0);
  assert.doesNotMatch(stdout, /private-marker|local cli/);
  const [id, first, reused, fresh] = JSON.parse(stdout);
  assert.equal(first.runId, id);
  assert.equal(first.preflight.status, "ready");
  for (const out of [reused, fresh]) dep(out.preflight, "config_invalid", "blocked");
});

test("exit 1 still flushes a complete machine-readable report beyond a pipe buffer", (t) => {
  const f = fixture(t);
  f.suite(Object.fromEntries(Array.from({ length: 350 }, (_, i) => [`cli${i}`, cli])), {
    cli: "./absent",
  });
  const p = f.diagnose("blocked");
  assert.equal(p.agents.length, 350);
  assert.equal(p.nextActions.at(-1).agent, "cli349");
});

test("refuse ignored overrides and flag the exact unsupported suite setting", (t) => {
  const f = fixture(t);
  f.tool();
  f.suite({ term: { ...terminal, terminal: { command: "./local cli" } } });
  for (const target of ["./absent", ""]) {
    const p = f.diagnose("blocked", { target });
    dep(p, "target_unused", "blocked");
    assert.equal(p.agents[0].overridden, false);
  }
  for (const [section, settings] of [
    ["chaos", { enabled: true }],
    ["intelligence", { prediction: true }],
  ]) {
    f.suite({ one: cli }, undefined, { [section]: settings });
    assert.match(
      dep(f.diagnose("blocked"), "suite_unsupported", "blocked").detail,
      new RegExp(section),
    );
  }
  f.env.TEST_CAPABILITIES_PACKAGE_ROOT = f.file(".");
  fs.copyFileSync(new URL("../package.json", import.meta.url), f.file("package.json"));
  f.suite({ one: cli });
  dep(f.diagnose("blocked"), "package_unhealthy", "blocked");
});

test("resolve literal command paths like spawn, including parent components after symlinks", (t) => {
  const f = fixture(t);
  fs.mkdirSync(f.file("real/child"), { recursive: true });
  fs.symlinkSync("real/child", f.file("link"));
  f.suite({ one: cli }, { cli: "'./link/../local cli'" });
  dep(f.diagnose("blocked").agents[0], "cli_not_executable", "blocked");
  fs.linkSync(f.file("local cli"), f.file("real/alias"));
  f.suite({ one: cli, two: bombadil }, { web, cli: "./link/../alias" });
  f.env.TEST_CAPABILITIES_BOMBADIL_BIN = f.file("local cli");
  dep(f.diagnose("blocked").agents[1], "tool_is_target", "blocked");
});

test("unusable browser diagnostics cannot report ready even with working mechanisms", (t) => {
  const f = fixture(t);
  f.suite({ s: surf });
  for (const response of [
    '{"ok":true,"checks":[{"status":"fail"}]}',
    '{"ok":true,"checks":[null]}',
  ]) {
    f.env.TEST_CAPABILITIES_SURF_BIN = f.executable(
      "fake",
      `if [ "$1" = --help-full ]; then printf 'surf v2.20.0\\nwait.ready\\nextract\\n'; else echo '${response}'; fi`,
    );
    const malformed = response.includes("null");
    const row = f.diagnose(malformed ? "unknown" : "blocked").agents[0];
    dep(row, "surf_mechanisms", "ready");
    dep(
      row,
      malformed ? "surf_probe_failed" : "surf_browser_failed",
      malformed ? "unknown" : "blocked",
    );
  }
});
