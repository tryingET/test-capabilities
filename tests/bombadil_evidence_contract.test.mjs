import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { freezeBudgets } from "./helpers/frozen-budgets.mjs";
import { legacyScript, legacyTrace, writeTrace } from "./helpers/legacy-bombadil.mjs";
import { importRuntimeModule } from "./helpers/runtime-dist.mjs";

const { executeTestOperation } = await importRuntimeModule("index.js");
const TIMEOUT_MS = 150;

// Exercise the public operation, not a reconstruction of its determination or summary.
// The helper budgets run on a frozen clock: a slow host can delay the fake for any length of time
// without turning its answer into a timeout, and the timeout scenario expires exactly its own
// budget once the fake has shown that it is running (AK11249).
async function run(t, type, script, { mixed, missing, timeout, denied, pair, old, replay } = {}) {
  const clock = freezeBudgets(t); // first: its cleanup runs before the directory is removed
  const dir = mkdtempSync(path.join(os.tmpdir(), "bombadil-proof-"));
  const binary = path.join(dir, "bombadil");
  const config = path.join(dir, "suite.yaml");
  const env = {
    TEST_CAPABILITIES_RECEIPTS_DIR: path.join(dir, "receipts"),
    TEST_CAPABILITIES_BOMBADIL_BIN: binary,
  };
  for (const [key, value] of Object.entries(env)) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (before === undefined) delete process.env[key];
      else process.env[key] = before;
    });
  }
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const traceFile = `${binary}.jsonl`;
  if (old) writeFileSync(traceFile, "previous attempt\n");
  if (!missing) {
    writeFileSync(binary, legacyScript(`#!/bin/sh\nset -e\nTRACE_PATH="$0.jsonl"\n${script}\n`), {
      mode: 0o755,
    });
  }
  writeFileSync(
    config,
    JSON.stringify({
      version: "2.0",
      name: "Attempt vs evidence",
      targets: {
        web: "https://example.com",
        cli: mixed === "zero" ? "/bin/false" : process.execPath,
      },
      mutation: { allow_origins: denied ? [] : ["https://example.com"] },
      receipts: { ephemeral: true },
      agents: {
        probe: {
          type,
          enabled: true,
          duration: timeout ? `${TIMEOUT_MS}ms` : "2s",
          ...(old ? { bombadil: { output_path: traceFile } } : {}),
          ...(replay ? { bombadil: { reproduce_trace: traceFile } } : {}),
        },
        ...(pair ? { second: { type, enabled: true, duration: "2s" } } : {}),

        ...(mixed ? { other: { type: "cli-tester", enabled: true } } : {}),
      },
      intelligence: {
        self_healing: false,
        prediction: false,
        correlation: true,
        collective: false,
      },
      quantum: { enabled: false },
      chaos: { enabled: false },
    }),
  );
  const pending = executeTestOperation({ config });
  if (timeout) {
    // The fake wrote its marker after its banner and now stalls: expire exactly its budget.
    await clock.until(() => existsSync(`${binary}.started`), pending);
    await clock.expire(pending, TIMEOUT_MS);
  }
  const { result, summary } = await pending;
  const observation = result.observations.find((entry) => entry.agent === "probe");
  assert.ok(observation);
  assert.deepEqual(summary.coverage, result.coverage);
  assert.deepEqual(summary.determination, result.determination);
  assert.equal(summary.health, result.passed ? "pass" : "fail");
  if (mixed) {
    assert.deepEqual(result.coverage.measuredDimensions, ["edgeCases"]);
    const other = result.observations.find((entry) => entry.agent === "other");
    const expected = mixed === "zero" ? 0 : 100;
    assert.equal(result.coverage.edgeCases, expected);
    assert.equal(result.coverage.overall, expected);
    assert.equal(other.coverage.edgeCases, expected);
    assert.equal(other.status, mixed === "zero" ? "errored" : "passed");
  } else {
    assert.deepEqual(result.coverage.measuredDimensions, []);
    assert.ok(result.coverage.unmeasuredDimensions.includes("edgeCases"));
    assert.equal(result.coverage.status, "unmeasured");
    assert.match(result.determination.reason, /coverage unmeasured/);
    assert.doesNotMatch(result.determination.reason, /coverage 0%/);
  }
  assert.equal(observation.coverage?.edgeCases, undefined);
  return { result, summary, observation };
}

function noProof({ result, summary, observation }, value, receipt = "applied") {
  assert.equal(result.passed, false);
  assert.equal(summary.determination.value, value);
  assert.notEqual(observation.status, "passed");
  assert.deepEqual(result.mutations?.map((item) => item.outcome) ?? [], receipt ? [receipt] : []);
  assert.ok(!result.findings.some((f) => f.id.endsWith("-property-violation")));
  assert.ok(!result.observations.some((o) => o.semantics?.failureClass === "property_violation"));
  assert.ok(
    !result.observations.some((o) => o.evidence.includes("failureClass:property_violation")),
  );
}

const banner = "echo 'invariant violation' >&2; echo 'starting test'";
function trace(row, exit = 2) {
  return `${writeTrace(row)}\necho "storing trace in $TRACE_PATH" >&2\n${banner}\nexit ${exit}`;
}

for (const type of ["bombadil", "terminal-fuzzer"]) {
  test(`${type}: a banner consumes an attempt, not a target observation`, async (t) => {
    const actual = await run(t, type, banner);
    noProof(actual, "unverified");
    assert.equal(actual.summary.bases.no_evidence, 1);
    assert.equal(actual.summary.outcomes.empty, 1);
    assert.equal(actual.observation.outcome.basis, "no_evidence");
    assert.equal(actual.observation.status, "skipped");
    assert.deepEqual(actual.result.findings, []);
  });
  test(`${type}: silence leaves the ledger key locked`, async (t) => {
    const actual = await run(t, type, "exit 0");
    noProof(actual, "indeterminate", "unknown");
    assert.equal(actual.result.findings[0].id, "probe-outcome-unknown");
  });
  test(`${type}: time budget with output is not proof`, async (t) => {
    const actual = await run(t, type, `${banner}\n: > "$0.started"\nexec sleep 600`, {
      timeout: true,
    });
    noProof(actual, "indeterminate");
    assert.equal(actual.observation.outcome.class, "timeout");
    assert.equal(actual.summary.bases.indeterminate, 1);
  });
  test(`${type}: spawn refused before acting`, async (t) => {
    const actual = await run(t, type, "", { missing: true });
    noProof(actual, "failed", "failed");
    assert.equal(actual.result.findings[0].id, "probe-runtime-failed");
  });
  test(`${type}: nonzero with junk bytes is a runtime fault`, async (t) => {
    const actual = await run(t, type, trace("{}"));
    noProof(actual, "failed");
    assert.equal(actual.result.findings[0].id, "probe-runtime-failed");
    assert.equal(actual.observation.outcome.class, "error");
    assert.equal(actual.observation.outcome.payload.empty, true);
  });
  test(`${type}: independent CLI coverage cannot certify the empty probe`, async (t) => {
    const actual = await run(t, type, banner, { mixed: true });
    noProof(actual, "unverified");
    assert.equal(actual.summary.bases.no_evidence, 1);
    assert.equal(actual.summary.bases.evidence, 1);
    assert.equal(
      actual.result.observations.find((o) => o.kind === "correlation").status,
      "skipped",
    );
  });
  test(`${type}: a measured zero from a failing CLI stays zero`, async (t) => {
    noProof(await run(t, type, banner, { mixed: "zero" }), "failed");
  });
  test(`${type}: two runtime faults cannot synthesize a property finding`, async (t) => {
    const { result } = await run(t, type, `${banner}\nexit 2`, { pair: true });
    assert.equal(result.determination.value, "failed");
    assert.deepEqual(
      result.mutations.map((m) => m.outcome),
      ["applied", "applied"],
    );
    const root = result.observations.find((o) => o.kind === "root_cause");
    assert.equal(root?.semantics.failureClass, "component_failure_surface");
    assert.equal(root.semantics.calibration.signalCount, 2);
    assert.ok(!result.observations.some((o) => o.semantics?.failureClass === "property_violation"));
  });
}

test("web: denied origin never acts or contributes measured zero", async (t) => {
  noProof(await run(t, "bombadil", banner, { denied: true }), "failed", null);
});

const violation = legacyTrace({ violation: true });
for (const [label, row, exit] of [
  ["invalid JSON", "junk"],
  ["empty", ""],
  ["clean", legacyTrace()],
  ["partial", `${violation}\n{`],
  ["foreign", legacyTrace({ violation: true, url: "https://wrong.example/" })],
  ["copied", legacyTrace({ violation: true, timestamp: 123 })],
  ["untyped", legacyTrace({ violations: [{ name: "oops", violation: { False: {} } }] })],
  [
    "stale condition",
    legacyTrace({
      violations: [
        { name: "invariant", violation: { False: { time: 1, condition: "ok", snapshots: [] } } },
      ],
    }),
  ],
  ["other exit", violation, 3],
]) {
  test(`web: ${label} cannot explain a nonzero exit as a property violation`, async (t) => {
    const actual = await run(t, "bombadil", trace(row, exit));
    noProof(actual, "failed");
    assert.equal(actual.result.findings[0].id, "probe-runtime-failed");
  });
}

test("web: a legacy directory with an observed page is step evidence, not coverage", async (t) => {
  const actual = await run(
    t,
    "bombadil",
    `mkdir "$0.out"\n${writeTrace(legacyTrace(), '"$0.out/trace.jsonl"')}\necho "storing trace in $0.out" >&2`,
  );
  assert.equal(actual.observation.status, "passed");
  assert.equal(actual.observation.outcome.class, "success");
  assert.equal(actual.summary.bases.evidence, 1);
  assert.equal(actual.summary.determination.value, "unverified");
  assert.doesNotMatch(actual.summary.determination.reason, /no evidence either way/);
});

test("web: typed trace plus a separate measured sensor can verify", async (t) => {
  const actual = await run(t, "bombadil", trace(legacyTrace(), 0), { mixed: true });
  assert.equal(actual.observation.status, "passed");
  assert.equal(actual.summary.health, "pass");
  assert.equal(actual.summary.bases.evidence, 2);
});

test("AK11908: the fake stamps microseconds with GNU and with uutils date, which drops the zeros of %6N", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bombadil-date-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    path.join(dir, "date"),
    '#!/bin/sh\ncase "$1" in +%s%N) echo 1700000000003012345;; *) echo 1700000000301234;; esac\n',
    { mode: 0o755 },
  );
  const file = path.join(dir, "trace.jsonl");
  spawnSync("/bin/sh", ["-c", writeTrace(legacyTrace(), '"$TRACE_PATH"')], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, TRACE_PATH: file },
  });
  assert.equal(JSON.parse(readFileSync(file, "utf8")).timestamp, 1700000000003012);
});

test("web: legacy violation has a property diagnosis, never a percentage", async (t) => {
  const { result, observation, summary } = await run(t, "bombadil", trace(violation));
  assert.equal(result.mutations[0].outcome, "applied");
  assert.equal(result.findings[0].id, "probe-property-violation");
  assert.equal(observation.status, "failed");
  assert.equal(observation.semantics.failureClass, "property_violation");
  assert.equal(summary.determination.value, "failed");
  assert.equal(summary.bases.fault, 1);
});

test("web: a silent attempt cannot consume an unchanged configured trace", async (t) => {
  noProof(await run(t, "bombadil", "exit 0", { old: true }), "indeterminate", "unknown");
});

test("web: a reproduction input cannot attest to a new violation", async (t) => {
  noProof(await run(t, "bombadil", trace(violation), { replay: true }), "failed");
});

test("web: exit zero contradicting a violation cannot certify a target", async (t) => {
  noProof(await run(t, "bombadil", trace(violation, 0), { mixed: true }), "unverified");
});

test("web: supported legacy Always(False) is property evidence even without diagnostic words", async (t) => {
  const time = "NOW_US";
  const row = legacyTrace({
    violations: [
      {
        name: "invariant",
        violation: {
          Always: {
            start: time,
            time,
            end: null,
            subformula: { Thunk: { function: "ok", negated: false } },
            violation: { False: { time, condition: "ok", snapshots: [] } },
          },
        },
      },
    ],
  });
  const { result } = await run(
    t,
    "bombadil",
    `${writeTrace(`${legacyTrace()}\n${row}`)}\necho "storing trace in $TRACE_PATH"\nexit 2`,
  );
  assert.equal(result.findings[0].id, "probe-property-violation");
  assert.equal(result.determination.value, "failed");
});
