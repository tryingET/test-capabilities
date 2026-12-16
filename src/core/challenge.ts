import { type Assertion, companions, type Spec } from "./challenge-spec.js";
import { boundary, type compareVerified, guidance as contrastGuidance } from "./contrast.js";
import { contrastText } from "./contrast-reader.js";

export const CHALLENGE_VERSION = "testcapabilities.challenge.v1";
export const limits = `Only sampled predicates. Page loaded = initial visible button, not navigation. Exception silence cannot show a reveal. No suite score or general detection probability. ${boundary}`;
export const guidance = {
  ...contrastGuidance,
  instruction: `Check the spec against the intended action and effects. Inspect requested_reveal and each companion even if unselected. ${contrastGuidance.instruction}`,
};

type Contrast = ReturnType<typeof compareVerified>;
type Entry = Contrast["evidence"]["before"][number];
function matches(spec: Spec, { witness: { scope } }: Entry) {
  return (
    scope.button === spec.button &&
    scope.anchors.length === spec.anchors.length &&
    scope.anchors.every((hash, i) => hash === spec.anchors[i])
  );
}

const box = (value: string) => value === "visible" || value === "hidden";
function evaluate(spec: Spec, id: Assertion, entry: Entry) {
  const {
    scope: { runId },
    sample: { action, before, after, errors },
  } = entry.witness;
  const result = (
    status: "pass" | "fail" | "unavailable",
    reason: string,
    ...locators: string[]
  ) => ({ runId, fileSha256: entry.fileSha256, status, reason, locators });
  if (!matches(spec, entry))
    return result("unavailable", "outside_spec", "/scope/button", "/scope/anchors");
  if (id === "page_loaded") {
    const ref = "/sample/before/button";
    if (!box(before.button)) return result("unavailable", "button_unobserved", ref);
    return before.button === "visible"
      ? result("pass", "initial_button_visible", ref)
      : result("fail", "initial_button_hidden", ref);
  }
  if (action !== "delivered") return result("unavailable", "click_unconfirmed", "/sample/action");
  if (id === "no_exceptions") {
    const ref = "/sample/errors";
    return errors && Object.values(errors).every((n) => n === 0)
      ? result("pass", "zero_observed", ref)
      : result("fail", "exception_observed", ref);
  }
  const reveal = id === "requested_reveal";
  const i = reveal ? 0 : companions.indexOf(id) + 1;
  const refs = [`/scope/anchors/${i}`, `/sample/before/effects/${i}`, `/sample/after/effects/${i}`];
  const start = before.effects[i];
  const end = after.effects[i];
  if (!box(start) || !box(end)) return result("unavailable", "missing_visibility", ...refs);
  if (reveal && start !== "hidden") return result("fail", "not_initially_hidden", ...refs);
  if (!reveal && start !== "visible") return result("fail", "not_initially_visible", ...refs);
  return end === "visible"
    ? result("pass", reveal ? "revealed" : "visible_at_both_samples", ...refs)
    : result("fail", "ends_hidden", ...refs);
}
function side(spec: Spec, id: Assertion, entries: Entry[]) {
  const samples = entries.map((entry) => evaluate(spec, id, entry));
  const unanimous = samples.every((s) => s.status === samples[0].status);
  return { status: unanimous ? samples[0].status : "unavailable", samples } as const;
}

type Status = ReturnType<typeof side>["status"];
function detection(outcome: Contrast["outcome"], left: Status, right: Status) {
  if (
    outcome === "INCOMPARABLE" ||
    outcome === "UNSTABLE" ||
    left === "unavailable" ||
    right === "unavailable"
  )
    return { direction: "withheld", power: "unavailable" } as const;
  if (left === right)
    return {
      direction: left === "pass" ? "both_pass" : "both_fail",
      power: "ineffective",
    } as const;
  return {
    direction: left === "pass" ? "pass_to_fail" : "fail_to_pass",
    power: "distinguishes",
  } as const;
}

export function challenge(spec: Spec, specSha256: string, contrast: Contrast) {
  const { before, after } = contrast.evidence;
  const scopeMatches = [...before, ...after].every((entry) => matches(spec, entry));
  const outcome = scopeMatches ? contrast.outcome : "INCOMPARABLE";
  const diagnostics: Assertion[] = [
    "requested_reveal",
    ...companions.slice(0, spec.anchors.length - 1),
    "no_exceptions",
  ];
  const rows = [...new Set([...diagnostics, ...spec.assertions])].map((id) => {
    const left = side(spec, id, before);
    const right = side(spec, id, after);
    return {
      id,
      selected: spec.assertions.includes(id),
      before: left,
      candidate: right,
      ...detection(outcome, left.status, right.status),
    };
  });
  const selected = rows.filter((r) => r.selected);
  const counts = {
    selected: selected.length,
    distinguishes: selected.filter((r) => r.power === "distinguishes").length,
    ineffective: selected.filter((r) => r.power === "ineffective").length,
    unavailable: selected.filter((r) => r.power === "unavailable").length,
    basis:
      "Each selected assertion once, including unavailable. Either direction distinguishes. Diagnostics excluded.",
  };
  return {
    schemaVersion: CHALLENGE_VERSION,
    outcome,
    scopeMatches,
    effect: "read_only",
    authorization: "not_granted",
    behavioralProof: "not_established",
    specSha256,
    spec,
    rows,
    counts,
    contrast,
    limits,
    nextStep: guidance,
  } as const;
}

export function challengeText(report: ReturnType<typeof challenge>) {
  const { spec, counts, rows } = report;
  const series = ({ status, samples }: ReturnType<typeof side>) =>
    `${status} [${samples.map((s, i) => `${i}: ${s.status} ${s.reason} (${s.locators.join(", ")})`).join("; ")}]`;
  return [
    `${report.schemaVersion} ${report.outcome} | ${report.effect}; authorization=${report.authorization}; scopeMatches=${report.scopeMatches}`,
    `Spec sha256=${report.specSha256} button=${spec.button} anchors=${spec.anchors.join(", ")}`,
    "Local checks by evidence index (candidate = after). Only direction and power compare sides.",
    ...rows.map(
      (r) =>
        `${r.id} (${r.selected ? "selected" : "diagnostic"}): before ${series(r.before)} | candidate ${series(r.candidate)} | ${r.direction}, ${r.power}`,
    ),
    `Selected=${counts.selected}, distinguishes=${counts.distinguishes}, ineffective=${counts.ineffective}, unavailable=${counts.unavailable}. ${counts.basis}`,
    limits,
    guidance.instruction,
    "Underlying witness comparison only (without spec):",
    contrastText(report.contrast),
  ].join("\n");
}
