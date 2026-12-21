/**
 * The plan artifact of the submit gate: what an operator reviews, and what an apply run is
 * allowed to address (submit-gate packet §4.1, D1, D2, D14).
 *
 * Pure ring: no I/O. This module owns the artifact's *shape* and the two hashes that make it
 * load-bearing.
 *
 *   - The **approval token** is `sha256` over the RFC 8785 canonical form of what was reviewed:
 *     the origin, every field's resolved selector and intended value, and the submit control's
 *     selector. It binds an approval to content, so an edited plan no longer matches the
 *     approval that was given for it. It is not a secret and confers no authority: whoever can
 *     read the plan can present it (packet, Refinement hazard 3).
 *   - The **fingerprint** is what the page looked like when the plan was written. It is
 *     recomputed against the live page before anything is typed, and a mismatch is `plan_stale`
 *     rather than a heal.
 *
 * The artifact is written 0600 through the kernel artifact writer because it carries the values
 * a run intends to type (architecture review A10).
 */

import { z } from "zod";
import { canonicalDigest } from "./canonical-json.js";
import { frameOriginPath } from "./frame-address.js";
import { FrameworkError } from "./runtime-contract.js";
import { isWellFormedShadowPath } from "./shadow-path.js";

export const SURF_PLAN_KIND = "test-capabilities.surf.plan";
export const SURF_PLAN_SCHEMA_VERSION = 1;

/** How a field is named on the command line: `label:<text>`, `selector:<css>`, `name:<attr>`. */
export const FIELD_LOCATOR_KINDS = ["label", "selector", "name"] as const;
export type FieldLocatorKind = (typeof FIELD_LOCATOR_KINDS)[number];

export interface FieldLocator {
  kind: FieldLocatorKind;
  value: string;
}

/** One `--field <locator>=<value>` request, before the page has been read. */
export interface PlanFieldRequest {
  id: string;
  locator: FieldLocator;
  intendedValue: string;
}

export interface PlanFieldControl {
  tag: string;
  type?: string;
  name?: string;
  form?: string;
}

export interface PlanField {
  id: string;
  locator: FieldLocator;
  resolved_selector: string;
  control: PlanFieldControl;
  current_value: string;
  intended_value: string;
  /** the only way this framework sets a value: through the field's own input (D3) */
  set_via: "field_input";
}

export const SUBMIT_STATUSES = ["identified", "ambiguous", "none"] as const;
export type SubmitStatus = (typeof SUBMIT_STATUSES)[number];

export interface PlanSubmitControl {
  selector: string;
  tag: string;
  type?: string;
  text: string;
  disabled: boolean;
}

export interface PlanSubmitCandidate {
  selector: string;
  text: string;
  /** why this control is a candidate: `explicit_submit`, `implicit_submit`, `submit_selector` */
  reason: string;
}

export interface PlanSubmit {
  status: SubmitStatus;
  /** the gate is closed in the artifact; only `--submit` with a matching token opens it */
  gate: "closed";
  control?: PlanSubmitControl;
  candidates: PlanSubmitCandidate[];
}

export interface PlanForbiddenControl {
  selector: string;
  text: string;
  reason: string;
}

export interface PlanFingerprint {
  url: string;
  form_count: number;
  field_signature: string;
  control_signature: string;
}

export interface PlanTarget {
  url: string;
  origin: string;
  landed_href: string;
  title: string;
  readiness: { state: string; evidence: string[] };
  /**
   * The frame the form lives in (CDP program S3): `url` is how the plan names it, `origin` is
   * the origin every fill and the submit act on, `landed_href` is where the frame was when the
   * form was read. Absent: the form is in the top document.
   */
  frame?: PlanFrame;
}

export interface PlanFrame {
  /** Absent in legacy plans: exact URL. New plans bind HTTP(S) origin plus exact path. */
  match?: "origin_path";
  url: string;
  origin: string;
  landed_href: string;
}

export interface PlanRuntime {
  flavor: "surf";
  provider: string;
  version?: string;
}

export interface SurfPlan {
  schema_version: typeof SURF_PLAN_SCHEMA_VERSION;
  artifact_kind: typeof SURF_PLAN_KIND;
  plan_id: string;
  generated_at: string;
  runtime: PlanRuntime;
  target: PlanTarget;
  fields: PlanField[];
  submit: PlanSubmit;
  forbidden_controls: PlanForbiddenControl[];
  fingerprint: PlanFingerprint;
  approval_token: string;
  policy: {
    dry_run_default: true;
    value_via_field_input_only: true;
    never_retry_submit: true;
    approval_binds_to: "content_hash";
    authority: string[];
  };
}

/** The policy block every plan carries: what the artifact promises about how it may be used. */
export const SURF_PLAN_POLICY: SurfPlan["policy"] = {
  dry_run_default: true,
  value_via_field_input_only: true,
  never_retry_submit: true,
  approval_binds_to: "content_hash",
  authority: ["config.mutation.allowOrigins", "apply_runner"],
};

// ============================================
// THE TWO HASHES
// ============================================

/**
 * What the approval token is taken over: the origin acted on (and the frame, when the form is
 * in one), the selector and value of every field, and the control that may be clicked.
 * Everything else in the plan - the plan id, the timestamp, the candidate list, the runtime
 * version - is context an operator reads, not content an approval binds to, so re-planning the
 * same intent yields the same token.
 */
export function approvalTokenContent(plan: {
  target: Pick<PlanTarget, "origin" | "frame">;
  fields: readonly Pick<PlanField, "resolved_selector" | "intended_value">[];
  submit: Pick<PlanSubmit, "control">;
}): Record<string, unknown> {
  return {
    origin: plan.target.origin,
    // a frame plan binds to the frame it acts in; a top-document plan's content is unchanged
    ...(plan.target.frame
      ? {
          frame:
            plan.target.frame.match === "origin_path"
              ? {
                  match: "origin_path",
                  origin: new URL(plan.target.frame.url).origin,
                  path: new URL(plan.target.frame.url).pathname,
                }
              : plan.target.frame.url,
        }
      : {}),
    fields: plan.fields.map((field) => ({
      resolved_selector: field.resolved_selector,
      intended_value: field.intended_value,
    })),
    submit_selector: plan.submit.control?.selector ?? null,
  };
}

/** `sha256:<hex>` over {@link approvalTokenContent}, canonicalised per RFC 8785 (A11). */
export function approvalTokenFor(plan: Parameters<typeof approvalTokenContent>[0]): string {
  return canonicalDigest(approvalTokenContent(plan));
}

/** The page as the plan saw it: the fields' identity and the buttons around them. */
export function fingerprintFor(input: {
  url: string;
  formCount: number;
  fields: readonly Pick<PlanField, "resolved_selector" | "control">[];
  submitControl: PlanSubmitControl | undefined;
  forbiddenControls: readonly PlanForbiddenControl[];
}): PlanFingerprint {
  return {
    url: input.url,
    form_count: input.formCount,
    field_signature: canonicalDigest(
      input.fields.map((field) => ({
        selector: field.resolved_selector,
        tag: field.control.tag,
        type: field.control.type ?? null,
        name: field.control.name ?? null,
        form: field.control.form ?? null,
      })),
    ),
    control_signature: canonicalDigest({
      submit: input.submitControl
        ? {
            selector: input.submitControl.selector,
            tag: input.submitControl.tag,
            type: input.submitControl.type ?? null,
            text: input.submitControl.text,
          }
        : null,
      forbidden: input.forbiddenControls.map((control) => ({
        selector: control.selector,
        text: control.text,
      })),
    }),
  };
}

/** The fields of a fingerprint that must match before anything is typed; `url` is compared apart. */
export function fingerprintDrift(expected: PlanFingerprint, actual: PlanFingerprint): string[] {
  const drift: string[] = [];
  if (normalizeHref(expected.url) !== normalizeHref(actual.url)) {
    drift.push(`url ${expected.url} -> ${actual.url}`);
  }
  if (expected.form_count !== actual.form_count) {
    drift.push(`form_count ${expected.form_count} -> ${actual.form_count}`);
  }
  // the signatures are public content digests stored in the plan file, not secrets
  if (expected.field_signature !== actual.field_signature) {
    // ubs:ignore -- public digest
    drift.push("field_signature (a field's tag, type, name or owning form changed)");
  }
  if (expected.control_signature !== actual.control_signature) {
    // ubs:ignore -- public digest
    drift.push("control_signature (the submit control or the buttons around it changed)");
  }
  return drift;
}

/** Compare hrefs the way a page moves: the fragment is not a navigation. */
export function normalizeHref(href: string): string {
  try {
    const url = new URL(href);
    url.hash = "";
    return url.href;
  } catch {
    return href;
  }
}

// ============================================
// COMMAND-LINE LOCATORS
// ============================================

function invalidField(spec: string, problem: string, fix: string): FrameworkError {
  return new FrameworkError("config_invalid", `Invalid --field '${spec}': ${problem}. ${fix}`, {
    field: spec,
  });
}

/**
 * Split `<kind>:<locator>=<value>` at the first `=` that is not inside a bracket, so
 * `selector:input[name=q]=surf-cli` names the input and not a truncated selector. A `=` inside
 * the value is kept: only the first eligible separator splits.
 */
function splitFieldSpec(spec: string): { locator: string; value: string } {
  let depth = 0;
  for (let index = 0; index < spec.length; index += 1) {
    const character = spec[index];
    if (character === "[" || character === "(") {
      depth += 1;
      continue;
    }
    if (character === "]" || character === ")") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (character === "=" && depth === 0) {
      return { locator: spec.slice(0, index), value: spec.slice(index + 1) };
    }
  }
  throw invalidField(
    spec,
    "it carries no '=' outside brackets, so the intended value cannot be told from the locator",
    "Write --field '<label|selector|name>:<locator>=<value>'.",
  );
}

/** Parse one `--field` argument into a request, or refuse before the browser is touched. */
export function parseFieldSpec(spec: string, index: number): PlanFieldRequest {
  const { locator, value } = splitFieldSpec(spec);
  const separator = locator.indexOf(":");
  if (separator <= 0) {
    throw invalidField(
      spec,
      `the locator '${locator}' names no kind`,
      `Prefix it with one of ${FIELD_LOCATOR_KINDS.map((kind) => `${kind}:`).join(", ")}.`,
    );
  }
  const kind = locator.slice(0, separator);
  const locatorValue = locator.slice(separator + 1).trim();
  if (!(FIELD_LOCATOR_KINDS as readonly string[]).includes(kind)) {
    throw invalidField(
      spec,
      `'${kind}' is not a locator kind`,
      `Use ${FIELD_LOCATOR_KINDS.map((entry) => `${entry}:`).join(", ")}.`,
    );
  }
  if (locatorValue === "") {
    throw invalidField(spec, "the locator is empty", "Name the field to fill.");
  }
  return {
    id: `f${index + 1}`,
    locator: { kind: kind as FieldLocatorKind, value: locatorValue },
    intendedValue: value,
  };
}

/** The values a checkbox or radio accepts; anything else is refused before the browser. */
export const BOOLEAN_FIELD_VALUES = ["true", "false"] as const;

export function isBooleanControl(control: PlanFieldControl): boolean {
  return control.tag === "input" && (control.type === "checkbox" || control.type === "radio");
}

/** How a value reaches this control: the field's own input, never a form-level button (D3). */
export function setValueCommandFor(control: PlanFieldControl): "type" | "select" | "click" {
  if (control.tag === "select") {
    return "select";
  }
  return isBooleanControl(control) ? "click" : "type";
}

export function describeLocator(locator: FieldLocator): string {
  return `${locator.kind}:${locator.value}`;
}

// ============================================
// READING A PLAN BACK
// ============================================

/**
 * A selector the plan resolved: plain CSS, or a shadow path whose every segment is non-empty
 * (AK #6163). An empty segment would resolve against another root than the one reviewed.
 */
const ResolvedSelectorSchema = z
  .string()
  .min(1)
  .refine(isWellFormedShadowPath, { message: "must not hold an empty shadow path segment" });

const FieldLocatorSchema = z
  .object({ kind: z.enum(FIELD_LOCATOR_KINDS), value: z.string().min(1) })
  .strict();

const PlanFieldControlSchema = z
  .object({
    tag: z.string().min(1),
    type: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    form: ResolvedSelectorSchema.optional(),
  })
  .strict();

const PlanSubmitControlSchema = z
  .object({
    selector: ResolvedSelectorSchema,
    tag: z.string().min(1),
    type: z.string().min(1).optional(),
    text: z.string(),
    disabled: z.boolean(),
  })
  .strict();

/**
 * A plan read back off disk, validated closed.
 *
 * The artifact is an input like any other: a file that does not carry this shape is refused
 * rather than half-read, because everything downstream - the addressable set of the runner, the
 * approval token, the fingerprint - is derived from it.
 */
export const SurfPlanSchema = z
  .object({
    schema_version: z.literal(SURF_PLAN_SCHEMA_VERSION),
    artifact_kind: z.literal(SURF_PLAN_KIND),
    plan_id: z.string().min(1),
    generated_at: z.string().min(1),
    runtime: z
      .object({
        flavor: z.literal("surf"),
        provider: z.string().min(1),
        version: z.string().min(1).optional(),
      })
      .strict(),
    target: z
      .object({
        url: z.string().url(),
        origin: z.string().min(1),
        landed_href: z.string().url(),
        title: z.string(),
        readiness: z.object({ state: z.string().min(1), evidence: z.array(z.string()) }).strict(),
        frame: z
          .object({
            match: z.literal("origin_path").optional(),
            url: z.string().url(),
            origin: z.string().min(1),
            landed_href: z.string().url(),
          })
          .strict()
          // the token binds the frame's URL; the origin the allowlist judges must be that URL's,
          // or an edited origin would pass the allowlist while the acts land elsewhere
          .refine((frame) => frame.origin === new URL(frame.url).origin, {
            message: "must be the origin of target.frame.url",
            path: ["origin"],
          })
          .refine(
            (frame) => frame.match !== "origin_path" || frameOriginPath(frame.url) === frame.url,
            {
              message: "must be canonical HTTP(S) origin+path with no query or fragment",
              path: ["url"],
            },
          )
          .refine(
            (frame) =>
              frame.match !== "origin_path" || frameOriginPath(frame.landed_href) === frame.url,
            {
              message: "must land at the addressed origin+path",
              path: ["landed_href"],
            },
          )
          .optional(),
      })
      .strict(),
    fields: z
      .array(
        z
          .object({
            id: z.string().min(1),
            locator: FieldLocatorSchema,
            resolved_selector: ResolvedSelectorSchema,
            control: PlanFieldControlSchema,
            current_value: z.string(),
            intended_value: z.string(),
            set_via: z.literal("field_input"),
          })
          .strict(),
      )
      .min(1),
    submit: z
      .object({
        status: z.enum(SUBMIT_STATUSES),
        gate: z.literal("closed"),
        control: PlanSubmitControlSchema.optional(),
        candidates: z.array(
          z.object({ selector: z.string(), text: z.string(), reason: z.string() }).strict(),
        ),
      })
      .strict(),
    forbidden_controls: z.array(
      z.object({ selector: z.string(), text: z.string(), reason: z.string() }).strict(),
    ),
    fingerprint: z
      .object({
        url: z.string().min(1),
        form_count: z.number().int().nonnegative(),
        field_signature: z.string().min(1),
        control_signature: z.string().min(1),
      })
      .strict(),
    approval_token: z.string().min(1),
    policy: z
      .object({
        dry_run_default: z.literal(true),
        value_via_field_input_only: z.literal(true),
        never_retry_submit: z.literal(true),
        approval_binds_to: z.literal("content_hash"),
        authority: z.array(z.string()),
      })
      .strict(),
  })
  .strict()
  // the landing the gates and the post-condition judge by is the one the fingerprint holds, and
  // apply refuses a live page whose URL is not the fingerprint's: a forged landing goes nowhere
  .superRefine((plan, context) => {
    if ((plan.target.frame ?? plan.target).landed_href !== plan.fingerprint.url) {
      context.addIssue({
        code: "custom",
        message: "must be the URL the fingerprint was taken at (fingerprint.url)",
        path: plan.target.frame ? ["target", "frame", "landed_href"] : ["target", "landed_href"],
      });
    }
  });

/** Parse a plan artifact, or refuse with the path in the message. */
export function parsePlanArtifact(raw: unknown, planPath: string): SurfPlan {
  const parsed = SurfPlanSchema.safeParse(raw);
  if (!parsed.success) {
    throw new FrameworkError(
      "config_invalid",
      `The plan at ${planPath} is not a ${SURF_PLAN_KIND} v${SURF_PLAN_SCHEMA_VERSION} artifact: ${parsed.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
        .join("; ")}. Re-run 'surf plan' rather than editing the artifact by hand.`,
      {
        path: planPath,
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    );
  }
  return parsed.data as SurfPlan;
}
