import { limits, nextStep } from "./witness.js";
import type { readWitness } from "./witness-reader.js";

export const CONTRAST_VERSION = "testcapabilities.contrast.v1";
export const boundary = `${limits} A difference may still be broken. Not correctness, equivalence or a suite verdict. No handler, pixel, content, persistence or later-event evidence. Zero cannot rule out suppressed or caught exceptions. Incidental DOM IDs are not sampled; semantic hashes are compared exactly. Timing is reported, not compared: independently check the sampling recipe and resets; distinct pins cannot prove independence or stability.`;
export const guidance = {
  ...nextStep,
  instruction: `Check trusted pin sources, scope and reset conditions independently. Check requested and companion transitions separately from exceptions; a lower count alone cannot show a reveal. ${nextStep.instruction}`,
};

type Verified = ReturnType<typeof readWitness>;
const record = ({ fileSha256, reach, missing, witness }: Verified) => ({
  fileSha256,
  reach,
  missing,
  witness,
});
type RecordEntry = ReturnType<typeof record>;
function ordered(group: Verified[]) {
  return group.map(record).sort((a, b) => {
    const x = a.witness.scope.runId + a.fileSha256;
    const y = b.witness.scope.runId + b.fileSha256;
    return x < y ? -1 : x > y ? 1 : 0;
  });
}
const distinct = (keys: string[]) => new Set(keys).size === keys.length;
const same = (values: unknown[]) =>
  new Set(values.map((value) => JSON.stringify(value))).size === 1;
const build = ({
  witness: {
    scope: { declared },
  },
}: RecordEntry) => [declared.revision, declared.artifactSha256];

// Origin is a declaration, not another input to open. Reject contradictory references
// to supplied pins. Neither a reproduction label nor different IDs prove a fresh reset.
function coherentOrigins(all: RecordEntry[]) {
  const claims = all.map(({ fileSha256, witness }) => [witness.scope.runId, fileSha256]);
  for (const { witness } of all) {
    const { origin } = witness.scope.declared;
    if (origin.kind === "reproduction") claims.push([origin.originalRunId, origin.originalSha256]);
  }
  return claims.every(([id, hash]) =>
    claims.every(([otherId, otherHash]) => (id === otherId) === (hash === otherHash)),
  );
}
function compatibility(before: RecordEntry[], after: RecordEntry[]) {
  const all = [...before, ...after];
  const scopes = all.map((r) => r.witness.scope);
  const samples = all.map((r) => r.witness.sample);
  const declarations = scopes.map((s) => s.declared);
  const positive = {
    action: "observed_delivery",
    target: "same_declared_button_hash",
    effects: "same_ordered_anchor_hashes",
    recipe: "same_declared_preconditions_hash",
    browser: "same_declared_browser_version",
    initial_state: "same_initial_frame",
    initial_events: "same_pre_click_counts",
    sensors: "no_flagged_gaps",
    runs: "distinct_run_ids",
    resets: "distinct_declared_resets",
    origins: "consistent_pin_references",
    repeats: "single_build_per_side",
  } as const;
  const check = (
    aspect: keyof typeof positive,
    compatible: boolean,
    mismatch: string,
    ...locators: string[]
  ) => ({
    aspect,
    compatible,
    reason: compatible ? positive[aspect] : mismatch,
    locators,
  });
  return [
    check(
      "action",
      samples.every((s) => s.action === "delivered"),
      "delivery_not_established",
      "/scope/stimulus",
      "/sample/action",
    ),
    check(
      "target",
      same(scopes.map((s) => s.button)),
      "different_button",
      "/scope/identity",
      "/scope/button",
    ),
    check(
      "effects",
      same(scopes.map((s) => s.anchors)),
      "different_ordered_anchors",
      "/scope/effects",
      "/scope/anchors",
    ),
    check(
      "recipe",
      same(declarations.map((d) => d.preconditionsSha256)),
      "different_preconditions",
      "/scope/declared/preconditionsSha256",
    ),
    check(
      "browser",
      same(declarations.map((d) => d.browserVersion)),
      "different_browser",
      "/scope/declared/browserVersion",
    ),
    check(
      "initial_state",
      same(samples.map((s) => s.before)),
      "different_start_or_viewport",
      "/sample/before",
    ),
    check(
      "initial_events",
      samples.every((s) => s.errors !== null) &&
        same(samples.map((s) => [s.errors?.beforeClick, s.errors?.rejectionsBefore])),
      "missing_or_different_pre_click_counts",
      "/sample/errors",
    ),
    check(
      "sensors",
      all.every((r) => r.missing.length === 0),
      "insufficient_observations",
      "/scope/sensors",
      "/sample/before",
      "/sample/after",
      "/sample/errors",
      "/sample/action",
    ),
    check("runs", distinct(scopes.map((s) => s.runId)), "duplicate_run", "/scope/runId"),
    check(
      "resets",
      distinct(declarations.map((d) => d.resetId)),
      "duplicate_reset",
      "/scope/declared/resetId",
    ),
    check(
      "origins",
      coherentOrigins(all),
      "conflicting_origin",
      "/scope/declared/origin",
      "/scope/runId",
    ),
    check(
      "repeats",
      same(before.map(build)) && same(after.map(build)),
      "mixed_builds_within_side",
      "/scope/declared/revision",
      "/scope/declared/artifactSha256",
    ),
  ];
}

type Value = string | boolean | number;
function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing sample escaped compatibility checks");
  return value;
}
// Pointers on each row apply to every pinned witness on BOTH sides in evidence order.
// Only evaluated for complete samples. No masking, tolerance, averaging or majority vote.
function dimensions(before: RecordEntry[], after: RecordEntry[], sameBuild: boolean) {
  const { scope } = before[0].witness;
  type Sample = RecordEntry["witness"]["sample"];
  function row(
    name: string,
    startPointer: string,
    endPointer: string,
    read: (s: Sample) => [Value, Value],
  ) {
    const pairs = (group: RecordEntry[]) =>
      group.map((r) => {
        const [start, end] = read(r.witness.sample);
        return { start, end };
      });
    const left = pairs(before);
    const right = pairs(after);
    const equal = same([...left, ...right]);
    const unstable = !same(left) || !same(right) || (sameBuild && !equal);
    return {
      name,
      startPointer,
      endPointer,
      before: left,
      after: right,
      comparison: unstable ? "unstable" : equal ? "unchanged" : "changed",
    };
  }
  const rows = [
    ...scope.anchors.map((_, i) =>
      row(
        i === 0 ? "requested" : `companion_${i}`,
        `/sample/before/effects/${i}`,
        `/sample/after/effects/${i}`,
        (s) => [s.before.effects[i], s.after.effects[i]],
      ),
    ),
    row("window_errors", "/sample/errors/beforeClick", "/sample/errors/afterClick", (s) => [
      required(s.errors).beforeClick,
      required(s.errors).afterClick,
    ]),
    row(
      "unhandled_rejections",
      "/sample/errors/rejectionsBefore",
      "/sample/errors/rejectionsAfter",
      (s) => [required(s.errors).rejectionsBefore, required(s.errors).rejectionsAfter],
    ),
    row("button", "/sample/before/button", "/sample/after/button", (s) => [
      s.before.button,
      s.after.button,
    ]),
    row("enabled", "/sample/before/enabled", "/sample/after/enabled", (s) => [
      required(s.before.enabled),
      required(s.after.enabled),
    ]),
  ];
  if (rows.some((r) => r.comparison === "unstable")) {
    for (const r of rows) if (r.comparison === "changed") r.comparison = "withheld";
  }
  return rows;
}

export function assessInputs(left: Verified[], right: Verified[]) {
  const before = ordered(left);
  const after = ordered(right);
  const checks = compatibility(before, after);
  const compatible = checks.every((c) => c.compatible);
  const sameBuild = same([...before, ...after].map(build));
  return { before, after, checks, compatible, sameBuild };
}

export function compareVerified(assessment: ReturnType<typeof assessInputs>) {
  const { before, after, checks, compatible, sameBuild } = assessment;
  const rows = compatible ? dimensions(before, after, sameBuild) : [];
  const outcome = !compatible
    ? "INCOMPARABLE"
    : rows.some((r) => r.comparison === "unstable")
      ? "UNSTABLE"
      : rows.some((r) => r.comparison === "changed")
        ? "DIFFERENT"
        : "NO_DIFFERENCE_SEEN";
  return {
    schemaVersion: CONTRAST_VERSION,
    outcome,
    effect: "read_only",
    authorization: "not_granted",
    pins: "matched_supplied",
    attribution: "declared_not_authenticated",
    freshness: "historical",
    behavioralProof: "not_established",
    sameBuild,
    checks,
    dimensions: rows,
    evidence: { before, after },
    limits: boundary,
    nextStep: guidance,
  } as const;
}
