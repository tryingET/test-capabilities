import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkStart, recipe, reconcile, sha } from "../examples/demo/pair-fixtures.mjs";
import { checkShape } from "./helpers/check-shape.mjs";
import { HANG_BOUND_MS } from "./helpers/hang-bound.mjs";

const entry = fileURLToPath(new URL("../examples/demo/pairs.mjs", import.meta.url));
const schema = JSON.parse(
  readFileSync(new URL("../schemas/testcapabilities.pairs.v1.schema.json", import.meta.url)),
);
const optIn = "--authorize-disposable-series";

// No browser permissions in this suite, even on regression. Actual dispatch only in
// the explicit, isolated, packed scripts/pairs-browser-proof.sh development control.
test("pairs: no implicit, reusable or caller-targeted action", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "pairs-refusal-"));
  const guard = path.join(cwd, "prior");
  writeFileSync(guard, "preserve");
  const run = (args, reason) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        process.allowedNodeEnvironmentFlags.has("--permission")
          ? "--permission"
          : "--experimental-permission",
        "--allow-fs-read=*",
        entry,
        ...args,
      ],
      {
        cwd,
        encoding: "utf8",
        env: { NODE_DISABLE_COMPILE_CACHE: "1" },
        timeout: HANG_BOUND_MS,
      },
    );
    assert.equal(status, 1, stderr);
    assert.doesNotMatch(stdout, /caller-secret/);
    if (!args.includes("--json")) {
      assert.match(
        stdout,
        /STOPPED \| invocation_refused\nEffect: none; authorization: not_granted/,
      );
      assert.match(stdout, /never retry/);
      return;
    }
    const r = JSON.parse(stdout);
    checkShape(schema, r, "pairs");
    assert.equal(r.reason, reason);
    assert.equal(r.effect, "none");
    assert.equal(r.outcome, "STOPPED");
    assert.equal(r.authorization, "not_granted");
    assert.equal(r.contrast, null);
    assert.deepEqual(r.evidence, []);
    assert.match(r.nextStep, /never retry/);
    assert.match(r.limits, /not exploration or replay/);
  };
  try {
    run(["correction"]);
    for (const args of [
      ["correction"],
      ["constructor", optIn],
      ["caller-secret", optIn],
      ["correction", optIn, "--target", "caller-secret"],
      ["correction", optIn, "--replay"],
      ["missing", optIn, optIn],
    ])
      run([...args, "--json"], "invocation_refused");
    run(["correction", optIn, "--json"], "unsafe_reset");
    assert.deepEqual(readdirSync(cwd), ["prior"]);
    assert.equal(readFileSync(guard, "utf8"), "preserve");
  } finally {
    rmSync(guard);
    if (!readdirSync(cwd).length) rmSync(cwd, { recursive: true });
  }
});

// Synthetic records exercise only the independent join, not witness validity or behavior.
test("pairs: stop on contaminated start, replay, swapped bytes, ambiguous target or sensor conflict", () => {
  const frame = {
    button: "visible",
    enabled: true,
    effects: ["hidden", "visible"],
    width: 800,
    height: 600,
  };
  const before = { frame, unique: true, events: [], exceptions: 0 };
  const after = { frame, unique: true, events: ["mousedown", "mouseup", "click"], exceptions: 1 };
  const declared = { resetId: "first", origin: { kind: "fresh" } };
  const scope = { runId: "only", declared, button: sha("Open"), anchors: recipe.anchors.map(sha) };
  const sample = {
    before: frame,
    after: frame,
    action: "delivered",
    errors: { beforeClick: 0, afterClick: 1, rejectionsBefore: 0, rejectionsAfter: 0 },
  };
  const bytes = JSON.stringify({ scope, sample });
  const observed = { bytes, pins: { runId: "only", sha256: sha(bytes) } };
  checkStart(before, true);
  assert.equal(reconcile(observed, declared, before, after, true), "delivered");
  for (const changes of [
    { frame: { ...frame, effects: ["visible", "visible"] } },
    { exceptions: 1 },
    { events: ["click"] },
    { unique: false },
  ])
    assert.throws(() => checkStart({ ...before, ...changes }, true));
  for (const changes of [
    { exceptions: 0 },
    { unique: false },
    { events: ["click"] },
    { events: [...after.events, "click"] },
    { frame: { ...frame, effects: ["visible", "visible"] } },
  ])
    assert.throws(() => reconcile(observed, declared, before, { ...after, ...changes }, true));
  assert.throws(() =>
    reconcile({ ...observed, bytes: `${bytes} ` }, declared, before, after, true),
  );
  assert.throws(() => reconcile(observed, { ...declared, resetId: "other" }, before, after, true));
  for (const kind of ["exploratory", "reproduction"]) {
    const other = { ...declared, origin: { kind } };
    const bytes = JSON.stringify({ scope: { ...scope, declared: other }, sample });
    assert.throws(() =>
      reconcile({ bytes, pins: { runId: "only", sha256: sha(bytes) } }, other, before, after, true),
    );
  }
});
