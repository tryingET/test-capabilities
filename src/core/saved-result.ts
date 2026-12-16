/**
 * A saved result is a projection of ONE finalized test, never a search of the receipt store.
 * Nothing free-form crosses this boundary, including the classifier's dynamic error codes.
 * Pins go to a different stream: a hash read back from the suspect file would bind nothing.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { z } from "zod";
import { DETERMINATION_VALUES, determineFromBases } from "./determination.js";
import type { TestOperationResultEnvelope } from "./operations/types.js";
import { countBlockingFindings } from "./orchestrator.js";
import {
  OUTCOME_BASES,
  OUTCOME_CLASSES,
  type OutcomeBasis,
  type OutcomeClass,
} from "./result-classification.js";
import { errorCode, FrameworkError } from "./runtime-contract.js";

export const SAVED_SCHEMA_VERSION = "testcapabilities.saved-result.v1";
export const EXPLAIN_SCHEMA_VERSION = "testcapabilities.explain.v1";
export const savedByteLimit = 256 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const issue = z.enum([
  "refusal",
  "runtime_fault",
  "target_failure",
  "unknown_effect",
  "inconclusive",
]);
const basis = z.enum(OUTCOME_BASES);
const value = z.enum(DETERMINATION_VALUES);
const possible: Record<OutcomeClass, OutcomeBasis[]> = {
  success: ["evidence"],
  declared_empty: ["evidence"],
  empty: ["no_evidence"],
  unclassifiable: ["contradiction"],
  unverified_replay: ["no_evidence"],
  error: ["fault"],
  timeout: ["fault", "indeterminate"],
  spawn_failed: ["fault", "indeterminate"],
};
const step = z
  .object({
    source: z.enum(["cli", "surf", "http", "bombadil", "cdp"]),
    class: z.enum(OUTCOME_CLASSES),
    replayBytes: z.number().int().positive().safe().optional(),
    basis,
  })
  .strict()
  .refine(
    (s) =>
      possible[s.class].includes(s.basis) &&
      (s.class === "unverified_replay"
        ? s.source === "bombadil" && s.replayBytes !== undefined
        : s.replayBytes === undefined),
  );
const observed = z
  .object({
    steps: z.array(step),
    issues: z.array(issue).max(issue.options.length),
    blockingFindings: z.number().int().nonnegative().safe(),
    coverageStatus: z.enum(["verified", "partial", "unmeasured"]),
    coverage: z.number().min(0).max(100).nullable(),
    effectUnresolved: z.boolean(),
  })
  .strict();
const saved = z
  .object({
    schemaVersion: z.literal(SAVED_SCHEMA_VERSION),
    producerVersion: z.string().min(1),
    operationId: z.literal("test"),
    runId: z.string().regex(uuid),
    capturedAt: z.string().datetime(),
    effect: z.enum(["read_only", "mutating"]),
    observed,
    determination: z.object({ value, basis, candidates: z.array(value).min(1).max(4) }).strict(),
  })
  .strict();
type Saved = z.infer<typeof saved>;

// The kernel's unknown-effect warning can only withhold assurance. Do not look up a
// receipt, upgrade from settlement or reconstruct a new verdict from process status.
function consistent(doc: Saved) {
  const { steps, coverage, coverageStatus, blockingFindings, effectUnresolved, issues } =
    doc.observed;
  const replay = determineFromBases(steps, {
    coverage: coverage ?? undefined,
    blockingFindings,
    unknownMutation: effectUnresolved,
  });
  const { value, basis, candidates } = doc.determination;
  return (
    value === replay.value &&
    basis === replay.basis &&
    candidates.join() === replay.candidates.join() &&
    (coverage === null) === (coverageStatus === "unmeasured") &&
    effectUnresolved === candidates.includes("indeterminate") &&
    (!issues.includes("unknown_effect") || effectUnresolved) &&
    new Set(issues).size === issues.length &&
    (value !== "verified" || (steps.length > 0 && issues.length === 0)) &&
    (value !== "failed" || issues.length > 0) &&
    (!issues.includes("target_failure") ||
      (value === "failed" &&
        steps.some((s) => s.class === "error" && (s.source === "cli" || s.source === "bombadil"))))
  );
}

/** Only for the executable's explicit capture or retention paths. The default operation envelope is unchanged. */
export function captureResult(output: TestOperationResultEnvelope, producerVersion: string) {
  const { result, operationId, runId } = output;
  const {
    determination: { value, basis, candidates },
    outcomes,
    findings,
    coverage,
  } = result;
  const projection = saved.safeParse({
    schemaVersion: SAVED_SCHEMA_VERSION,
    producerVersion,
    operationId,
    runId,
    capturedAt: new Date().toISOString(),
    effect: output.effect?.effect,
    observed: {
      steps: outcomes.map(({ source, class: outcomeClass, basis, payload }) => ({
        source,
        class: outcomeClass,
        ...(outcomeClass === "unverified_replay" ? { replayBytes: payload.bytes } : {}),
        basis,
      })),
      issues: [...new Set(findings.flatMap((f) => (f.issue ? [f.issue] : [])))],
      blockingFindings: countBlockingFindings(findings),
      coverageStatus: coverage.status,
      coverage: coverage.status === "unmeasured" ? null : coverage.overall,
      effectUnresolved: candidates.includes("indeterminate"),
    },
    determination: { value, basis, candidates },
  });
  if (!projection.success) throw new FrameworkError("capture_failed", "Invalid result projection.");
  const doc = projection.data;
  const bytes = `${JSON.stringify(doc)}\n`;

  if (
    !consistent(doc) ||
    Buffer.byteLength(bytes) > savedByteLimit ||
    result.passed !== (value === "verified")
  ) {
    throw new FrameworkError("capture_failed", "Cannot safely capture this result.");
  }
  return { bytes, pins: { runId: doc.runId, sha256: digest(bytes) } };
}

const checkOriginal =
  "Preserve the original and the independent pins. Stop; do not retry or clear receipts. Ask the operator to resolve any uncertain effect.";
export function invalidUsage(explain: boolean) {
  const usage = explain
    ? "Use explain FILE --run-id UUID --sha256 DIGEST [--json] or explain --last --json."
    : "Use test --capture --json or test --retain-last --json without supersession.";
  return rejected("unsupported_option", usage);
}

export function rejected(code: string, message: string, kind = "refusal") {
  return new FrameworkError(code, `${message} ${checkOriginal}`, {
    kind,
    authorization: "not_granted",
    nextStep: { actor: "operator", instruction: checkOriginal },
  });
}

/** Never relay paths, YAML, arbitrary error text, receipts or unowned codes. */
export function captureError(error: unknown) {
  const code = errorCode(error);
  if (code === "last_result_pending" || code === "last_result_unsafe")
    return rejected(code, "Project slot busy, incomplete or unsafe. No new test started.");
  if (code === "last_result_write_failed")
    return rejected(code, "Execution started; last result not confirmed.", "runtime_fault");
  if (
    [
      "config_invalid",
      "config_not_found",
      "unsupported_option",
      "unsupported_agent_type",
      "unsupported_intelligence",
      "unsupported_config_section",
      "plan_mismatch",
      "invalid_route_payload",
      "mutation_replay_refused",
    ].includes(code)
  ) {
    return rejected(code, "Test request refused; no saved result.");
  }
  if (error instanceof Error && error.name === "YAMLException")
    return rejected("config_invalid", "Test configuration refused.");
  return rejected(
    "capture_failed",
    "No complete result; execution may have started.",
    "runtime_fault",
  );
}

// Check the opened descriptor too: never block on a FIFO, follow a final symlink,
// read an unbounded stream, or accept a prefix while the producer is still writing.
function readDocument(file: string) {
  try {
    if (!fs.lstatSync(file).isFile()) return;
    const fd = fs.openSync(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
    try {
      const before = fs.fstatSync(fd);
      if (!before.isFile() || !before.size || before.size > savedByteLimit) return;
      const bytes = Buffer.alloc(before.size);
      let offset = 0;
      while (offset < bytes.length) {
        const n = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
        if (!n) return;
        offset += n;
      }
      const after = fs.fstatSync(fd);
      if (before.size === after.size && before.ctimeMs === after.ctimeMs) return bytes;
      return undefined;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    throw rejected("saved_result_unreadable", "Cannot read the specified result.", "runtime_fault");
  }
}

function parseDocument(bytes: Buffer) {
  try {
    const parsed = saved.safeParse(JSON.parse(bytes.toString("utf8")));
    // Exact bytes include the completion newline. Reject duplicate keys, alternate
    // encodings and even harmless reserialization: this is not a general JSON import.
    if (
      parsed.success &&
      bytes.equals(Buffer.from(`${JSON.stringify(parsed.data)}\n`)) &&
      consistent(parsed.data)
    )
      return parsed.data;
  } catch {
    /* Invalid, including truncated or deeply nested input. */
  }
  return undefined;
}

function advice(doc: Saved) {
  const { issues, effectUnresolved, coverageStatus } = doc.observed;
  const nextSteps: { actor: "agent" | "operator"; instruction: string }[] = [];
  const agent = (instruction: string) => nextSteps.push({ actor: "agent", instruction });
  const operator = (instruction: string) => nextSteps.push({ actor: "operator", instruction });
  const uncertainty = [
    "Historical observation only. Current target state and outstanding effects were not checked.",
  ];
  if (doc.observed.steps.some((step) => step.source === "bombadil"))
    uncertainty.push("Fuzzer output or receipt settlement alone does not prove target behavior.");
  for (const step of doc.observed.steps) {
    if (step.replayBytes)
      uncertainty.push(
        `Bombadil wrote ${step.replayBytes} replay trace bytes. Replay was unverified; these bytes prove neither success nor violation.`,
      );
  }
  if (effectUnresolved) {
    uncertainty.push("An attempted effect remains unknown, even if a different step failed.");
    operator(
      "Stop. Preserve the lock and inspect the affected state independently. Do not retry or supersede.",
    );
  }
  if (issues.includes("refusal"))
    operator(
      "Check scope, prerequisites and any outstanding lock. A refused step is not a target fault.",
    );
  if (issues.includes("runtime_fault"))
    agent(
      "Check runtime availability and limits in existing diagnostics. A tool fault does not establish a target failure.",
    );
  if (issues.includes("target_failure"))
    agent(
      "Compare the observed failing check with its expected behavior. Do not generalize to other checks.",
    );
  if (issues.includes("inconclusive") || doc.determination.candidates.includes("unverified")) {
    uncertainty.push("Missing or conflicting evidence cannot establish success.");
    agent(
      "Identify the missing observation or contradictory reply. Do not treat exit zero as evidence.",
    );
  }
  if (coverageStatus !== "verified") uncertainty.push("Coverage was partial or unmeasured.");
  if (doc.determination.value === "verified")
    agent("Cite only the recorded checks and their run ID, not current behavior.");
  operator(
    "Keep receipts intact. Resolve uncertainty and authorize any further target access separately; no automatic retry.",
  );
  return { uncertainty, nextSteps };
}

export function explainResult(
  file: string,
  pins: { runId?: string; sha256?: string },
  version: string,
) {
  if (
    !pins.runId ||
    !uuid.test(pins.runId) ||
    !pins.sha256 ||
    !/^[a-f0-9]{64}$/.test(pins.sha256)
  ) {
    throw rejected("saved_result_identity", "Supply original --run-id and --sha256.");
  }
  return explainBytes(readDocument(file), { runId: pins.runId, sha256: pins.sha256 }, version);
}

export function explainBytes(
  bytes: Buffer | undefined,
  pins: { runId: string; sha256: string },
  version: string,
) {
  if (!bytes || bytes.length > savedByteLimit || digest(bytes) !== pins.sha256)
    throw rejected("saved_result_invalid", "Incomplete, changed or wrong result.");
  const doc = parseDocument(bytes);
  if (!doc) throw rejected("saved_result_invalid", "Invalid result format, schema or evidence.");
  if (doc.runId !== pins.runId || doc.producerVersion !== version)
    throw rejected("saved_result_identity", "Run or producer version mismatch.");
  const timestamp = Date.parse(doc.capturedAt);
  const elapsed = Date.now() - timestamp;
  if (
    !Number.isFinite(elapsed) ||
    elapsed < 0 ||
    new Date(timestamp).toISOString() !== doc.capturedAt
  )
    throw rejected("saved_result_invalid", "Invalid capture time.");
  return {
    schemaVersion: EXPLAIN_SCHEMA_VERSION,
    saved: doc,
    sha256: pins.sha256,
    ageSeconds: Math.floor(elapsed / 1000),
    scope: "historical_only",
    authorization: "not_granted",
    ...advice(doc),
  };
}

export function explanationText(report: ReturnType<typeof explainResult>) {
  const { runId, effect, capturedAt, determination: d, observed: o } = report.saved;
  return [
    `Historical test ${runId} (${capturedAt}, ${effect}): ${d.value} / ${d.basis}`,
    `Observed: ${o.steps.map((s) => `${s.source}:${s.class}/${s.basis}`).join(", ") || "no classified step"}`,
    `Issues: ${o.issues.join(", ") || "none recorded"}; blocking findings: ${o.blockingFindings}; coverage: ${o.coverageStatus}${o.coverage === null ? "" : ` (${o.coverage}%)`}`,
    ...report.uncertainty,
    ...report.nextSteps.map((s) => `${s.actor}: ${s.instruction}`),
  ].join("\n");
}
