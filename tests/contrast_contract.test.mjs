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
const report = schema("contrast");
const shape = report.$defs.records.items.properties;
assert.equal(shape.witness.$ref, "testcapabilities.witness.v1.schema.json");
shape.witness = schema("witness");
Object.assign(report.$defs, shape.witness.$defs);
const resolve = (obj, pointer) =>
  pointer
    .slice(1)
    .split("/")
    .reduce((o, k) => o[k], obj);
const flags = (side, items) =>
  [items]
    .flat()
    .flatMap(({ file, runId, sha256 }) => [
      `--${side}`,
      file,
      `--${side}-run-id`,
      runId,
      `--${side}-sha256`,
      sha256,
    ]);
const args = (left, right) => [...flags("before", left), ...flags("after", right)];
function inbox(t) {
  const cwd = fs.mkdtempSync(path.join(tmpdir(), "contrast-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const put = (file, bytes) => fs.writeFileSync(path.join(cwd, file), bytes, { flag: "wx" });
  put("test-capabilities.yaml", "PRIVATE");
  put("receipts", "PRIVATE");
  function input(n, build, edit) {
    const item = specimen(n, build, edit);
    const file = `fixture-${n}.json`;
    put(file, item.bytes);
    return { ...item, file };
  }
  function run(argv, status = 0, json = true) {
    const result = spawnSync(
      process.execPath,
      ["--import", deny, cli, "contrast", ...argv, ...(json ? ["--json"] : [])],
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
    assert.equal(result.status, status, `${argv}: ${result.stderr} ${result.stdout.slice(0, 200)}`);
    const output = result.stdout + result.stderr;
    assert.doesNotMatch(output, /PRIVATE|fixture-\d+\.json/);
    return json ? JSON.parse(output) : output;
  }
  function compare(left, right, outcome) {
    const r = run(args(left, right));
    checkShape(report, r, "contrast");
    assert.equal(r.outcome, outcome);
    assert.equal(r.checks.length, 12);
    assert.equal(
      r.checks.every((c) => c.compatible),
      outcome !== "INCOMPARABLE",
    );
    assert.equal(r.dimensions.length === 0, outcome === "INCOMPARABLE");
    assert.equal(r.nextStep.actor, "operator");
    assert.match(r.nextStep.instruction, /never retry/);
    assert.match(r.limits, /still be broken.*Not correctness, equivalence.*Zero cannot rule out/);
    // Resolve every locator on both originals, including the refusal reasons.
    for (const [side, source] of [
      ["before", left],
      ["after", right],
    ]) {
      const ordered = [source]
        .flat()
        .sort((a, b) => a.runId.localeCompare(b.runId) || a.sha256.localeCompare(b.sha256));
      assert.deepEqual(
        r.evidence[side].map((e) => e.fileSha256),
        ordered.map((f) => f.sha256),
      );
      for (const [i, f] of ordered.entries()) {
        const doc = JSON.parse(f.bytes);
        assert.deepEqual(r.evidence[side][i].witness, doc);
        for (const ptr of r.checks.flatMap((c) => c.locators))
          assert.notEqual(resolve(doc, ptr), undefined);
        for (const row of r.dimensions) {
          assert.equal(row[side].length, ordered.length);
          assert.deepEqual(row[side][i], {
            start: resolve(doc, row.startPointer),
            end: resolve(doc, row.endPointer),
          });
        }
      }
    }
    return r;
  }
  function blocked(a, b, ...reasons) {
    const result = compare(a, b, "INCOMPARABLE");
    assert.deepEqual(
      result.checks.filter((c) => !c.compatible).map((c) => c.reason),
      reasons,
    );
    return result.evidence;
  }
  const text = (a, b) => run(args(a, b), 0, false);
  return { input, compare, blocked, text, run, put, cwd };
}
const suppress = ({ sample }) => {
  sample.errors.afterClick = 0;
};
const reveal = (doc) => {
  suppress(doc);
  doc.sample.after.effects[0] = "visible";
};
const changes = (r) => r.dimensions.filter((d) => d.comparison === "changed").map((d) => d.name);

test("same suite exits cannot suppress a difference; fewer events alone do not reveal; include simultaneous loss and reversal", (t) => {
  const { input, compare, text, cwd, put } = inbox(t);
  const a = input(1, "v0"),
    b = input(2, "v1", mixed);
  // Deliberately irrelevant neighboring suite summaries. No suite or browser executed.
  for (const name of [a.file, b.file]) put(`${name}.suite`, JSON.stringify({ exit: 1 }));
  const original = fs.readdirSync(cwd);
  const r = compare(a, b, "DIFFERENT");
  assert.deepEqual(changes(r), ["requested", "companion_1", "window_errors"]);
  assert.equal(r.dimensions[3].comparison, "unchanged");
  assert.deepEqual(r.dimensions[0].after, [{ start: "hidden", end: "visible" }]);
  assert.deepEqual(r.dimensions[1].after, [{ start: "visible", end: "hidden" }]);
  const human = text(a, b);
  assert.match(human, /^DIFFERENT .*\n.*read_only.*not_granted/);
  assert.match(
    human,
    /requested changed: before \[hidden -> hidden\] \| after \[hidden -> visible\] \(\/sample\/before\/effects\/0, \/sample\/after\/effects\/0\)/,
  );
  assert.match(
    human,
    /companion_1 changed: before \[visible -> visible\] \| after \[visible -> hidden\]/,
  );
  assert.match(human, /window_errors changed: before \[0 -> 1\] \| after \[0 -> 0\]/);
  for (const v of [a, b]) assert.ok(human.includes(`${v.runId} sha256=${v.sha256}`));
  assert.equal(human, text(a, b));
  assert.deepEqual(compare(a, b, "DIFFERENT"), r);
  const reverse = compare(b, a, "DIFFERENT");
  assert.deepEqual(
    reverse.dimensions,
    r.dimensions.map((d) => ({ ...d, before: d.after, after: d.before })),
  );
  assert.deepEqual(fs.readdirSync(cwd), original);
  for (const f of [a, b]) assert.equal(fs.readFileSync(path.join(cwd, f.file), "utf8"), f.bytes);
  const c = input(3, "v2", suppress);
  const suppressed = compare(a, c, "DIFFERENT");
  assert.deepEqual(changes(suppressed), ["window_errors"]);
  assert.match(
    text(a, c),
    /requested unchanged: before \[hidden -> hidden\] \| after \[hidden -> hidden\][\s\S]*a lower count alone cannot show a reveal/,
  );
  assert.deepEqual(changes(compare(a, input(4, "v3", reveal), "DIFFERENT")), [
    "requested",
    "window_errors",
  ]);
  const d = input(5, "v4", ({ sample }) => {
    sample.errors.rejectionsAfter = 2;
    sample.after.enabled = false;
    sample.after.button = "hidden";
  });
  assert.deepEqual(changes(compare(a, d, "DIFFERENT")), [
    "unhandled_rejections",
    "button",
    "enabled",
  ]);
});

test("timing and implementation noise are not behavior; distinct reset self controls, copies and conflicting origin claims", (t) => {
  const { input, compare, blocked, text, put } = inbox(t);
  const a = input(1, "v0");
  const b = input(2, "v0", (doc) => {
    doc.sample.clickMs += 3;
    doc.sample.elapsedMs += 4;
    doc.scope.startedAt = "2026-01-03T00:00:00.000Z";
    doc.finishedAt = "2026-01-03T00:00:00.200Z";
    doc.scope.declared.origin = {
      kind: "reproduction",
      originalRunId: a.runId,
      originalSha256: a.sha256,
    };
  });
  const r = compare(a, b, "NO_DIFFERENCE_SEEN");
  assert.equal(r.sameBuild, true);
  assert.ok(r.dimensions.every((d) => d.comparison === "unchanged"));
  assert.match(
    text(a, b),
    /^NO_DIFFERENCE_SEEN .*not equivalence.*\n[\s\S]*independence or stability/,
  );
  assert.equal(compare(a, input(3, "refactored"), "NO_DIFFERENCE_SEEN").sameBuild, false);
  blocked(a, a, "duplicate_run", "duplicate_reset");
  put("copy", a.bytes);
  blocked(a, { ...a, file: "copy" }, "duplicate_run", "duplicate_reset");
  blocked([a, a], b, "duplicate_run", "duplicate_reset");
  blocked(
    a,
    input(4, "v0", (d) => {
      d.scope.declared.resetId = a.resetId;
    }),
    "duplicate_reset",
  );
  blocked(
    a,
    input(5, "v0", (d) => {
      d.scope.runId = a.runId;
    }),
    "duplicate_run",
    "conflicting_origin",
  );
  blocked(
    a,
    input(6, "v0", (d) => {
      d.scope.declared.origin = {
        kind: "reproduction",
        originalRunId: a.runId,
        originalSha256: sha("wrong"),
      };
    }),
    "conflicting_origin",
  );
});

test("repeat order is deterministic; a dissenting valid repeat defeats direction, even across a same-build split", (t) => {
  const { input, compare, text, blocked } = inbox(t);
  const a = input(1, "old"),
    b = input(2, "old"),
    c = input(3, "new", reveal),
    d = input(4, "new", suppress),
    e = input(5, "new", reveal);
  assert.deepEqual(changes(compare([b, a], [e, c], "DIFFERENT")), ["requested", "window_errors"]);
  const r = compare([b, a], [c, e, d], "UNSTABLE");
  assert.equal(r.dimensions[0].comparison, "unstable");
  assert.equal(r.dimensions[2].comparison, "withheld");
  assert.deepEqual(r, compare([a, b], [d, c, e], "UNSTABLE"));
  assert.equal(text([b, a], [e, d, c]), text([a, b], [c, e, d]));
  assert.match(text([c, d], a), /^UNSTABLE .*no directional conclusion/);
  compare([c, d], a, "UNSTABLE");
  compare(c, d, "UNSTABLE");
  blocked([a, c], b, "mixed_builds_within_side");
  blocked(
    [
      a,
      input(6, "old", (doc) => {
        doc.scope.declared.artifactSha256 = sha("other");
      }),
    ],
    b,
    "mixed_builds_within_side",
  );
});

test("wrong click, absent target, unavailable or missing observation refuse inference, not zero", (t) => {
  const { input, blocked, text } = inbox(t);
  const a = input(1, "a");
  const absent = ({ sample }) => {
    sample.action = "not_observed";
    sample.clickMs = null;
    sample.errors.afterClick = 0;
    for (const frame of [sample.before, sample.after]) {
      frame.button = "absent";
      frame.enabled = null;
    }
  };
  const x = input(2, "x", absent),
    y = input(3, "y", absent);
  const missing = blocked(x, y, "delivery_not_established", "insufficient_observations");
  assert.deepEqual(missing.before[0].missing, [
    "click_not_observed",
    "button_absent",
    "after_button_absent",
  ]);
  assert.equal(missing.after[0].reach, "not_established");
  // Matching the declarations of two absent targets does NOT establish reach.
  assert.match(text(x, y), /target: same_declared_button_hash/);
  assert.match(text(x, y), /resets: distinct_declared_resets/);
  const noBox = input(10, "b", ({ sample }) => {
    sample.after.effects[0] = "unavailable";
  });
  assert.deepEqual(blocked(a, noBox, "insufficient_observations").after[0].missing, [
    "after_effect_0_unavailable",
  ]);
  assert.match(
    text(x, y),
    /^INCOMPARABLE .*\n[\s\S]*delivery_not_established[\s\S]*Gaps: click_not_observed, button_absent/,
  );
  const noErrors = input(4, "y", (doc) => {
    absent(doc);
    doc.sample.errors = null;
  });
  assert.ok(
    blocked(
      x,
      noErrors,
      "delivery_not_established",
      "missing_or_different_pre_click_counts",
      "insufficient_observations",
    ).after[0].missing.includes("exceptions_unavailable"),
  );
  for (const [i, action] of ["multiple", "mismatch"].entries())
    blocked(
      a,
      input(5 + i, "b", ({ sample }) => {
        sample.action = action;
      }),
      "delivery_not_established",
      "insufficient_observations",
    );
  for (const [i, state] of ["ambiguous", "absent", "unavailable"].entries()) {
    const b = input(7 + i, "b", ({ sample }) => {
      sample.after.effects[1] = state;
      sample.after.effects[0] = "visible";
    });
    assert.deepEqual(blocked(a, b, "insufficient_observations").after[0].missing, [
      `after_effect_1_${state}`,
    ]);
  }
});

test("only incidental ID bytes change; full anchor range is compared without masking", (t) => {
  const { input, compare } = inbox(t);
  // Inert artifact bytes, not browser execution. Incidental IDs have no v1 observation field.
  const artifact =
    (id, count, loseLast = false) =>
    (d) => {
      d.scope.declared.artifactSha256 = sha(`<button id="${id}" aria-label="Redeem 18"></button>`);
      d.scope.anchors = Array.from({ length: count }, (_, i) => sha(`Offer ${i}`));
      d.sample.before.effects = Array(count).fill("visible");
      d.sample.after.effects = Array(count).fill("visible");
      if (loseLast) d.sample.after.effects[count - 1] = "hidden";
    };
  const r = compare(
    input(1, "a", artifact("temp-250", 1)),
    input(2, "b", artifact("temp-720", 1)),
    "NO_DIFFERENCE_SEEN",
  );
  assert.equal(r.dimensions.length, 5);
  assert.match(
    r.limits,
    /Incidental DOM IDs are not sampled; semantic hashes are compared exactly/,
  );
  const loss = compare(
    input(3, "a", artifact("temp-400", 5)),
    input(4, "b", artifact("temp-400", 5, true)),
    "DIFFERENT",
  );
  assert.equal(loss.dimensions.length, 9);
  assert.deepEqual(changes(loss), ["companion_4"]);
});

test("semantic IDs are exact, never normalized away; anchors, recipe, browser, viewport and pre-click counts matter", (t) => {
  const { input, blocked } = inbox(t);
  const a = input(1, "a");
  for (const [i, [edit, reason]] of [
    [
      (d) => {
        d.scope.button = sha("Redeem 19");
      },
      "different_button",
    ],
    [
      (d) => {
        d.scope.anchors[0] = sha("Discount 19");
      },
      "different_ordered_anchors",
    ],
    [
      (d) => {
        d.scope.anchors.reverse();
      },
      "different_ordered_anchors",
    ],
    [
      (d) => {
        d.scope.declared.preconditionsSha256 = sha("changed");
      },
      "different_preconditions",
    ],
    [
      (d) => {
        d.scope.declared.browserVersion = "146.2.0.6";
      },
      "different_browser",
    ],
    [
      (d) => {
        d.sample.before.effects[1] = "hidden";
      },
      "different_start_or_viewport",
    ],
    [
      (d) => {
        d.sample.before.width = d.sample.after.width = 900;
      },
      "different_start_or_viewport",
    ],
    [
      (d) => {
        d.sample.after.height = 500;
      },
      "insufficient_observations",
    ],
    [
      (d) => {
        d.sample.errors.rejectionsBefore = 1;
      },
      "missing_or_different_pre_click_counts",
    ],
  ].entries())
    blocked(a, input(i + 2, "b", edit), reason);
});

test("no trust on first read, saved-result, execution or fallback; stable redacted error envelopes", (t) => {
  const { input, put, run } = inbox(t);
  const a = input(1, "x"),
    b = input(2, "y");
  function refuse(argv, code, side = null) {
    const { error } = run(argv, 1);
    assert.equal(error.code, code);
    const d = error.details;
    assert.equal(d.schemaVersion, "testcapabilities.contrast.v1");
    assert.equal(d.kind, "refusal");
    assert.equal(d.side, side);
    assert.equal(d.effect, "read_only");
    assert.equal(d.authorization, "not_granted");
    assert.equal(d.evidence, null);
    assert.match(d.nextStep.instruction, /never retry/);
  }
  for (const argv of [
    [],
    ["--before", a.file, "--after", b.file],
    args(Array(9).fill(a), b),
    [...args(a, b), "--before-run-id", a.runId],
    [...args(a, b), "PRIVATE"],
    [...args(a, b), "--capture"],
    [...args(a, b), "--config", "PRIVATE"],
    [...args(a, b), "--execute"],
  ])
    refuse(argv, "contrast_usage");
  refuse(args({ ...a, file: "../PRIVATE" }, b), "witness_file", "before");
  refuse(args(a, { ...b, runId: a.runId }), "witness_identity", "after");
  refuse(args({ ...a, sha256: b.sha256 }, b), "witness_identity", "before");
  refuse(args(a, { ...b, runId: "PRIVATE" }), "witness_usage", "after");
  put("saved", JSON.stringify({ schemaVersion: "testcapabilities.saved-result.v1" }));
  refuse(args({ ...a, file: "saved" }, b), "witness_schema", "before");
  const inconsistent = input(3, "y", ({ sample }) => {
    sample.errors = null;
  });
  refuse(args(a, inconsistent), "witness_integrity", "after");
  put("tampered", b.bytes.replace('"afterClick":1', '"afterClick":0'));
  refuse(args(a, { ...b, file: "tampered" }), "witness_integrity", "after");
  assert.match(
    run(args(a, { ...b, file: "PRIVATE" }), 1, false),
    /after: .*read_only.*never retry.*witness_file/,
  );
});
