import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalDigest, canonicalJson } from "./canonical-json.js";
import { FrameworkError } from "./runtime-contract.js";

export const WITNESS_SCHEMA_VERSION = "testcapabilities.witness.v1";
export const WITNESS_REPORT_VERSION = "testcapabilities.witness-report.v1";
export const byteLimit = 16384;
export const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const binding = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const timestamp = z.string().length(24).datetime({ precision: 3 });
const stop =
  "Stop; preserve originals and independent pins. Operator must resolve uncertainty; never retry.";
export const limits =
  "Historical claims only. No authenticity, current state, causality, behavioral proof or permission. Light DOM box visibility, not pixels or occlusion. Window exceptions only within the sample; silence is not success. No other effects checked.";
export const nextStep = { actor: "operator", instruction: stop } as const;

export function refusal(code: string, reason: string, producer = false) {
  const effect = producer ? "observation_only" : "read_only";
  return new FrameworkError(
    code,
    `${reason} ${effect}. No evidence accepted or permission granted. ${stop}`,
    {
      schemaVersion: WITNESS_REPORT_VERSION,
      kind: "refusal",
      authorization: "not_granted",
      effect,
      evidence: null,
      limits,
      nextStep,
    },
  );
}

// Claims supplied by the fixture owner, never inferred from a path, receipt or process exit.
export const provenance = z
  .object({
    revision: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
    artifactSha256: hash,
    preconditionsSha256: hash,
    resetId: uuid,
    browserVersion: z.string().regex(/^\d{1,4}(?:\.\d{1,6}){3}$/),
    origin: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("fresh") }).strict(),
      z
        .object({ kind: z.literal("reproduction"), originalRunId: uuid, originalSha256: hash })
        .strict(),
    ]),
  })
  .strict();
const scope = z
  .object({
    runId: uuid,
    startedAt: timestamp,
    declared: provenance,
    stimulus: z.literal("one trusted primary mouse click, detail 1, no modifiers"),
    identity: z.literal("button[aria-label] exact UTF-8 SHA-256"),
    button: hash,
    effects: z.literal("data-witness exact UTF-8 SHA-256; requested first, then companions"),
    anchors: z.array(hash).min(1).max(5),
    sensors: z.literal("chromium-light-dom-box.v1+click-capture.v1+window-exceptions.v1"),
  })
  .strict();
const state = z.enum(["visible", "hidden", "absent", "ambiguous", "unavailable"]);
const dimension = z.number().int().positive().max(32768);
const frame = z
  .object({
    button: state,
    enabled: z.boolean().nullable(),
    effects: z.array(state).min(1).max(5),
    width: dimension,
    height: dimension,
  })
  .strict();
const count = z.number().int().min(0).max(65535);
export const sampleSchema = z
  .object({
    scopeDigest: binding,
    before: frame,
    after: frame,
    action: z.enum(["not_observed", "delivered", "mismatch", "multiple"]),
    errors: z
      .object({
        beforeClick: count,
        afterClick: count,
        rejectionsBefore: count,
        rejectionsAfter: count,
      })
      .strict()
      .nullable(),
    elapsedMs: z.number().int().min(0).max(30000),
    clickMs: z.number().int().min(0).max(30000).nullable(),
  })
  .strict();
export type Sample = z.infer<typeof sampleSchema>;
const envelope = z
  .object({
    schemaVersion: z.literal(WITNESS_SCHEMA_VERSION),
    scope,
    sample: sampleSchema,
    finishedAt: timestamp,
    limits: z.literal(limits),
    contentDigest: binding,
  })
  .strict();
export type BrowserWitness = z.infer<typeof envelope>;

// Always derive reasons and locators, never accept producer-controlled pointers or verdicts.
export function gaps({ before, after, action, errors }: Sample) {
  const missing: string[] = [];
  if (!errors) missing.push("exceptions_unavailable");
  if (action !== "delivered") missing.push(`click_${action}`);
  if (before.button !== "visible" || !before.enabled)
    missing.push(`button_${before.button === "visible" ? "disabled" : before.button}`);
  if (before.width !== after.width || before.height !== after.height)
    missing.push("viewport_changed");
  for (const [phase, frame] of Object.entries({ before, after })) {
    if (phase === "after" && !["visible", "hidden"].includes(frame.button))
      missing.push(`after_button_${frame.button}`);
    frame.effects.forEach((value, i) => {
      if (value !== "visible" && value !== "hidden") missing.push(`${phase}_effect_${i}_${value}`);
    });
  }
  return missing;
}

export function consistent(doc: BrowserWitness) {
  const { scope, sample, finishedAt, contentDigest, ...rest } = doc;
  const { action, clickMs, before, after, errors } = sample;
  const { origin, resetId } = scope.declared;
  const duration = Date.parse(finishedAt) - Date.parse(scope.startedAt);
  return (
    duration >= 0 &&
    duration >= sample.elapsedMs - 1 &&
    duration <= 30000 &&
    scope.runId !== resetId &&
    (origin.kind === "fresh" || origin.originalRunId !== scope.runId) &&
    new Set(scope.anchors).size === scope.anchors.length &&
    [before, after].every(
      (frame) =>
        frame.effects.length === scope.anchors.length &&
        ["absent", "ambiguous"].includes(frame.button) === (frame.enabled === null),
    ) &&
    (clickMs === null
      ? action === "not_observed" && (!errors || (!errors.afterClick && !errors.rejectionsAfter))
      : action !== "not_observed" && clickMs <= sample.elapsedMs) &&
    (action !== "delivered" ||
      (errors !== null &&
        before.button === "visible" &&
        before.enabled &&
        before.effects.every((value) => value === "visible" || value === "hidden"))) &&
    sample.scopeDigest === canonicalDigest(scope) &&
    contentDigest === canonicalDigest({ ...rest, scope, sample, finishedAt })
  );
}

export function decodeWitness(bytes: Buffer): BrowserWitness {
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw refusal("witness_invalid", "Malformed witness.");
  }
  if ((value as { schemaVersion?: unknown } | null)?.schemaVersion !== WITNESS_SCHEMA_VERSION)
    throw refusal("witness_schema", "Expected testcapabilities.witness.v1 only.");
  const parsed = envelope.safeParse(value);
  if (!parsed.success || !bytes.equals(Buffer.from(canonicalJson(parsed.data))))
    throw refusal("witness_invalid", "Invalid fields or noncanonical bytes.");
  if (!consistent(parsed.data))
    throw refusal("witness_integrity", "Inconsistent or detached evidence.");
  return parsed.data;
}
