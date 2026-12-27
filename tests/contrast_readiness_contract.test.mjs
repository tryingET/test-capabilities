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
function schema(name) {
  return JSON.parse(
    fs.readFileSync(new URL(`../schemas/testcapabilities.${name}.v1.schema.json`, import.meta.url)),
  );
}
const report = schema("contrast-readiness");
const contrast = schema("contrast");
assert.equal(
  report.properties.checks.items.$ref,
  "testcapabilities.contrast.v1.schema.json#/properties/checks/items",
);
report.properties.checks.items = contrast.properties.checks.items;
report.$defs.pointer = contrast.$defs.pointer;
const flags = (side, files) =>
  [files]
    .flat()
    .flatMap(({ file, runId, sha256 }) => [
      `--${side}`,
      file,
      `--${side}-run-id`,
      runId,
      `--${side}-sha256`,
      sha256,
    ]);
const pins = (left, right) => [...flags("before", left), ...flags("after", right)];
const modes = ["doctor", "plan"];
const intent = ["--for", "contrast"];

function inbox(t) {
  const cwd = fs.mkdtempSync(path.join(tmpdir(), "check-contrast-"));
  const files = new Map();
  const local = (file) => path.join(cwd, file);
  function put(file, bytes) {
    fs.writeFileSync(local(file), bytes, { flag: "wx" });
    files.set(file, bytes);
  }
  t.after(() => {
    try {
      assert.deepEqual(fs.readdirSync(cwd).sort(), [...files.keys()].sort());
      for (const [file, bytes] of files) assert.equal(fs.readFileSync(local(file), "utf8"), bytes);
    } finally {
      fs.rmSync(cwd, { force: true, recursive: true });
    }
  });
  for (const file of [
    "test-capabilities.yaml",
    "receipts",
    "attempt.lock",
    "result.suite",
    "package.json",
  ])
    put(file, '{"unknown":"AK32PRIVATE"}');
  function input(n, build, edit) {
    const item = specimen(n, build, edit);
    const file = `fixture-${n}.json`;
    put(file, item.bytes);
    return { ...item, file };
  }
  function run(command, args, status, json = true) {
    const result = spawnSync(
      process.execPath,
      ["--import", deny, cli, command, ...args, ...(json ? ["--json"] : [])],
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
    assert.equal(
      result.status,
      status,
      `${command} ${args}: ${result.stderr} ${result.stdout.slice(0, 200)}`,
    );
    assert.equal(result.stderr, "");
    assert.doesNotMatch(
      result.stdout,
      /AK32PRIVATE|fixture-\d+\.json|--supersede|--execute|--capture|--apply|test-capabilities test|\breplay\s+(?:the|with)|try again/i,
    );
    return json ? JSON.parse(result.stdout) : result.stdout;
  }
  // Both entrypoints must explain exactly the same constraints, including on refusal.
  function check(args, ...reasons) {
    const status = reasons.length ? 1 : 0;
    const [doctor, plan] = modes.map((command) => {
      const r = run(command, args, status);
      checkShape(report, r, command);
      assert.equal(r.command, command);
      assert.equal(r.status, status ? "blocked" : "ready");
      assert.equal(r.nextStep.code, status ? "stop" : "check_scope");
      assert.match(
        r.nextStep.instruction,
        /Never use this report as a pin source.*Stop;.*never retry/,
      );
      assert.doesNotMatch(
        r.nextStep.instruction.replace("never retry", ""),
        /retry|run |rerun|execute/i,
      );
      assert.match(
        r.limits,
        /No probes, replay or comparison.*re-read and recheck.*silence is not success/,
      );
      assert.doesNotMatch(r.limits, /Timing is reported/);
      assert.match(r.required, /SHA-256.*delivered click.*window errors and rejections/);
      assert.match(r.optional, /single sample.*repeatability.*Without companions/);
      assert.deepEqual(
        r.blockers.map((b) => b.code),
        reasons,
      );
      for (const b of r.blockers) {
        assert.match(b.action, /^(Check|Inspect|Compare|Reconcile|Run ID)/);
        assert.doesNotMatch(b.action, /retry|execute|replay|rerun|regenerate|recapture|supersede/i);
      }
      assert.equal(r.checks.length, r.evidence ? 12 : 0);
      assert.equal(r.integrity, r.evidence ? "internally_consistent" : "not_established");
      assert.equal(
        r.pins,
        !r.evidence
          ? "not_established"
          : reasons.includes("independent_pins_required")
            ? "not_checked"
            : "matched_supplied",
      );
      return r;
    });
    assert.deepEqual({ ...doctor, command: "plan" }, plan);
    return plan;
  }
  function compare(a, b, outcome, ...codes) {
    const args = pins(a, b);
    const p = check([...intent, ...args], ...codes);
    const r = run("contrast", args, 0);
    assert.equal(r.outcome, outcome);
    assert.equal(p.status, outcome === "INCOMPARABLE" ? "blocked" : "ready");
    assert.deepEqual(p.checks, r.checks);
    for (const side of ["before", "after"]) {
      const group = p.evidence[side];
      assert.equal(group.samples, r.evidence[side].length === 1 ? "single" : "multiple");
      assert.deepEqual(
        group.records,
        r.evidence[side].map(({ fileSha256, witness, reach, missing }) => ({
          fileSha256,
          runId: witness.scope.runId,
          action: witness.sample.action,
          reach,
          missing,
          companions: witness.scope.anchors.length - 1,
        })),
      );
    }
    return p;
  }
  function refuse(args, code, side) {
    const p = check([...intent, ...args], code);
    const r = run("contrast", args, 1);
    assert.equal(r.error.code, code);
    assert.equal(p.blockers[0].side, side);
    assert.equal(r.error.details.side, side);
    assert.equal(p.evidence, null);
  }
  return {
    input,
    check,
    compare,
    refuse,
    run,
    put,
    change(file, bytes) {
      fs.writeFileSync(local(file), bytes);
      files.set(file, bytes);
    },
  };
}

test("preflight is not a result, even for disagreeing resets; optional coverage is explicit", (t) => {
  const { input, compare, run } = inbox(t);
  const a = input(1, "A"),
    b = input(2, "B", mixed),
    c = input(3, "A");
  compare(a, b, "DIFFERENT");
  compare(a, c, "NO_DIFFERENCE_SEEN");
  compare([c, a], input(4, "A", mixed), "UNSTABLE");
  const one = ({ scope, sample }) => {
    scope.anchors.pop();
    sample.before.effects.pop();
    sample.after.effects.pop();
  };
  const p = compare(input(5, "A", one), input(6, "B", one), "NO_DIFFERENCE_SEEN");
  assert.equal(p.evidence.before.records[0].companions, 0);
  for (const command of modes) {
    const text = run(command, ["--for=contrast", ...pins(a, b)], 0, false);
    assert.ok(text.startsWith(`${command} | contrast ready | prerequisites only, no result`));
    assert.match(
      text,
      /read_only; authorization=not_granted; internally_consistent; pins=matched_supplied; declared_not_authenticated/,
    );
    assert.match(text, /Required: .*\naction: observed_delivery/);
    assert.match(text, /Optional: .*\nbefore samples=single\n.*companions=1/);
    assert.match(text, /Operator: .*never retry/);
    assert.doesNotMatch(text, /DIFFERENT|NO_DIFFERENCE_SEEN|UNSTABLE|INCOMPARABLE/);
  }
});

test("wrong action, scope, missing sensors and repeats block for exactly the actual reasons", (t) => {
  const { input, compare, run } = inbox(t);
  const a = input(1, "A"),
    b = input(2, "B");
  const wrong = input(3, "B", ({ sample }) => {
    sample.action = "mismatch";
  });
  compare(a, wrong, "INCOMPARABLE", "delivery_not_established", "insufficient_observations");
  const gap = input(4, "B", ({ sample }) => {
    sample.after.effects = ["absent", "ambiguous"];
  });
  compare(a, gap, "INCOMPARABLE", "insufficient_observations");
  compare(
    a,
    input(5, "B", ({ sample }) => {
      sample.errors = null;
      sample.action = "not_observed";
      sample.clickMs = null;
    }),
    "INCOMPARABLE",
    "delivery_not_established",
    "missing_or_different_pre_click_counts",
    "insufficient_observations",
  );
  compare(
    a,
    input(6, "B", ({ scope }) => {
      scope.button = sha("other");
      scope.anchors.reverse();
      scope.declared.resetId = a.resetId;
    }),
    "INCOMPARABLE",
    "different_button",
    "different_ordered_anchors",
    "duplicate_reset",
  );
  compare(a, a, "INCOMPARABLE", "duplicate_run", "duplicate_reset");
  compare([a, b], input(7, "C"), "INCOMPARABLE", "mixed_builds_within_side");
  compare(
    a,
    input(8, "B", ({ sample, scope }) => {
      scope.declared.origin = {
        kind: "reproduction",
        originalRunId: a.runId,
        originalSha256: b.sha256,
      };
      scope.declared.preconditionsSha256 = sha("other");
      scope.declared.browserVersion = "123.4.5.6";
      sample.before.effects[0] = "visible";
      sample.errors.beforeClick = 1;
    }),
    "INCOMPARABLE",
    "different_preconditions",
    "different_browser",
    "different_start_or_viewport",
    "missing_or_different_pre_click_counts",
    "conflicting_origin",
  );
  for (const command of modes) {
    const text = run(command, [...intent, ...pins(a, gap)], 1, false);
    assert.match(text, /contrast blocked .*no result/);
    assert.match(text, /Blocked: insufficient_observations\. Inspect per-file gaps/);
    assert.match(text, /gaps=after_effect_0_absent, after_effect_1_ambiguous/);
    assert.match(text, /Preserve receipts and locks.*never retry/);
  }
});

test("files alone explain but cannot authenticate; never downgrade partial or mismatched pins", (t) => {
  const { input, check, refuse, run } = inbox(t);
  const a = input(1, "A"),
    b = input(2, "B", mixed);
  const files = ["--before", a.file, "--after", b.file];
  const inspected = check([...intent, ...files], "independent_pins_required");
  assert.deepEqual(inspected.checks, run("contrast", pins(a, b), 0).checks);
  assert.equal(run("contrast", files, 1).error.code, "contrast_usage");
  check(
    [...intent, "--before", a.file, "--after", a.file],
    "independent_pins_required",
    "duplicate_run",
    "duplicate_reset",
  );
  refuse([...files, "--before-run-id", a.runId], "contrast_usage", null);
  refuse(pins({ ...a, runId: b.runId }, b), "witness_identity", "before");
  refuse(pins(a, { ...b, sha256: a.sha256 }), "witness_identity", "after");
  refuse(pins(a, { ...b, runId: "AK32PRIVATE" }), "witness_usage", "after");
  refuse(pins([a, { ...b, runId: a.runId }], b), "witness_identity", "before");
});

test("eight independently pinned witnesses per side are bounded; more never truncate", (t) => {
  const { input, compare, refuse } = inbox(t);
  const left = Array.from({ length: 8 }, (_, i) => input(1 + i, "A"));
  const right = Array.from({ length: 8 }, (_, i) => input(9 + i, "B", mixed));
  compare(left, right, "DIFFERENT");
  refuse(pins(left, [...right, input(17, "B")]), "contrast_usage", null);
});

test("changed evidence after a ready plan is read anew; no capture, fallback or stale permission", (t) => {
  const { input, compare, refuse, change } = inbox(t);
  const a = input(1, "A"),
    b = input(2, "B");
  compare(a, b, "NO_DIFFERENCE_SEEN");
  const args = pins(a, b);
  change(b.file, specimen(2, "B", mixed).bytes);
  refuse(args, "witness_identity", "after");
  change(b.file, b.bytes.replace('"afterClick":1', '"afterClick":0'));
  refuse(args, "witness_integrity", "after");
  change(b.file, '{"schemaVersion":"AK32PRIVATE"}');
  refuse(args, "witness_schema", "after");
  change(b.file, "AK32PRIVATE");
  refuse(args, "witness_invalid", "after");
  for (const file of ["AK32PRIVATE-missing", "../AK32PRIVATE", "https://AK32PRIVATE.invalid"]) {
    refuse(pins({ ...a, file }, b), "witness_file", "before");
  }
});

test("mixed, swallowed, repeated and malformed flags cannot reach a generic plan or probes", (t) => {
  const { input, check, run } = inbox(t);
  const a = input(1, "A"),
    b = input(2, "B"),
    args = pins(a, b);
  for (const flags of [
    [],
    [...intent, "--for", "test", "--config", "test-capabilities.yaml"],
    ["--config", "--for=contrast"],
    [...intent, "--config", "test-capabilities.yaml"],
    [...intent, "--target", "AK32PRIVATE"],
    [...intent, "--capture", "AK32PRIVATE"],
    [...intent, "--AK32PRIVATE"],
    [...intent, "AK32PRIVATE"],
    [...intent, ...intent],
    [...intent, "--"],
    [...intent, "--before"],
  ]) {
    const p = check([...args, ...flags], "contrast_usage");
    assert.equal(p.evidence, null);
  }
  check(intent, "contrast_usage");
  assert.equal(run("plan", ["--for", "test"], 1).error.code, "unsupported_option");
});
