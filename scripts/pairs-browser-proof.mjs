// Run through pairs-browser-proof.sh only. No retries, substitution or resumption.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { checkShape } from "../tests/helpers/check-shape.mjs";
import { pairsCommand } from "./guide-contract.mjs";

import { installedVerifier } from "./pairs-browser-check.mjs";

const [, , optIn, work] = process.argv;
assert.equal(process.argv.length, 4);
assert.equal(optIn, "--authorize-six-controls");
assert.equal(fs.realpathSync(work), work);
assert.match(work, /\/pairs-pack-[A-Za-z0-9]{8}$/);
const install = `${work}/correction`;
const root = `${install}/node_modules/test-capabilities`;
const entry = `${root}/examples/demo/pairs.mjs`;
const authorize = "--authorize-disposable-series";
const read = (file) => fs.readFileSync(file, "utf8");
const json = (file) => JSON.parse(read(file));
const record = (file, data) =>
  fs.writeFileSync(file, data, { flag: "wx", mode: 0o600, flush: true });
const schemaFile = "schemas/testcapabilities.pairs.v1.schema.json";
const schema = json(`${root}/${schemaFile}`);
const verify = installedVerifier(work);
assert.deepEqual(fs.readdirSync(install), ["node_modules"]);
fs.mkdirSync(`${work}/pins`, { mode: 0o700 });

function run(cmd, args, cwd, timeout = 5000) {
  const result = spawnSync(cmd, args, { cwd, timeout, killSignal: "SIGKILL", encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}
function refusals() {
  const cwd = `${work}/unsafe`;
  fs.mkdirSync(cwd);
  fs.mkdirSync(`${cwd}/pairs`);
  record(`${cwd}/pairs/series.lock`, "prior");
  for (const [args, reason] of [
    [["correction"], "invocation_refused"],
    [["correction", authorize, "--input", "other"], "invocation_refused"],
    [["missing", authorize], "unsafe_reset"],
  ]) {
    for (const format of [[], ["--json"]]) {
      const p = run(process.execPath, [entry, ...args, ...format], cwd);
      assert.equal(p.status, 1);
      assert.equal(p.stderr, "");
      if (format.length) {
        const r = JSON.parse(p.stdout);
        checkShape(schema, r, "refusal");
        assert.equal(r.reason, reason);
        assert.equal(r.effect, "none");
        assert.equal(r.authorization, "not_granted");
        assert.deepEqual(r.evidence, []);
      } else {
        assert.ok(p.stdout.includes(`STOPPED | ${reason}`));
        assert.match(p.stdout, /Effect: none; authorization: not_granted/);
        assert.match(p.stdout, /never retry/);
      }
      assert.deepEqual(fs.readdirSync(`${cwd}/pairs`), ["series.lock"]);
      assert.equal(read(`${cwd}/pairs/series.lock`), "prior");
    }
  }
  console.log("PASS: packed refusals; prior lock intact");
}
function exercise(name) {
  const cwd = `${work}/${name}`;
  const human = name === "suppression";
  if (name !== "correction") fs.mkdirSync(cwd, { mode: 0o700 });
  const [cmd, ...args] =
    name === "correction"
      ? pairsCommand.split(" ")
      : [process.execPath, entry, name, authorize, ...(human ? [] : ["--json"])];
  const child = run(cmd, args, cwd, 75000);
  record(`${work}/pins/${name}`, child.stderr);
  record(`${work}/${name}.out`, child.stdout);
  verify(name, child);
}
refusals();
for (const name of ["correction", "suppression", "incidental", "self", "disagreement", "missing"])
  exercise(name);
console.log("PASS: independent development checks only | no study credit");
