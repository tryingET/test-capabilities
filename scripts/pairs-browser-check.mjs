import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { fixture } from "../examples/demo/pair-fixtures.mjs";
import { checkShape } from "../tests/helpers/check-shape.mjs";
import { checkChallenge } from "./challenge-browser-check.mjs";
import { pairsCommand } from "./guide-contract.mjs";

// Checks records and installed offline readers only; no browser action.
export function installedVerifier(work) {
  assert.equal(fs.realpathSync(work), work);
  assert.match(work, /\/pairs-pack-[A-Za-z0-9]{8}$/);
  const install = `${work}/correction`;
  const root = `${install}/node_modules/test-capabilities`;
  const shim = `${install}/node_modules/.bin/test-capabilities`;
  const authorize = "--authorize-disposable-series";
  const read = (file) => fs.readFileSync(file, "utf8");
  const json = (file) => JSON.parse(read(file));
  const hash = (data) => createHash("sha256").update(data).digest("hex");
  const schemaFile = "schemas/testcapabilities.pairs.v1.schema.json";
  const schema = json(`${root}/${schemaFile}`);
  for (const file of [
    "README.md",
    schemaFile,
    "bin/test-capabilities",
    ...["pairs", "pair-pipe", "pair-fixtures", "witness"].map((n) => `examples/demo/${n}.mjs`),
  ]) {
    assert.equal(hash(read(`${root}/${file}`)), hash(read(file)), file);
  }
  assert.ok(read(`${root}/README.md`).includes(`\n${pairsCommand}\n`));
  assert.equal(
    pairsCommand,
    `node node_modules/test-capabilities/examples/demo/pairs.mjs correction ${authorize} --json`,
  );
  // Expected traces, not labels returned by the collector. No study fixtures or scoring.
  const controls = {
    correction: ["broken", "reveal", "DIFFERENT"],
    suppression: ["broken", "silent", "DIFFERENT"],
    incidental: ["reveal", "reveal", "NO_DIFFERENCE_SEEN"],
    self: ["broken", "broken", "NO_DIFFERENCE_SEEN"],
    disagreement: ["broken", "sensitive", "UNSTABLE"],
    missing: ["broken", "disabled", "INCOMPARABLE"],
  };
  const order = ["before1", "after1", "before2", "after2"];
  const builds = {};
  for (const kind of ["broken", "reveal", "silent", "sensitive", "disabled"]) {
    const { html } = fixture(kind);
    function object(type, input) {
      return execFileSync("/usr/bin/git", ["hash-object", "-t", type, "--stdin"], {
        input,
        cwd: work,
        encoding: "utf8",
        timeout: 5000,
      }).trim();
    }
    const tree = object(
      "tree",
      Buffer.concat([Buffer.from("100644 index.html\0"), Buffer.from(object("blob", html), "hex")]),
    );
    const revision = object(
      "commit",
      `tree ${tree}\nauthor Fixture <fixture@example.invalid> 1 +0000\ncommitter Fixture <fixture@example.invalid> 1 +0000\n\nFixture\n`,
    );
    builds[kind] = {
      revision,
      artifactSha256: hash(html),
      domSha256: hash(html.slice("<!doctype html>".length)),
    };
  }
  function run(cmd, args, cwd, timeout = 5000) {
    const result = spawnSync(cmd, args, { cwd, timeout, killSignal: "SIGKILL", encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return result;
  }
  const used = new Set();
  let browser;
  let lastFinish = 0;
  function checkSlot(dir, r, pin, i) {
    const slot = order[i];
    const kind = controls[r.scenario][i % 2];
    const enabled = kind !== "disabled";
    const opens = kind === "reveal" || (kind === "sensitive" && slot === "after2");
    const exceptions = Number(kind === "broken");
    const e = r.evidence[i];
    const { resetId, id, targetId, reset, browserVersion } = e;
    browser ??= browserVersion;
    assert.equal(browserVersion, browser);
    assert.equal(reset.entries, 0);
    assert.deepEqual(reset.interfaces, ["lo"]);
    // nsfs inode numbers identify concurrent namespaces, not successive ones.
    // Match against the live host. Require serial times, unique profiles, targets, resets and runs.
    assert.match(reset.namespace, /^net:\[\d+\]$/);
    assert.notEqual(reset.namespace, fs.readlinkSync("/proc/self/ns/net"));
    assert.equal(reset.profile, `/proof/${resetId}`);
    assert.ok(id.endsWith(`-${slot.at(-1)}`));
    for (const key of [resetId, id, targetId, pin.runId, pin.sha256, reset.profile]) {
      assert.ok(key && !used.has(key));
      used.add(key);
    }
    const { revision, artifactSha256, domSha256 } = builds[kind];
    const file = `${slot}.json`;
    const raw = read(`${dir}/${file}`);
    const witness = JSON.parse(raw);
    const { scope, sample } = witness;
    assert.ok(Date.parse(scope.startedAt) > lastFinish);
    lastFinish = Date.parse(witness.finishedAt);
    assert.ok(lastFinish - Date.parse(scope.startedAt) < 12000);
    assert.deepEqual(pin, { file, side: slot.slice(0, -1), runId: scope.runId, sha256: hash(raw) });
    const declared = {
      revision,
      artifactSha256,
      preconditionsSha256: hash(JSON.stringify(r.recipe)),
      resetId,
      browserVersion,
      origin: { kind: "fresh" },
    };
    assert.deepEqual(scope.declared, declared);
    assert.equal(scope.button, hash("Open"));
    assert.deepEqual(scope.anchors, [hash("Panel"), hash("Hint")]);
    const frame = {
      button: "visible",
      enabled,
      effects: ["hidden", "visible"],
      width: 800,
      height: 600,
    };
    const before = { unique: true, frame, events: [], exceptions: 0 };
    const after = {
      unique: true,
      frame: { ...frame, effects: [opens ? "visible" : "hidden", "visible"] },
      events: enabled ? ["mousedown", "mouseup", "click"] : [],
      exceptions,
    };
    const start = { slot, id, targetId, reset, domSha256, ...declared, before };
    assert.deepEqual(json(`${dir}/${slot}.reset`), { slot, resetId, revision, artifactSha256 });
    assert.deepEqual(json(`${dir}/${slot}.start`), start);
    const intent = `${dir}/${slot}.intent`;
    if (enabled)
      assert.deepEqual(json(intent), {
        targetId,
        resetId,
        mouse: { x: 40, y: 25, button: "left", clickCount: 1, modifiers: 0 },
      });
    else assert.ok(!fs.existsSync(intent));
    assert.deepEqual(json(`${dir}/${slot}.direct`), after);
    const action = enabled ? "delivered" : "not_observed";
    assert.deepEqual(e, { ...start, after, action, runId: pin.runId, sha256: pin.sha256 });
    assert.equal(sample.action, action);
    assert.equal(sample.clickMs !== null, enabled);
    assert.deepEqual(sample.before, before.frame);
    assert.deepEqual(sample.after, after.frame);
    assert.deepEqual(sample.errors, {
      beforeClick: 0,
      afterClick: exceptions,
      rejectionsBefore: 0,
      rejectionsAfter: 0,
    });
    return witness;
  }
  function compare(dir, pins, swap = false) {
    const args = pins.flatMap(({ side, file, runId, sha256 }, i) => [
      `--${side}`,
      swap && i === 0 ? pins[1].file : file,
      `--${side}-run-id`,
      runId,
      `--${side}-sha256`,
      sha256,
    ]);
    const result = run(shim, ["contrast", ...args, "--json"], dir);
    assert.equal(result.status, swap ? 1 : 0);
    return JSON.parse(result.stdout);
  }
  function checkContrast(dir, r, pins, witnesses) {
    const text = read(`${dir}/contrast-${pins.length}.json`);
    const c = JSON.parse(text);
    assert.deepEqual(c, compare(dir, pins));
    assert.equal(c.pins, "matched_supplied");
    assert.equal(c.authorization, "not_granted");
    assert.equal(c.effect, "read_only");
    const unstable = r.scenario === "disagreement" && pins.length === 4;
    const missing = r.scenario === "missing";
    const same = ["self", "incidental"].includes(r.scenario);
    assert.equal(c.sameBuild, same);
    assert.equal(
      c.outcome,
      missing ? "INCOMPARABLE" : unstable ? "UNSTABLE" : same ? "NO_DIFFERENCE_SEEN" : "DIFFERENT",
    );
    if (pins.length === r.evidence.length)
      assert.deepEqual(r.contrast, {
        file: `contrast-${pins.length}.json`,
        sha256: hash(text),
        outcome: c.outcome,
      });
    assert.deepEqual(
      c.checks.filter((x) => !x.compatible).map((x) => x.aspect),
      missing ? ["action", "initial_state", "sensors"] : [],
    );
    const rows = {
      requested: (d) => d.frame.effects[0],
      companion_1: (d) => d.frame.effects[1],
      window_errors: (d) => d.exceptions,
      unhandled_rejections: () => 0,
      button: (d) => d.frame.button,
      enabled: (d) => d.frame.enabled,
    };
    assert.deepEqual(
      c.dimensions.map((d) => d.name),
      missing ? [] : Object.keys(rows),
    );
    for (const side of ["before", "after"]) {
      const slots = r.evidence
        .slice(0, pins.length)
        .filter((e) => e.slot.startsWith(side))
        .sort((a, b) => (a.runId < b.runId ? -1 : 1));
      assert.equal(c.evidence[side].length, slots.length);
      for (const [i, s] of slots.entries()) {
        const w = c.evidence[side][i];
        assert.equal(w.fileSha256, s.sha256);
        assert.deepEqual(w.witness, witnesses[order.indexOf(s.slot)]);
        assert.equal(w.reach, s.action === "delivered" ? "observed_delivery" : "not_established");
      }
      for (const row of c.dimensions) {
        const pick = rows[row.name];
        assert.deepEqual(
          row[side],
          slots.map((s) => ({ start: pick(s.before), end: pick(s.after) })),
        );
        let expected = "unchanged";
        if (row.name === "requested" && r.scenario === "correction") expected = "changed";
        if (row.name === "requested" && unstable) expected = "unstable";
        if (row.name === "window_errors" && !same) expected = unstable ? "withheld" : "changed";
        assert.equal(row.comparison, expected);
      }
    }
  }

  return function verify(name, child) {
    const outcome = controls[name][2];
    const dir = `${work}/${name}/pairs`;
    const human = name === "suppression";
    const r = json(`${dir}/report.json`);
    console.log(
      name,
      child.status,
      r.reason,
      r.outcome,
      r.evidence.length,
      hash(read(`${dir}/report.json`)),
    );
    checkShape(schema, r, name);
    assert.equal(r.scenario, name);
    assert.equal(r.outcome, outcome);
    const missing = name === "missing";
    const disagree = name === "disagreement";
    assert.equal(child.status, missing || disagree ? 1 : 0);
    assert.equal(
      r.reason,
      missing ? "prerequisite_gap" : disagree ? "disagreement" : "repeated_samples",
    );
    assert.equal(
      r.repeatability,
      missing ? "not_established" : disagree ? "disagreed" : "agreed_in_sample",
    );
    assert.equal(r.authorization, "not_granted");
    assert.equal(r.effect, "disposable_series_recorded");
    assert.deepEqual(r.budgets, { slots: 4, browserMs: 12000, readerMs: 5000 });
    assert.equal(r.recipe.waitMs, 100);
    assert.deepEqual(json(`${dir}/series.lock`), {
      scenario: name,
      budgets: r.budgets,
      recipe: r.recipe,
      order,
      onUncertainty: r.nextStep,
    });
    const summary = read(`${dir}/summary.txt`);
    assert.equal(child.stdout, human ? summary : `${read(`${dir}/report.json`)}\n`);
    for (const s of [
      name,
      r.outcome,
      r.effect,
      r.reason,
      r.repeatability,
      r.authorization,
      r.limits,
      r.nextStep,
      r.recipe.noise,
      r.contrast.file,
    ])
      assert.ok(summary.includes(s));
    assert.match(r.nextStep, /never retry/);
    const pins = child.stderr
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(pins.length, missing ? 2 : 4);
    assert.equal(r.evidence.length, pins.length);
    if (missing) assert.ok(!fs.readdirSync(dir).some((f) => /^(before|after)2\./.test(f)));
    const witnesses = pins.map((pin, i) => checkSlot(dir, r, pin, i));
    for (const e of r.evidence)
      assert.ok(
        summary.includes(
          `${e.slot}.json | ${e.action} | requested hidden -> ${e.after.frame.effects[0]} | companion visible -> visible | exceptions ${e.after.exceptions} | ${e.revision}`,
        ),
      );
    for (let n = 2; n <= pins.length; n++) checkContrast(dir, r, pins.slice(0, n), witnesses);
    const { error } = compare(dir, pins, true);
    assert.equal(error.code, "witness_identity");
    assert.equal(error.details.evidence, null);
    assert.equal(error.details.authorization, "not_granted");
    checkChallenge({
      dir,
      name,
      pins,
      hash,
      shim,
      run,
      contrast: json(`${dir}/${r.contrast.file}`),
    });
    console.log(`PASS: ${name} | Chrome ${browser} | ${pins.length} slots reconciled`);
  };
}
