import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkShape } from "./helpers/check-shape.mjs";
import { HANG_BOUND_MS } from "./helpers/hang-bound.mjs";
import { runtimeEnv, runtimeModuleUrl } from "./helpers/runtime-dist.mjs";

const bin = fileURLToPath(new URL("../bin/test-capabilities", import.meta.url));
const schema = JSON.parse(
  fs.readFileSync(
    new URL("../schemas/testcapabilities.plan.v1.schema.json", import.meta.url),
    "utf8",
  ),
);
const name = "-a b;$(touch sentinel).yaml";
const flags = [`--config=${name}`];
const cli = { type: "cli-tester" };
const web = "http://127.0.0.1:5789";
const targets = { cli: "'./private-marker-tool'", web };
// Catch even swallowed errors. Permit reads of the trusted config and store,
// never tool bodies, default project config, spawned processes, writes or networking.
const guard = `data:text/javascript,${encodeURIComponent(`
  import child from 'node:child_process'; import fs from 'node:fs';
  import net from 'node:net'; import dns from 'node:dns';
  import {syncBuiltinESMExports} from 'node:module';
  function deny(){console.error(new Error('side effect').stack); process.exit(85)}
  for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork']) child[name]=deny;
  dns.lookup=dns.promises.lookup=dns.resolve=net.Socket.prototype.connect=globalThis.fetch=deny;
  for(const api of [fs,fs.promises]){
    for(const name of ['mkdir','mkdtemp','writeFile','appendFile','truncate','unlink','rename','rm','chmod','createWriteStream']){
      for(const key of [name,name+'Sync']) if(api[key]) api[key]=deny;
    }
    for(const key of ['readFile','readFileSync','createReadStream','open','openSync']){
      const original=api[key];
      if(original) api[key]=function(file,flags,...rest){
        if(/(private-marker-tool|test-capabilities.yaml)$/.test(String(file))) deny();
        if(key.startsWith('open') && (typeof flags==='string'?flags!=='r':flags&(fs.constants.O_WRONLY|fs.constants.O_RDWR|fs.constants.O_CREAT|fs.constants.O_TRUNC))) deny();
        return original.call(this,file,flags,...rest);
      };
    }
  }
  syncBuiltinESMExports();
`)}`;

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "plan-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const file = (name) => path.join(cwd, name);
  const write = (name, body, mode = 0o600) => fs.writeFileSync(file(name), body, { mode });
  const env = runtimeEnv({
    HOME: cwd,
    TMPDIR: cwd,
    PATH: cwd,
    CI: "",
    TEST_CAPABILITIES_RECEIPTS_DIR: "",
    TEST_CAPABILITIES_RECEIPTS_EPHEMERAL: "",
    TEST_CAPABILITIES_BOMBADIL_BIN: file("absent"),
    TEST_CAPABILITIES_BOMBADIL_REPO: file("absent-repo"),
    TEST_CAPABILITIES_SURF_BIN: file("absent"),
    TEST_CAPABILITIES_CDP_ENDPOINT: "off",
  });
  delete env.NODE_DISABLE_COMPILE_CACHE;
  write("private-marker-tool", '#!/bin/sh\necho "$*" >> invoked; echo "Usage: fixture"\n', 0o700);
  function suite(agents = { "private-marker": cli }, extra = {}) {
    write(
      name,
      JSON.stringify({
        name: "private-marker",
        version: "2.0",
        targets,
        agents,
        receipts: { dir: "store", ephemeral: true },
        mutation: { allowOrigins: [web] },
        ...extra,
      }),
    );
  }
  function run(args, exit = 0, guarded = true) {
    const result = spawnSync(process.execPath, [...(guarded ? ["--import", guard] : []), ...args], {
      cwd,
      env,
      encoding: "utf8",
      timeout: HANG_BOUND_MS,
    });
    assert.ifError(result.error);
    assert.equal(result.status, exit, `${result.stderr} ${result.stdout.slice(-1600)}`);
    if (guarded) {
      assert.doesNotMatch(result.stdout + result.stderr, /private-marker|--supersede/);
      assert.equal(fs.existsSync(file("invoked")), false);
    }
    return result.stdout;
  }
  function plan(expected, args = flags) {
    const before = fs.readdirSync(cwd, { recursive: true }).sort();
    const p = JSON.parse(run([bin, "plan", ...args, "--json"]));
    assert.deepEqual(fs.readdirSync(cwd, { recursive: true }).sort(), before);
    checkShape(schema, p, "plan");
    assert.equal(p.status, expected);
    assert.equal(p.effect, "read_only");
    assert.equal(p.targetEvidence, "not_checked");
    assert.equal(p.authorization, "not_granted");
    assert.ok(p.stopReasons.includes("authorization_required"));
    assert.equal(p.runId, undefined);
    if (expected !== "ready") assert.equal(p.candidate, null);
    for (const suggestion of p.suggestions) {
      assert.deepEqual(
        suggestion.argv,
        {
          compare_support: ["capabilities", "--json"],
          inspect_template_help: ["init", "--help"],
          inspect_browser_help: ["surf", "--help"],
        }[suggestion.id],
      );
    }
    return p;
  }
  function refuse(argv) {
    const out = JSON.parse(run([bin, ...argv], 1));
    assert.equal(out.error.code, "plan_mismatch");
  }
  return { file, write, suite, env, run, plan, refuse };
}

test("ordered ready plan and public API agree; only a separate guarded test executes literal argv", (t) => {
  const f = fixture(t);
  f.suite({ "private-marker": cli, disabled: { type: "surf", enabled: false } });
  const p = f.plan("ready");
  assert.deepEqual(p.stopReasons, ["authorization_required"]);
  assert.deepEqual(
    p.checks.map((s) => s.id),
    [
      "read_config",
      "check_dependencies",
      "confirm_authorization",
      "recheck_test",
      "assess_evidence",
    ],
  );
  for (const [i, s] of p.checks.entries()) {
    assert.deepEqual(s.dependsOn, i ? [p.checks[i - 1].id] : []);
  }
  assert.equal(p.agents.length, 1);
  assert.equal(p.agents[0].permission, "execute_exact_command_with_help");
  assert.match(p.agents[0].expectedEvidence, /--help/);
  assert.match(p.testEffect.reason, /assumed read-only/);
  const { argv } = p.candidate;
  assert.equal(p.candidate.id, "test");
  assert.equal(p.candidate.requiresAuthorization, true);
  assert.deepEqual(argv, ["test", ...flags, argv[2], "--json"]);
  assert.match(argv[2], /^--expect-plan=[0-9a-f]{64}$/);
  const human = f.run([bin, "plan", ...flags]);
  assert.match(
    human,
    /Plan: ready[\s\S]*permission: execute_exact_command_with_help[\s\S]*STOP: authorization_required/,
  );
  assert.doesNotMatch(human, /touch sentinel/);
  const code = `import {planTest} from ${JSON.stringify(runtimeModuleUrl("index.js"))}; console.log(JSON.stringify(await planTest({config:${JSON.stringify(name)}})))`;
  assert.deepEqual(JSON.parse(f.run(["--input-type=module", "-e", code])), p);
  const actual = JSON.parse(f.run([bin, ...argv], 0, false));
  assert.deepEqual(actual.effect, p.testEffect);
  assert.equal(actual.summary.determination.value, "verified");
  assert.ok(actual.runId);
  assert.equal(fs.readFileSync(f.file("invoked"), "utf8"), "--help\n");
  assert.ok(!fs.existsSync(f.file("sentinel")));
});

test("project hints are suggestions only, even when a config exists or a single surface is visible", (t) => {
  const f = fixture(t);
  f.write("test-capabilities.yaml", "private-marker");
  f.write(
    "package.json",
    JSON.stringify({ bin: "./private-marker-tool", scripts: { dev: "private-marker" } }),
  );
  const p = f.plan("blocked", []);
  assert.equal(p.project.status, "ambiguous");
  assert.ok(p.stopReasons.includes("project_ambiguous"));
  assert.equal(p.suggestions.length, 3);
  fs.unlinkSync(f.file("private-marker-tool")); // remove the separate executable-file hint
  f.write("package.json", JSON.stringify({ bin: "./private-marker-tool" }));
  const one = f.plan("blocked", ["."]);
  assert.equal(one.project.status, "hints");
  assert.ok(one.stopReasons.includes("config_required"));
  assert.equal(one.testEffect, null);
  assert.match(f.run([bin, "plan"]), /Project: hints[\s\S]*No test candidate/);
  for (const args of [
    [".", ...flags],
    [...flags, ...flags],
    ["--target", "private-marker"],
    ["--quick"],
    ["--grant"],
    ["--supersede-receipt", "private-marker"],
  ])
    assert.equal(
      JSON.parse(f.run([bin, "plan", ...args, "--json"], 1)).error.code,
      "unsupported_option",
    );
  assert.equal(
    JSON.parse(f.run([bin, "plan", "..", "--json"], 1)).error.code,
    "inspect_root_invalid",
  );
  for (const contents of [undefined, "bad: [private-marker"]) {
    if (contents) f.write(name, contents);
    const invalid = f.plan("blocked");
    assert.equal(invalid.project, null);
    assert.ok(invalid.stopReasons.includes("config_invalid"));
  }
});

test("no subset fallback for missing tools, unsupported agent, parked overlay or unprobed web", (t) => {
  const f = fixture(t);
  f.suite(undefined, { targets: { cli: "./absent" } });
  assert.ok(f.plan("blocked").stopReasons.includes("cli_not_executable"));
  f.suite({ one: cli, api: { type: "api-fuzzer" } });
  const unsupported = f.plan("blocked");
  assert.ok(unsupported.stopReasons.includes("agent_unsupported"));
  assert.equal(unsupported.agents[1].effect, null);
  f.suite(undefined, { quantum: { enabled: true } });
  assert.ok(f.plan("blocked").stopReasons.includes("quantum_parked"));
  f.suite({
    one: cli,
    two: { type: "surf" },
    three: { type: "bombadil" },
    four: { type: "terminal-fuzzer", terminal: { command: "./private-marker-tool" } },
  });
  const blocked = f.plan("blocked");
  assert.equal(blocked.testEffect.effect, "mutating");
  assert.equal(blocked.agents[0].status, "ready");
  for (const reason of ["surf_missing", "bombadil_missing", "web_unprobed"])
    assert.ok(blocked.stopReasons.includes(reason));
  f.write("tool", "#!/bin/sh\nexit 0\n", 0o700);
  f.env.TEST_CAPABILITIES_SURF_BIN = f.env.TEST_CAPABILITIES_BOMBADIL_BIN = f.file("tool");
  const p = f.plan("unknown");
  for (const reason of ["surf_unchecked", "bombadil_unchecked", "web_unprobed"])
    assert.ok(p.stopReasons.includes(reason));
  assert.equal(p.agents[2].permission, "mutate_allowed_web_origin");
  assert.ok(p.agents[2].dependencies.some((d) => d.code === "origin_listed"));
  assert.match(f.run([bin, "plan", ...flags]), /Plan: unknown[\s\S]*web_unprobed/);
});

test("guard refuses stale files, changed executable, missing tool and overrides before any action", (t) => {
  const f = fixture(t);
  f.suite();
  const { argv } = f.plan("ready").candidate;
  for (const add of [
    ["--target", "./private-marker-tool"],
    ["--quick"],
    ["--supersede-receipt", "never"],
  ])
    f.refuse([...argv, ...add]);
  f.refuse(["test", ...flags, "--expect-plan=", "--json"]);
  f.suite({ second: cli }); // still runnable, but not the same suite
  f.refuse(argv);
  f.suite({ web: { type: "bombadil" } });
  f.refuse(argv);
  f.write(name, "bad: [private-marker");
  f.refuse(argv);
  f.suite();
  f.write("private-marker-tool", "#!/bin/sh\necho replacement\n");
  f.refuse(argv);
  fs.unlinkSync(f.file("private-marker-tool"));
  f.refuse(argv);
});

test("new uncertainty locks even a previously ready proposal; no retry or receipt change", (t) => {
  const f = fixture(t);
  f.suite();
  const { argv } = f.plan("ready").candidate;
  fs.mkdirSync(f.file("store/run"), { recursive: true });
  f.write("store/run/broken.json", "private-marker");
  assert.ok(f.plan("unknown").stopReasons.includes("receipt_scan_incomplete"));
  f.refuse(argv);
  const lock = "store/run/unknown.json";
  const bytes = JSON.stringify({
    artifact_kind: "test-capabilities.mutation.receipt",
    run_id: "run",
    receipt_id: "unknown",
    subject: "private-marker",
    outcome: "unknown",
    idempotency_key: "sha256:abc",
  });
  f.write(lock, bytes);
  const before = fs.statSync(f.file(lock), { bigint: true });
  f.refuse(argv);
  assert.ok(f.plan("blocked").stopReasons.includes("receipt_in_doubt"));
  f.suite({ web: { type: "bombadil" } });
  const p = f.plan("blocked");
  assert.ok(p.stopReasons.includes("receipt_in_doubt"));
  assert.match(
    p.agents[0].dependencies.find((d) => d.code === "receipt_in_doubt").detail,
    /never retry/,
  );
  assert.equal(fs.statSync(f.file(lock), { bigint: true }).ctimeNs, before.ctimeNs);
  assert.equal(fs.readFileSync(f.file(lock), "utf8"), bytes);
});
