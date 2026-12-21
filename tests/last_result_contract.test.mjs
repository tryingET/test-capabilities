import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { legacyScript } from "./helpers/legacy-bombadil.mjs";
import { runtimeEnv } from "./helpers/runtime-dist.mjs";

// Also run, unmodified, with the installed bin and an isolated environment.
const packed = process.env.AX_PACKED_BIN;
const bin = packed ?? new URL("../bin/test-capabilities", import.meta.url).pathname;
const secret = `private-${randomUUID()}`;
const retain = ["test", "--retain-last", "--json"];
const normal = ["test", "--json"];
const last = ["explain", "--last", "--json"];
const read = (file) => fs.readFileSync(file, "utf8");
const mode = (file) => fs.statSync(file).mode & 0o7777;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const preload = (source) => ["--import", `data:text/javascript,${encodeURIComponent(source)}`];

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `ax-${secret}-`));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "project");
  fs.mkdirSync(dir, { mode: 0o700 });
  const folder = path.join(dir, ".test-capabilities-last");
  const current = path.join(folder, "current");
  const pending = path.join(folder, "pending");
  const config = path.join(dir, "test-capabilities.yaml");
  const tool = path.join(dir, secret);
  const binary = path.join(dir, "fake-bombadil");
  const env = {
    ...(packed ? process.env : runtimeEnv()),
    TEST_CAPABILITIES_BOMBADIL_BIN: binary,
    TEST_CAPABILITIES_RECEIPTS_DIR: "",
    TEST_CAPABILITIES_RECEIPTS_EPHEMERAL: "0",
  };
  function configure(type = "cli-tester", receipts = "receipts") {
    fs.writeFileSync(
      config,
      JSON.stringify({
        version: "2.0",
        name: secret,
        targets: { cli: tool },
        agents: { [secret]: { type } },
        receipts: { dir: receipts, ephemeral: true },
      }),
    );
  }
  function script(body, file = tool) {
    fs.writeFileSync(file, legacyScript(`#!/bin/sh\necho called >> "$0.log"\n${body}\n`), {
      mode: 0o700,
    });
  }
  configure();
  script(`echo ${secret}; echo ${secret} >&2`);
  const options = { cwd: dir, env, timeout: 20000, encoding: "utf8" };
  function raw(args, extra = []) {
    return spawnSync(process.execPath, [...extra, bin, ...args], options);
  }
  function run(args, expected = 0, extra = []) {
    const { status, stdout, stderr } = raw(args, extra);
    if (args !== normal) assert.ok(!(stdout + stderr).includes(secret), "leaked private data");
    assert.equal(status, expected, stdout + stderr);
    return { stdout, stderr };
  }
  function refuse(code, args = last, extra = []) {
    const { stdout, stderr } = run(args, 1, extra);
    assert.equal(stderr, "");
    const response = JSON.parse(stdout);
    assert.equal(response.error?.code, code, stdout);
    assert.equal(response.saved, undefined);
    assert.equal(response.determination, undefined);
    assert.equal(response.error.details.authorization, "not_granted");
    return response.error;
  }
  function save(expected = "verified", args = retain) {
    const { stdout, stderr } = run(args, expected === "verified" ? 0 : 1);
    const doc = JSON.parse(stdout);
    assert.equal(doc.schemaVersion, "testcapabilities.saved-result.v1");
    assert.equal(doc.determination.value, expected, stdout);
    assert.deepEqual(JSON.parse(stderr), { runId: doc.runId, sha256: digest(stdout) });
    assert.deepEqual(fs.readdirSync(folder), ["current"]);
    assert.equal(mode(folder), 0o700);
    assert.equal(mode(current), 0o600);
    const stored = read(current);
    assert.ok(!stored.includes(secret));
    assert.ok(!stored.includes(dir));
    assert.match(
      stored.slice(0, 170),
      new RegExp(`^v1 ${doc.runId} ${digest(stdout)} [a-f0-9]{64}\\n$`),
    );
    assert.equal(stored.slice(170), stdout);
    const explanation = run(last);
    assert.equal(explanation.stderr, "");
    const report = JSON.parse(explanation.stdout);
    assert.deepEqual(report.saved, doc);
    assert.equal(report.sha256, digest(stdout));
    assert.equal(report.scope, "historical_only");
    assert.equal(report.authorization, "not_granted");
    assert.ok(report.uncertainty.some((s) => s.includes("not independently authenticated")));
    return doc;
  }
  return {
    root,
    dir,
    folder,
    current,
    pending,
    config,
    tool,
    binary,
    configure,
    script,
    options,
    raw,
    run,
    refuse,
    save,
  };
}

test("default is stateless; one opt-in result replaces another; opt-out invalidates before execution", (t) => {
  const f = project(t);
  f.refuse("last_result_missing");
  assert.ok(JSON.parse(f.run(normal).stdout).result);
  assert.equal(fs.existsSync(f.folder), false);
  const first = f.save();
  f.script(`echo ${secret} >&2; exit 7`);
  const second = f.save("failed");
  assert.notEqual(first.runId, second.runId);
  assert.ok(!read(f.current).includes(first.runId));
  f.script(`test ! -e '${f.current}' && test -f '${f.pending}' && echo ok`);
  assert.ok(JSON.parse(f.run(normal).stdout).result);
  f.refuse("last_result_missing");
  assert.deepEqual(fs.readdirSync(f.folder), []);
  assert.equal(read(`${f.tool}.log`), "called\n".repeat(4));
});

test("guarded CLI test binds the same run; local explanation needs neither config, target nor receipts", (t) => {
  const f = project(t);
  const plan = JSON.parse(f.run(["plan", "--config", "test-capabilities.yaml", "--json"]).stdout);
  const { runId } = f.save("verified", [...plan.candidate.argv, "--retain-last"]);
  fs.unlinkSync(f.config);
  fs.unlinkSync(f.tool);
  fs.writeFileSync(path.join(f.dir, "receipts"), secret);
  const before = fs.statSync(f.current, { bigint: true });
  assert.equal(JSON.parse(f.run(last).stdout).saved.runId, runId);
  assert.equal(fs.statSync(f.current, { bigint: true }).ctimeNs, before.ctimeNs);
  assert.equal(read(`${f.tool}.log`), "called\n");
});

test("retention and lookup require unambiguous, explicit selectors", (t) => {
  const f = project(t);
  for (const args of [
    [...retain, "--capture"],
    [...retain, "--retain-last"],
    [...retain, "--supersede-receipt", secret],
    [...retain, secret],
    [...last, "--last"],
    [...last, "--sha256", secret],
    [...last, "--run-id", secret],
    [...last, secret],
  ])
    f.refuse("unsupported_option", args);
  for (const args of [last, retain])
    assert.match(f.run(args.slice(0, -1), 1).stderr, /unsupported_option/);
  assert.equal(fs.existsSync(f.folder), false);
  assert.equal(fs.existsSync(`${f.tool}.log`), false);
});

test("physical cwd aliases converge; foreign configs, relocated slots and copied bytes fail closed", (t) => {
  const a = project(t),
    b = project(t);
  const alias = path.join(a.root, "alias");
  fs.symlinkSync(a.dir, alias);
  a.options.cwd = alias;
  const doc = a.save();
  a.options.cwd = a.dir;
  assert.equal(JSON.parse(a.run(last).stdout).saved.runId, doc.runId);
  b.refuse("last_result_missing");
  b.refuse("last_result_unsafe", [...retain, "--config", a.config]);
  fs.symlinkSync(a.config, path.join(b.dir, "external"));
  b.refuse("last_result_unsafe", [...retain, "--config", "external"]);
  assert.equal(fs.existsSync(b.folder), false);
  fs.symlinkSync(a.folder, b.folder);
  b.refuse("last_result_unsafe");
  b.refuse("last_result_unsafe", retain);
  fs.unlinkSync(b.folder);
  fs.renameSync(a.folder, b.folder);
  b.refuse("last_result_unsafe");
  fs.renameSync(b.folder, a.folder);
  fs.mkdirSync(b.folder, { mode: 0o700 });
  fs.copyFileSync(a.current, b.current);
  b.refuse("last_result_unsafe");
  b.refuse("last_result_unsafe", retain);
  assert.equal(read(`${a.tool}.log`), "called\n");
  assert.equal(fs.existsSync(`${b.tool}.log`), false);
});

test("insecure modes, symlinks, extra hard links and a ledger alias never permit reading or replacing", (t) => {
  const f = project(t);
  f.save();
  const original = read(f.current);
  function unsafe() {
    f.refuse("last_result_unsafe");
    f.refuse("last_result_unsafe", retain);
  }
  for (const [file, bad] of [
    [f.dir, 0o770],
    [f.folder, 0o750],
    [f.current, 0o640],
  ]) {
    const old = mode(file);
    fs.chmodSync(file, bad);
    unsafe();
    fs.chmodSync(file, old);
  }
  const other = path.join(f.dir, "other");
  fs.linkSync(f.current, other);
  unsafe();
  fs.unlinkSync(other);
  fs.renameSync(f.current, other);
  fs.symlinkSync(other, f.current);
  unsafe();
  fs.unlinkSync(f.current);
  fs.renameSync(other, f.current);
  fs.symlinkSync(f.folder, other);
  f.configure("cli-tester", "other/nested");
  f.refuse("last_result_unsafe", retain);
  assert.equal(read(f.current), original);
  assert.equal(read(`${f.tool}.log`), "called\n");
});

test("24-hour read limit, replaced inode, wrong run, corrupt payload, and partial publications cannot become proof", (t) => {
  const f = project(t);
  const { runId } = f.save();
  const original = read(f.current);
  f.refuse("last_result_expired", last, preload("const now=Date.now();Date.now=()=>now+86401000"));
  assert.equal(read(f.current), original);
  for (const [bytes, code] of [
    ["", "last_result_unsafe"],
    [original.slice(0, 50), "last_result_unsafe"],
    [original.replace(runId, randomUUID()), "last_result_unsafe"],
    [original.slice(0, -2), "saved_result_invalid"],
    [original + secret, "saved_result_invalid"],
    [original.replace("verified", "failed"), "saved_result_invalid"],
  ]) {
    fs.writeFileSync(f.current, bytes);
    f.refuse(code);
  }
  fs.writeFileSync(f.current, original);
  fs.renameSync(f.current, path.join(f.dir, "old"));
  fs.writeFileSync(f.current, original, { mode: 0o600 });
  f.refuse("last_result_unsafe");
});

test("concurrent writer loses before target; reader refuses while a live writer holds the slot", async (t) => {
  const f = project(t);
  const prior = f.save();
  const release = path.join(f.dir, "release");
  f.script(`while [ ! -e '${release}' ]; do /bin/sleep 0.02; done; echo done`);
  const child = spawn(process.execPath, [bin, ...retain], f.options);
  const exit = once(child, "close");
  try {
    for (let i = 0; i < 500 && read(`${f.tool}.log`) === "called\n"; i++) await wait(10);
    assert.equal(read(`${f.tool}.log`), "called\ncalled\n");
    assert.equal(fs.existsSync(f.current), false);
    assert.equal(mode(f.pending), 0o600);
    assert.equal(read(f.pending), "");
    f.refuse("last_result_pending");
    f.refuse("last_result_pending", retain);
  } finally {
    fs.writeFileSync(release, "");
    assert.deepEqual(await exit, [0, null]);
  }
  assert.notEqual(JSON.parse(f.run(last).stdout).saved.runId, prior.runId);
  assert.equal(read(`${f.tool}.log`), "called\ncalled\n");
});

test("a partial write after execution is a runtime fault; even a complete older current cannot mask pending", (t) => {
  const f = project(t);
  f.save();
  const previous = path.join(f.dir, "previous");
  fs.renameSync(f.current, previous);
  const inject = preload(`import fs from 'node:fs';const write=fs.writeFileSync;
    fs.writeFileSync=function(file,data,...rest){
      if(typeof file==='number' && String(data).startsWith('v1 ')){
        write(file,data.slice(0,60));throw Error('${secret}');
      }
      return write(file,data,...rest);
    }`);
  const error = f.refuse("last_result_write_failed", retain, inject);
  assert.equal(error.details.kind, "runtime_fault");
  assert.equal(read(f.pending).length, 60);
  assert.equal(fs.existsSync(f.current), false);
  fs.renameSync(previous, f.current);
  f.refuse("last_result_pending");
  assert.equal(read(`${f.tool}.log`), "called\ncalled\n");
});

// CLI smoke by necessity: the run kills its own process, and this file also runs against the
// packed bin. It keeps the product's real budgets (AK11338). A fake that answers --version after
// 3000 ms settles the receipt `failed`, not `unknown`, and its action never runs. Nothing here
// waits for a budget to expire.
for (const request of [retain, normal]) {
  test(`interrupted mutating ${request.join(" ")} hides prior success without touching the unknown receipt`, (t) => {
    const f = project(t);
    f.save();
    f.configure("terminal-fuzzer");
    f.script("exit 0", f.binary);
    // Kill only this owned process after the fake action has settled unknown,
    // immediately before it can publish (or remove the opt-out barrier).
    const interrupt = preload(`import fs from 'node:fs';
      for(const key of ['renameSync','unlinkSync']){
        const original=fs[key];fs[key]=function(file,...args){
          if(String(file).endsWith('/pending'))process.kill(process.pid,'SIGKILL');
          return original(file,...args);
        }
      }`);
    assert.equal(f.raw(request, interrupt).signal, "SIGKILL");
    assert.equal(fs.existsSync(f.current), false);
    assert.equal(fs.existsSync(f.pending), true);
    const ledger = path.join(f.dir, "receipts");
    const [run] = fs.readdirSync(ledger).filter((s) => !s.startsWith("."));
    const [name] = fs.readdirSync(path.join(ledger, run));
    const file = path.join(ledger, run, name);
    const before = read(file);
    assert.equal(JSON.parse(before).outcome, "unknown");
    f.refuse("last_result_pending");
    assert.equal(read(file), before);
    assert.equal(read(`${f.binary}.log`), "called\n");
  });
}

// Named CLI smoke for a Bombadil-backed --retain-last and explain --last. Same residue as above:
// a --version answer after 3000 ms saves `failed`, not `indeterminate`.
test("a completed uncertain effect remains indeterminate and carries the operator stop instruction", (t) => {
  const f = project(t);
  f.configure("terminal-fuzzer");
  f.script("exit 0", f.binary);
  const saved = f.save("indeterminate");
  assert.equal(saved.observed.effectUnresolved, true);
  const report = JSON.parse(f.run(last).stdout);
  assert.ok(
    report.nextSteps.some(
      (s) => s.actor === "operator" && s.instruction.includes("Preserve the lock"),
    ),
  );
  assert.equal(read(`${f.binary}.log`), "called\n");
});
