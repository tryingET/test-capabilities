import type { Command } from "commander";
import { contrastFlag } from "./cli-parser.js";
import { assessContrast, type ContrastOptions } from "./contrast-reader.js";
import { FrameworkError } from "./runtime-contract.js";
import { limits, nextStep } from "./witness.js";

const advice: Record<string, string> = {
  contrast_usage:
    "Check syntax: --for contrast, no other mode, directory, config or target; one to eight --before and --after leaves per side. Each file needs both independent --before-run-id and --before-sha256 (or --after-run-id and --after-sha256), in order. With no pins at all, inspection can only report blocked.",
  witness_file:
    "Check the private inbox inventory: stable, nonempty regular leaf, safe name, no links, at most 16 KiB.",
  witness_usage: "Check independent originals for lowercase run UUIDs and file SHA-256 values.",
  witness_identity:
    "Run ID or file hash disagrees. Reconcile ordering and provenance with the independent custodian; do not replace pins.",
  witness_invalid:
    "Check canonical witness bytes and required fields with the custodian; do not edit the file.",
  witness_schema: "Check format with the custodian: only witness.v1, not a saved result or report.",
  witness_integrity:
    "Check detached or inconsistent evidence against original records with the custodian.",
  independent_pins_required:
    "Check for trusted run IDs and file SHA-256 pins held separately for every file. Never derive them from these files or reports.",
  delivery_not_established:
    "Inspect recorded click identity and delivery. A mismatch or missing observation cannot exclude effects.",
  different_button: "Check exact button label hashes against the intended action.",
  different_ordered_anchors:
    "Check requested and companion identities and their order; do not discard anchors.",
  different_preconditions: "Compare declared setup digests against the intended recipe.",
  different_browser: "Check recorded browser versions against the intended environment.",
  different_start_or_viewport:
    "Inspect initial frames and viewport against the intended starting state.",
  missing_or_different_pre_click_counts:
    "Inspect recorded pre-click errors and rejections; missing counts are not zero.",
  insufficient_observations:
    "Inspect per-file gaps and sensor scope. Missing does not mean hidden or unchanged.",
  duplicate_run: "Check original run identities; copies are not repeats.",
  duplicate_reset: "Check reset records with the fixture owner; independence is not established.",
  conflicting_origin: "Reconcile run and digest references with original provenance records.",
  mixed_builds_within_side:
    "Check build assignments against the experiment record; do not cherry-pick repeats.",
};
function blocker(code: string, side: unknown = null) {
  return {
    code,
    side: side === "before" || side === "after" ? side : null,
    action:
      advice[code] ??
      "Check the evidence contract with the custodian; leave the originals untouched.",
  };
}

type Assessment = ReturnType<typeof assessContrast>;
function observations(records: Assessment["inputs"]["before"]) {
  return {
    samples: records.length === 1 ? "single" : "multiple",
    records: records.map(({ fileSha256, missing, reach, witness }) => ({
      runId: witness.scope.runId,
      fileSha256,
      action: witness.sample.action,
      reach,
      missing,
      companions: witness.scope.anchors.length - 1,
    })),
  };
}

function readiness(command: string, options?: Partial<ContrastOptions>) {
  let assessment: Assessment | undefined;
  const blockers: ReturnType<typeof blocker>[] = [];
  if (!options) blockers.push(blocker("contrast_usage"));
  else {
    try {
      assessment = assessContrast(options, true);
    } catch (error) {
      if (!(error instanceof FrameworkError)) throw error;
      blockers.push(blocker(error.code, error.details?.side));
    }
  }
  const inputs = assessment?.inputs;
  const checks = inputs?.checks ?? [];
  if (assessment?.inspectedOnly) blockers.push(blocker("independent_pins_required"));
  for (const check of checks) if (!check.compatible) blockers.push(blocker(check.reason));
  const ready = blockers.length === 0;
  return {
    schemaVersion: "testcapabilities.contrast-readiness.v1",
    command,
    operation: "contrast",
    status: ready ? "ready" : "blocked",
    effect: "read_only",
    authorization: "not_granted",
    comparison: "not_performed",
    behavioralProof: "not_established",
    freshness: "historical",
    attribution: "declared_not_authenticated",
    integrity: inputs ? "internally_consistent" : "not_established",
    pins: !inputs
      ? "not_established"
      : assessment?.inspectedOnly
        ? "not_checked"
        : "matched_supplied",
    required:
      "Independent run ID and file SHA-256 per witness, delivered click, matching button, ordered anchors, recipe, browser, start and pre-click counts. Complete button, requested and declared companion boxes, window errors and rejections. Distinct runs and resets, consistent origins and one build per side.",
    checks,
    blockers,
    optional:
      "Additional independent resets and companion anchors are optional to include, never ignored when present. A single sample on a side cannot test within-side repeatability; multiple declarations do not establish independent resets or stability. Without companions, other boxes are unobserved.",
    evidence: inputs
      ? { before: observations(inputs.before), after: observations(inputs.after) }
      : null,
    limits: `Only named local witness files are inputs. No probes, replay or comparison. A separate offline contrast must re-read and recheck all files with independent pins. A match cannot establish pin independence or stability. ${limits}`,
    nextStep: {
      actor: nextStep.actor,
      code: ready ? "check_scope" : "stop",
      instruction: ready
        ? `Check pin sources, scope, timing, resets and sensor adequacy independently before interpreting any contrast. Never use this report as a pin source. On uncertainty: ${nextStep.instruction}`
        : `Preserve receipts and locks. Never use this report as a pin source. ${nextStep.instruction}`,
    },
  } as const;
}

type Report = ReturnType<typeof readiness>;
function text(r: Report) {
  return [
    `${r.command} | contrast ${r.status} | prerequisites only, no result`,
    `${r.schemaVersion} ${r.effect}; authorization=${r.authorization}; ${r.integrity}; pins=${r.pins}; ${r.attribution}`,
    ...r.blockers.map((b) => `Blocked: ${b.side ? `${b.side}: ` : ""}${b.code}. ${b.action}`),
    `Required: ${r.required}`,
    ...r.checks.map((c) => `${c.aspect}: ${c.reason} (${c.locators.join(", ")})`),
    `Optional: ${r.optional}`,
    ...(["before", "after"] as const).flatMap((side) => {
      const group = r.evidence?.[side];
      return group
        ? [
            `${side} samples=${group.samples}`,
            ...group.records.map(
              (e) =>
                `${side} ${e.runId} sha256=${e.fileSha256} action=${e.action} reach=${e.reach} companions=${e.companions} gaps=${e.missing.join(", ") || "none flagged within scope"}`,
            ),
          ]
        : [];
    }),
    r.limits,
    `Operator: ${r.nextStep.instruction}`,
  ].join("\n");
}

// Check raw intent even on parse errors: Commander can consume another flag as a
// value or replace an earlier --for. Never fall through to probes or project hints.
export function contrastReadiness(args: string[], parsed?: Command) {
  const command = args[0];
  if (command !== "doctor" && command !== "plan") return false;
  const selectors = args.filter((a) => /^--for(=|$)/.test(a));
  const requested = args.some(
    (a, i) =>
      contrastFlag(a.split("=")[0]) ||
      a === "--for=contrast" ||
      (a === "--for" && args[i + 1] === "contrast"),
  );
  if (!requested) return false;
  const options = parsed?.opts();
  const valid =
    options?.for === "contrast" &&
    selectors.length === 1 &&
    !parsed?.args.length &&
    options.config === undefined &&
    options.target === undefined &&
    !args.includes("--") &&
    (!args.includes("--json") || options.json === true);
  const report = readiness(command, valid ? options : undefined);
  console.log(args.includes("--json") ? JSON.stringify(report, null, 2) : text(report));
  if (report.status !== "ready") process.exitCode = 1;
  return true;
}
