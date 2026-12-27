import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkShape } from "./helpers/check-shape.mjs";
import { mixed, sha, specimen } from "./helpers/contrast-fixture.mjs";
import { deny } from "./helpers/deny-effects.mjs";
import { HANG_BOUND_MS } from "./helpers/hang-bound.mjs";
import { runtimeEnv } from "./helpers/runtime-dist.mjs";

const cli = fileURLToPath(new URL("../bin/test-capabilities", import.meta.url));
const schema = (name) =>
  JSON.parse(
    fs.readFileSync(new URL(`../schemas/testcapabilities.${name}.v1.schema.json`, import.meta.url)),
  );
const report = schema("challenge");
const specSchema = schema("challenge-spec");
const contrast = schema("contrast");
const witness = schema("witness");
assert.equal(report.properties.spec.$ref, "testcapabilities.challenge-spec.v1.schema.json");
assert.equal(report.properties.contrast.$ref, "testcapabilities.contrast.v1.schema.json");
contrast.$defs.records.items.properties.witness = witness;
report.properties.spec = specSchema;
report.properties.contrast = contrast;
Object.assign(report.$defs, specSchema.$defs, contrast.$defs, witness.$defs);

const defaults = ["page_loaded", "no_exceptions", "requested_reveal"];
const pin = ({ runId, sha256 }) => ({ runId, sha256 });
function inbox(t) {
  const cwd = fs.mkdtempSync(path.join(tmpdir(), "challenge-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const put = (file, bytes) => fs.writeFileSync(path.join(cwd, file), bytes, { flag: "wx" });
  put("test-capabilities.yaml", "PRIVATE");
  put("receipts", "PRIVATE");
  let n = 0;
  function input(build, edit) {
    const item = specimen(++n, build, edit);
    const file = `fixture-${n}.json`;
    put(file, item.bytes);
    return { ...item, file };
  }
  function run(args, status = 0, json = true) {
    const result = spawnSync(
      process.execPath,
      ["--import", deny, cli, "challenge", ...args, ...(json ? ["--json"] : [])],
      {
        cwd,
        encoding: "utf8",
        timeout: HANG_BOUND_MS,
        env: runtimeEnv({
          HOME: cwd,
          PATH: cwd,
          TMPDIR: cwd,
          NODE_COMPILE_CACHE: undefined,
          NODE_DISABLE_COMPILE_CACHE: undefined,
        }),
      },
    );
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, status, output.slice(0, 500));
    assert.doesNotMatch(output, /PRIVATE|fixture-\d+\.json/);
    if (!json) return output;
    assert.equal(result.stderr, "");
    return JSON.parse(result.stdout);
  }
  function request(left, right, change = {}) {
    const a = [left].flat();
    const b = [right].flat();
    const spec = {
      schemaVersion: "testcapabilities.challenge-spec.v1",
      before: a.map(pin),
      candidate: b.map(pin),
      button: sha("Redeem 18"),
      anchors: [sha("Discount 18"), sha("Subtotal 18")],
      assertions: defaults,
      ...change,
    };
    const bytes = JSON.stringify(spec, null, 2);
    const file = `spec-${++n}.json`;
    put(file, bytes);
    const args = [
      file,
      ...a.flatMap((x) => ["--against", x.file]),
      ...b.flatMap((x) => ["--candidate", x.file]),
    ];
    return { args, bytes, spec };
  }
  function check(left, right, outcome, change) {
    const { args, bytes, spec } = request(left, right, change);
    const r = run(args);
    checkShape(report, r, "challenge");
    assert.deepEqual(r.spec, spec);
    assert.equal(r.specSha256, sha(bytes));
    assert.equal(r.outcome, outcome);
    assert.match(r.nextStep.instruction, /never retry/);
    assert.match(r.limits, /not navigation.*cannot show a reveal.*Not correctness/);
    assert.equal(r.counts.selected, spec.assertions.length);
    assert.equal(
      r.counts.distinguishes + r.counts.ineffective + r.counts.unavailable,
      r.counts.selected,
    );
    assert.match(r.counts.basis, /including unavailable/);
    for (const row of r.rows) {
      assert.equal(row.selected, spec.assertions.includes(row.id));
      if (["UNSTABLE", "INCOMPARABLE"].includes(outcome)) {
        assert.equal(row.direction, "withheld");
        assert.equal(row.power, "unavailable");
      }
      for (const [side, source] of [
        ["before", left],
        ["candidate", right],
      ]) {
        const originals = [source].flat().sort((x, y) => x.runId.localeCompare(y.runId));
        assert.equal(row[side].samples.length, originals.length);
        for (const [i, s] of row[side].samples.entries()) {
          const item = originals[i];
          assert.deepEqual([s.runId, s.fileSha256], [item.runId, item.sha256]);
          const doc = JSON.parse(item.bytes);
          assert.deepEqual(
            r.contrast.evidence[side === "candidate" ? "after" : side][i].witness,
            doc,
          );
          assert.ok(s.locators.length);
          for (const ptr of s.locators)
            assert.notEqual(
              ptr
                .slice(1)
                .split("/")
                .reduce((o, k) => o[k], doc),
              undefined,
            );
        }
      }
    }
    const rows = Object.fromEntries(r.rows.map((x) => [x.id, x]));
    assert.equal(r.rows.length, Object.keys(rows).length);
    for (const id of spec.assertions) assert.ok(rows[id]?.selected);
    return { ...rows, r, text: () => run(args, 0, false) };
  }
  return { input, check, request, run, put, cwd };
}
function mute({ sample }) {
  sample.errors.afterClick = 0;
}
function reveal(doc) {
  mute(doc);
  doc.sample.after.effects[0] = "visible";
}

test("silence is not a reveal; count checks once, independent of direction or extra diagnostics", (t) => {
  const { input, check } = inbox(t);
  const a = input("A");
  const b = input("B", reveal);
  const c = input("C", mute);
  const positive = check(a, b, "DIFFERENT");
  assert.equal(positive.page_loaded.direction, "both_pass");
  assert.equal(positive.page_loaded.power, "ineffective");
  assert.equal(positive.r.counts.distinguishes, 2);
  for (const key of ["requested_reveal", "no_exceptions"]) {
    const row = positive[key];
    assert.deepEqual(
      [row.before.status, row.candidate.status, row.direction, row.power],
      ["fail", "pass", "fail_to_pass", "distinguishes"],
    );
  }
  assert.equal(check(b, a, "DIFFERENT").requested_reveal.direction, "pass_to_fail");
  const silent = check(a, c, "DIFFERENT", { assertions: ["no_exceptions"] });
  assert.equal(silent.r.counts.selected, 1);
  assert.equal(silent.no_exceptions.direction, "fail_to_pass");
  assert.equal(silent.requested_reveal.selected, false);
  assert.equal(silent.requested_reveal.direction, "both_fail");
  assert.equal(silent.requested_reveal.candidate.samples[0].reason, "ends_hidden");
  assert.match(
    silent.text(),
    /requested_reveal \(diagnostic\): before fail .*candidate fail .*both_fail, ineffective/,
  );
  const trap = check(a, input("D", mixed), "DIFFERENT");
  assert.equal(trap.requested_reveal.direction, "fail_to_pass");
  assert.equal(trap.companion_1_visible.direction, "pass_to_fail");
  assert.match(trap.text(), /companion_1_visible .*pass_to_fail, distinguishes/);
  const rejection = check(
    b,
    input("E", (d) => {
      reveal(d);
      d.sample.errors.rejectionsAfter = 1;
    }),
    "DIFFERENT",
  );
  assert.equal(rejection.no_exceptions.direction, "pass_to_fail");
  assert.equal(rejection.requested_reveal.power, "ineffective");
  const identical = check(
    a,
    input("refactor", (d) => {
      d.sample.elapsedMs = 70;
    }),
    "NO_DIFFERENCE_SEEN",
  );
  assert.equal(identical.r.counts.ineffective, 3);
});

test("unavailable, ambiguous, wrong scope, wrong action or conflicting repeats withhold every comparison", (t) => {
  const { input, check } = inbox(t);
  const a = input("A");
  const b = input("B", reveal);
  for (const value of ["absent", "ambiguous", "unavailable"]) {
    const missing = input("X", (d) => {
      d.sample.after.effects[0] = value;
    });
    const gap = check(a, missing, "INCOMPARABLE");
    assert.equal(gap.requested_reveal.candidate.status, "unavailable");
    assert.equal(gap.r.counts.unavailable, 3);
  }
  const noAction = input("Y", ({ sample: s }) => {
    s.action = "not_observed";
    s.clickMs = null;
    s.errors = null;
    for (const f of [s.before, s.after]) {
      f.button = "absent";
      f.enabled = null;
    }
  });
  const absent = check(noAction, noAction, "INCOMPARABLE");
  assert.ok(absent.r.rows.every((row) => row.candidate.status === "unavailable"));
  const wrong = input("Y", (d) => {
    reveal(d);
    d.sample.action = "mismatch";
  });
  assert.equal(check(a, wrong, "INCOMPARABLE").requested_reveal.candidate.status, "unavailable");
  for (const change of [
    { button: sha("other") },
    { anchors: [sha("Subtotal 18"), sha("Discount 18")] },
  ]) {
    const mismatch = check(a, b, "INCOMPARABLE", change);
    assert.equal(mismatch.r.scopeMatches, false);
    assert.equal(mismatch.r.contrast.outcome, "DIFFERENT");
    assert.equal(mismatch.requested_reveal.before.samples[0].reason, "outside_spec");
  }
  const unstable = check([input("A"), input("A", reveal), a], b, "UNSTABLE");
  assert.equal(unstable.requested_reveal.before.status, "unavailable");
  assert.equal(unstable.page_loaded.before.status, "pass");
  assert.match(unstable.text(), /UNSTABLE.*\n[\s\S]*withheld, unavailable/);
  check(a, input("A", mute), "UNSTABLE");
});

test("require a transition and preserve all four companion positions across repeats", (t) => {
  const { input, check } = inbox(t);
  const anchors = ["r", "1", "2", "3", "4"].map(sha);
  function full(lose) {
    return input(lose ? "B" : "A", ({ scope, sample }) => {
      scope.anchors = anchors;
      for (const f of [sample.before, sample.after])
        f.effects = ["visible", "hidden", "visible", "visible", "visible"];
      if (lose) sample.after.effects[4] = "hidden";
    });
  }
  const assertions = [...defaults, ...[1, 2, 3, 4].map((n) => `companion_${n}_visible`)];
  const x = check(
    Array.from({ length: 8 }, () => full(false)),
    full(true),
    "DIFFERENT",
    { anchors, assertions },
  );
  assert.equal(x.requested_reveal.candidate.samples[0].reason, "not_initially_hidden");
  assert.equal(x.companion_1_visible.direction, "both_fail");
  assert.equal(x.companion_4_visible.direction, "pass_to_fail");
  assert.equal(x.r.counts.distinguishes, 1);
});

test("no evaluation, interpolation, external references, fallback to inspection or partial scores", (t) => {
  const { input, request, put, cwd, run } = inbox(t);
  const a = input("A"),
    b = input("B", reveal);
  const { args, bytes } = request(a, b);
  const refuse = (argv, code, side = null) => {
    const { error } = run(argv, 1);
    assert.equal(error.code, code);
    const d = error.details;
    assert.equal(d.schemaVersion, "testcapabilities.challenge.v1");
    assert.equal(d.kind, "refusal");
    assert.equal(d.side, side);
    assert.equal(d.effect, "read_only");
    assert.equal(d.authorization, "not_granted");
    assert.equal(d.evidence, null);
    assert.match(d.nextStep.instruction, /never retry/);
  };
  for (const argv of [
    [],
    args.slice(0, -2),
    [...args, "--execute=PRIVATE"],
    [...args, "PRIVATE"],
    [...args, "--candidate", a.file],
    [...args, ...Array(8).fill(["--against", a.file]).flat()],
  ])
    refuse(argv, "challenge_usage");
  for (const change of [
    { assertions: [] },
    { assertions: ["no_exceptions", "no_exceptions"] },
    { assertions: ["companion_2_visible"] },
    { assertions: ["process.exit(84)//PRIVATE"] },
    { assertions: [{ script: "PRIVATE" }] },
    { code: "PRIVATE" },
    { before: [] },
    { before: [{ ...pin(a), path: "PRIVATE" }] },
    { before: Array(9).fill(pin(a)) },
    { anchors: [sha("x"), sha("x")] },
    { schemaVersion: "testcapabilities.saved-result.v1" },
  ])
    refuse(request(a, b, change).args, "challenge_spec", "spec");
  put("duplicate", bytes.replace("{", '{"button":"PRIVATE",'));
  put("escape", bytes.replace("page_loaded", "page_\\u006coaded"));
  put("program", "process.exit(84)//PRIVATE");
  put("large", "a".repeat(16385));
  fs.symlinkSync(args[0], path.join(cwd, "link"));
  for (const name of ["duplicate", "escape", "program"])
    refuse([name, ...args.slice(1)], "challenge_spec", "spec");
  for (const name of ["large", "link", "../PRIVATE", "https://PRIVATE"])
    refuse([name, ...args.slice(1)], "challenge_file", "spec");
  refuse(
    request(a, b, { before: [{ ...pin(a), runId: b.runId }] }).args,
    "witness_identity",
    "before",
  );
  refuse(
    request(a, b, { candidate: [{ ...pin(b), sha256: a.sha256 }] }).args,
    "witness_identity",
    "candidate",
  );
  refuse([...args.slice(0, -1), "missing"], "witness_file", "candidate");
  assert.match(
    run(["program", ...args.slice(1)], 1, false),
    /read_only.*never retry.*challenge_spec/,
  );
});
