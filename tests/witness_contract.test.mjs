import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkShape } from "./helpers/check-shape.mjs";
import { importRuntimeModule, runtimeEnv } from "./helpers/runtime-dist.mjs";

const { beginBrowserWitness, WITNESS_SCHEMA_VERSION, WITNESS_REPORT_VERSION } =
  await importRuntimeModule("index.js");
const { canonicalDigest, canonicalJson } = await importRuntimeModule("core/canonical-json.js");
const { decodeWitness, gaps } = await importRuntimeModule("core/witness.js");
const cli = fileURLToPath(new URL("../bin/test-capabilities", import.meta.url));
const schema = (version) =>
  JSON.parse(fs.readFileSync(new URL(`../schemas/${version}.schema.json`, import.meta.url)));
const wire = schema(WITNESS_SCHEMA_VERSION);
const report = schema(WITNESS_REPORT_VERSION);
assert.equal(report.properties.witness.$ref, `${WITNESS_SCHEMA_VERSION}.schema.json`);
report.properties.witness = wire;
report.$defs = wire.$defs;
const sha = (value) => createHash("sha256").update(value).digest("hex");
const request = () => ({
  declared: {
    revision: "b".repeat(40),
    artifactSha256: sha("fixture"),
    preconditionsSha256: sha("clean"),
    resetId: randomUUID(),
    browserVersion: "145.0.1.2",
    origin: { kind: "fresh" },
  },
  button: "Open",
  requested: "Main",
  companions: ["Other"],
});
// Synthetic inputs isolate wire invariants. scripts/witness-browser-proof.sh uses real Chromium.
function setup(options = request()) {
  const observation = beginBrowserWitness(options);
  const scopeDigest = JSON.parse(
    observation.expression.slice(observation.expression.lastIndexOf('({"button"') + 1, -1),
  ).scopeDigest;
  const frame = {
    button: "visible",
    enabled: true,
    effects: ["hidden", "visible"],
    width: 800,
    height: 600,
  };
  const sample = {
    scopeDigest,
    before: frame,
    after: { ...frame, effects: ["visible", "hidden"] },
    action: "delivered",
    clickMs: 0,
    elapsedMs: 0,
    errors: { beforeClick: 0, afterClick: 1, rejectionsBefore: 0, rejectionsAfter: 0 },
  };
  return { sample, finish: observation.finish };
}
function make(options) {
  const { sample, finish } = setup(options);
  return finish(JSON.stringify(sample));
}
function inbox(t) {
  const cwd = fs.mkdtempSync(path.join(tmpdir(), "witness-"));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  const file = (name) => path.join(cwd, name);
  const put = (name, bytes) => fs.writeFileSync(file(name), bytes, { flag: "wx" });
  return { cwd, file, put };
}
const deny = `data:text/javascript,${encodeURIComponent(`
  import child from 'node:child_process';
  import fs from 'node:fs';
  import net from 'node:net';
  import dns from 'node:dns';
  import {syncBuiltinESMExports} from 'node:module';
  function deny(){process.exit(84)}
  for(const name of ['spawn','exec','execFile','fork','spawnSync','execSync','execFileSync'])child[name]=deny;
  dns.lookup=dns.promises.lookup=dns.resolve=net.Socket.prototype.connect=globalThis.fetch=deny;
  for(const mod of [fs,fs.promises]) for (const key of Object.keys(mod)) {
    if (/^(writeFile|appendFile|rename|unlink|mkdir|rm|createWriteStream|truncate|readdir|chmod|mkdtemp)/.test(key)) mod[key]=deny;
    if (/^(readFile|stat|lstat|access|open)(Sync)?$/.test(key)) {
      const original=mod[key];
      mod[key]=function(file,flags,...args){
        if(String(file).split('/').some(part=>['test-capabilities.yaml','receipts'].includes(part)))deny();
        if(key.startsWith('open') && (typeof flags==='string'?flags!=='r':flags&(fs.constants.O_WRONLY|fs.constants.O_RDWR|fs.constants.O_CREAT|fs.constants.O_TRUNC)))deny();
        return original.call(this,file,flags,...args);
      };
    }
  }
  syncBuiltinESMExports();
`)}`;
function run(cwd, args, expected = 0, json = true) {
  const child = spawnSync(
    process.execPath,
    ["--import", deny, cli, "witness", ...args, ...(json ? ["--json"] : [])],
    {
      cwd,
      timeout: 15000,
      encoding: "utf8",
      env: runtimeEnv({
        HOME: cwd,
        PATH: cwd,
        TMPDIR: cwd,
        NODE_DISABLE_COMPILE_CACHE: undefined,
        NODE_COMPILE_CACHE: undefined,
      }),
    },
  );
  assert.ifError(child.error);
  assert.equal(child.status, expected, `${args}: ${child.stderr} ${child.stdout.slice(0, 200)}`);
  const output = child.stdout + child.stderr;
  assert.doesNotMatch(output, /PRIVATE/);
  return json ? JSON.parse(output) : output;
}
function refuse(cwd, args, code) {
  const { error } = run(cwd, args, 1);
  assert.equal(error.code, code);
  const { details } = error;
  assert.equal(details.schemaVersion, WITNESS_REPORT_VERSION);
  assert.equal(details.authorization, "not_granted");
  assert.equal(details.effect, "read_only");
  assert.equal(details.evidence, null);
  assert.match(details.nextStep.instruction, /never retry/);
}
const verify = ({ runId, sha256 }) => ["verify", "a.json", "--run-id", runId, "--sha256", sha256];

test("explicit file only; inspect differs from independent verification; human, wire and JSON agree", (t) => {
  const { cwd, put, file } = inbox(t);
  const a = make();
  const options = request();
  options.declared.origin = {
    kind: "reproduction",
    originalRunId: a.pins.runId,
    originalSha256: a.pins.sha256,
  };
  const b = make(options);
  assert.notEqual(a.pins.runId, b.pins.runId);
  assert.equal(a.pins.sha256, sha(a.bytes));
  assert.doesNotMatch(a.bytes, /Open|Main|Other/);
  assert.deepEqual(fs.readdirSync(cwd), []);
  put("a.json", a.bytes);
  put("b.json", b.bytes);
  put("test-capabilities.yaml", "PRIVATE");
  const inspect = ["inspect", "a.json"];
  const first = run(cwd, inspect);
  assert.deepEqual(first, run(cwd, inspect));
  assert.deepEqual(first.witness, JSON.parse(a.bytes));
  assert.equal(first.pins, "not_checked");
  assert.equal(first.behavioralProof, "not_established");
  assert.equal(first.authorization, "not_granted");
  assert.equal(first.attribution, "declared_not_authenticated");
  assert.deepEqual(first.missing, []);
  assert.equal(first.references.effects[1].before, "/sample/before/effects/1");
  assert.equal(first.references.effects[0].after, "/sample/after/effects/0");
  assert.equal(first.reach, "observed_delivery");
  const checked = run(cwd, verify(a.pins));
  assert.equal(checked.pins, "matched_supplied");
  const copy = run(cwd, ["inspect", "b.json"]);
  assert.deepEqual(copy.witness.scope.declared, options.declared);
  for (const result of [first, checked, copy]) checkShape(report, result, "report");
  const human = run(cwd, verify(a.pins), 0, false);
  assert.match(human, /pins=matched_supplied; read_only; authorization=not_granted/);
  assert.match(human, /\/sample\/errors: .*"afterClick":1/);
  assert.match(human, /companion .* visible -> .* hidden/);
  assert.match(human, /No authenticity.*behavioral proof/);
  assert.equal(human, run(cwd, verify(a.pins), 0, false));
  for (const pins of [
    { ...a.pins, runId: b.pins.runId },
    { ...a.pins, sha256: b.pins.sha256 },
  ])
    refuse(cwd, verify(pins), "witness_identity");
  assert.deepEqual(fs.readdirSync(cwd), ["a.json", "b.json", "test-capabilities.yaml"]);
  assert.equal(fs.readFileSync(file("a.json"), "utf8"), a.bytes);
});

test("no implicit capture, ambiguous pins, path resolution or saved-result upgrade", (t) => {
  const { cwd, put, file } = inbox(t);
  const a = make();
  put("a.json", a.bytes);
  put("empty", "");
  put("large", "0".repeat(16385));
  put("saved", JSON.stringify({ schemaVersion: "testcapabilities.saved-result.v1" }));
  put("bad", "{PRIVATE");
  put("future", a.bytes.replace("witness.v1", "witness.v2"));
  fs.symlinkSync(file("a.json"), file("link"));
  fs.mkdirSync(file("dir"));
  for (const name of [
    "empty",
    "large",
    "dir",
    "link",
    "../a.json",
    file("a.json"),
    "file:a.json",
    "a.json\nPRIVATE",
    "missing",
  ])
    refuse(cwd, ["inspect", name], "witness_file");
  for (const name of ["saved", "future"]) refuse(cwd, ["inspect", name], "witness_schema");
  refuse(cwd, ["inspect", "bad"], "witness_invalid");
  for (const args of [
    [],
    ["bad", "a.json"],
    ["verify", "a.json"],
    ["inspect", "a.json", "--sha256", a.pins.sha256],
    [...verify(a.pins), "--run-id", a.pins.runId],
    ["inspect", "a.json", "--capture", "PRIVATE"],
    ["inspect", "a.json", "--retain-last"],
    ["inspect", "a.json", "PRIVATE"],
  ])
    refuse(cwd, args, "witness_usage");
  assert.match(run(cwd, ["inspect", "PRIVATE"], 1, false), /read_only.*witness_file/);
  assert.ok(!fs.existsSync(file("PRIVATE")));
  fs.linkSync(file("a.json"), file("alias"));
  refuse(cwd, ["inspect", "a.json"], "witness_file");
});

function resign({ contentDigest, ...body }) {
  return canonicalJson({ ...body, contentDigest: canonicalDigest(body) });
}
test("canonical integrity rejects edits and scope swaps; even a recomputed digest cannot match an external pin", (t) => {
  const { cwd, put } = inbox(t);
  const a = make();
  const doc = JSON.parse(a.bytes);
  const replacement = JSON.parse(make().bytes);
  const reversed = new Date(Date.parse(doc.scope.startedAt) - 1).toISOString();
  assert.throws(() => decodeWitness(Buffer.from(resign({ ...doc, finishedAt: reversed }))), {
    code: "witness_integrity",
  });
  put("swap", resign({ ...doc, sample: replacement.sample }));
  put("edit", a.bytes.replace('"afterClick":1', '"afterClick":0'));
  for (const name of ["swap", "edit"]) refuse(cwd, ["inspect", name], "witness_integrity");
  for (const bytes of [
    `${a.bytes}\n`,
    `{"scope":null,${a.bytes.slice(1)}`,
    a.bytes.replace('"elapsedMs":0', '"elapsedMs":1e9999'),
    resign({ ...doc, path: "PRIVATE" }),
    resign({ ...doc, sample: { ...doc.sample, raw: "PRIVATE" } }),
  ])
    assert.throws(() => decodeWitness(Buffer.from(bytes)), { code: "witness_invalid" });
  for (const change of [
    { errors: null },
    { action: "not_observed" },
    { clickMs: 1 },
    { before: { ...doc.sample.before, effects: ["absent", "visible"] } },
    { after: { ...doc.sample.after, effects: ["hidden"] } },
  ])
    assert.throws(
      () => decodeWitness(Buffer.from(resign({ ...doc, sample: { ...doc.sample, ...change } }))),
      { code: "witness_integrity" },
    );
  doc.sample.errors.afterClick = 0;
  put("a.json", resign(doc));
  assert.equal(run(cwd, ["inspect", "a.json"]).pins, "not_checked");
  refuse(cwd, verify(a.pins), "witness_identity");
});

test("missing observations are gaps, never zeros; not observed is not delivery", (t) => {
  const { cwd, put } = inbox(t);
  const { finish, sample } = setup();
  const missing = {
    ...sample,
    errors: null,
    clickMs: null,
    action: "not_observed",
    before: {
      ...sample.before,
      button: "ambiguous",
      enabled: null,
      effects: ["absent", "unavailable"],
    },
    after: { ...sample.after, width: 700, button: "absent", enabled: null },
  };
  const { bytes, pins } = finish(JSON.stringify(missing));
  put("a.json", bytes);
  const result = run(cwd, verify(pins));
  checkShape(report, result, "missing");
  assert.equal(result.reach, "not_established");
  assert.equal(result.witness.sample.errors, null);
  assert.deepEqual(result.missing, [
    "exceptions_unavailable",
    "click_not_observed",
    "button_ambiguous",
    "viewport_changed",
    "before_effect_0_absent",
    "before_effect_1_unavailable",
    "after_button_absent",
  ]);
  assert.deepEqual(
    gaps({ ...sample, before: { ...sample.before, enabled: false }, action: "multiple" }),
    ["click_multiple", "button_disabled"],
  );
});

test("no implicit scope, unbound, repeated, oversize or arbitrary samples", () => {
  for (const change of [
    { url: "PRIVATE" },
    { button: "#secret" },
    { companions: ["Main"] },
    { declared: { ...request().declared, revision: "HEAD" } },
  ])
    assert.throws(() => beginBrowserWitness({ ...request(), ...change }), {
      code: "witness_scope",
    });
  const { sample, finish } = setup();
  for (const data of [
    null,
    "PRIVATE",
    "0".repeat(16385),
    "{ }",
    JSON.stringify(sample),
    JSON.stringify({ ...sample, trace: "PRIVATE" }),
  ])
    assert.throws(() => setup().finish(data), { code: "witness_sample" });
  const text = JSON.stringify(sample);
  finish(text);
  assert.throws(() => finish(text), { code: "witness_sample" });
});
