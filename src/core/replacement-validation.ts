import { z } from "zod";

export const REPLACEMENT_VALIDATION_REQUEST_SCHEMA_VERSION =
  "testcapabilities.replacement-validation-request.v1";
export const REPLACEMENT_VALIDATION_RESULT_SCHEMA_VERSION =
  "testcapabilities.replacement-validation-result.v1";

export const REPLACEMENT_VALIDATION_NON_AUTHORIZATIONS = Object.freeze({
  mutationAuthority: false,
  dependencyChangeAuthority: false,
  removalAuthority: false,
  replacementAuthority: false,
  mergeAuthority: false,
  releaseAuthority: false,
  exploitabilityAuthority: false,
  disclosureAuthority: false,
  trustCertificationAuthority: false,
});

const ArtifactRefSchema = z
  .object({
    kind: z.string().min(1),
    path: z.string().min(1),
    digest: z.string().min(1).optional(),
    note: z.string().min(1).optional(),
  })
  .strict();

const ImpactScopeSchema = z
  .object({
    packageNames: z.array(z.string().min(1)).default([]),
    changedPaths: z.array(z.string().min(1)).default([]),
    requiredProofCodes: z.array(z.string().min(1)).default([]),
    validationCommands: z.array(z.string().min(1)).default([]),
  })
  .strict();

export const ReplacementValidationRequestSchema = z
  .object({
    schemaVersion: z.literal(REPLACEMENT_VALIDATION_REQUEST_SCHEMA_VERSION),
    target: z
      .object({
        repositoryPath: z.string().min(1).optional(),
        repositoryRef: z.string().min(1).optional(),
      })
      .strict()
      .default({}),
    candidateChangeRef: ArtifactRefSchema.optional(),
    evidenceRefs: z.array(ArtifactRefSchema).default([]),
    impactScope: ImpactScopeSchema.optional(),
    dryRun: z.boolean().default(true),
  })
  .strict();

export type ReplacementValidationRequest = z.infer<typeof ReplacementValidationRequestSchema>;

/**
 * One pending proof requirement in a result (AK7903). v1 never runs a proof, so
 * `not_run` is the only status; satisfaction needs an executing result v2.
 */
export const ReplacementValidationProofRequirementSchema = z
  .object({
    code: z.string().min(1),
    status: z.literal("not_run"),
  })
  .strict();

export type ReplacementValidationProofRequirement = z.infer<
  typeof ReplacementValidationProofRequirementSchema
>;

export type ReplacementValidationStatus = "planned" | "unsupported";

export interface ReplacementValidationDiagnostic {
  level: "info" | "warning" | "error";
  code: string;
  message: string;
}

export interface ReplacementValidationSelectedCommand {
  command: string;
  mode: "planned-not-executed";
  authority: string;
}

export interface ReplacementValidationResult {
  schemaVersion: typeof REPLACEMENT_VALIDATION_RESULT_SCHEMA_VERSION;
  status: ReplacementValidationStatus;
  requestSummary: {
    target: ReplacementValidationRequest["target"];
    candidateChangeRef?: ReplacementValidationRequest["candidateChangeRef"];
    packageNames: string[];
    changedPaths: string[];
    requiredProofCodes: string[];
    dryRun: boolean;
  };
  selectedCommands: ReplacementValidationSelectedCommand[];
  /** Always present: one entry per `requestSummary.requiredProofCodes` entry, same order. */
  proofRequirements: ReplacementValidationProofRequirement[];
  execution: {
    executed: false;
    reason: string;
  };
  diagnostics: ReplacementValidationDiagnostic[];
  nonAuthorizations: typeof REPLACEMENT_VALIDATION_NON_AUTHORIZATIONS;
  authority: string;
}

const DEP_SURGEON_REF_KINDS = new Set(["dep-surgeon-plan", "dep-surgeon-result"]);
const RESULT_AUTHORITY =
  "Replacement validation planning is target validation guidance only; it does not authorize mutation, dependency change, removal, replacement, merge, release, exploitability claims, disclosure claims, or trust certification.";

/** Each request code verbatim and in request order, unknown and repeated codes kept (R1). */
function proofRequirementLedger(codes: string[]): ReplacementValidationProofRequirement[] {
  return codes.map((code) => ({ code, status: "not_run" }));
}

/**
 * A dep-surgeon request without proof codes is accepted by request v1 but cannot be
 * told apart from codes lost in transport, so it is flagged, never refused (R3).
 */
function proofCodesAbsentDiagnostics(
  request: ReplacementValidationRequest,
): ReplacementValidationDiagnostic[] {
  const kind = request.candidateChangeRef?.kind;
  if (
    kind === undefined ||
    !DEP_SURGEON_REF_KINDS.has(kind) ||
    (request.impactScope?.requiredProofCodes.length ?? 0) > 0
  ) {
    return [];
  }
  return [
    {
      level: "warning",
      code: "replacementValidation.proofCodesAbsent",
      message:
        "The dep-surgeon request has no impactScope.requiredProofCodes, so proofRequirements is empty; that does not mean the candidate has no proof requirements, and the dep-surgeon plan's codes stay outstanding.",
    },
  ];
}

function unsupportedResult(
  diagnostics: ReplacementValidationDiagnostic[],
  parsedRequest?: ReplacementValidationRequest,
): ReplacementValidationResult {
  const requiredProofCodes = parsedRequest?.impactScope?.requiredProofCodes ?? [];
  return {
    schemaVersion: REPLACEMENT_VALIDATION_RESULT_SCHEMA_VERSION,
    status: "unsupported",
    requestSummary: {
      target: parsedRequest?.target ?? {},
      ...(parsedRequest?.candidateChangeRef
        ? { candidateChangeRef: parsedRequest.candidateChangeRef }
        : {}),
      packageNames: parsedRequest?.impactScope?.packageNames ?? [],
      changedPaths: parsedRequest?.impactScope?.changedPaths ?? [],
      requiredProofCodes,
      dryRun: parsedRequest?.dryRun ?? true,
    },
    selectedCommands: [],
    proofRequirements: proofRequirementLedger(requiredProofCodes),
    execution: {
      executed: false,
      reason:
        "No validation commands were executed because the request did not pass the validation membrane.",
    },
    diagnostics,
    nonAuthorizations: REPLACEMENT_VALIDATION_NON_AUTHORIZATIONS,
    authority: RESULT_AUTHORITY,
  };
}

function diagnosticFromIssue(issue: z.ZodIssue): ReplacementValidationDiagnostic {
  return {
    level: "error",
    code: "replacementValidation.requestInvalid",
    message: `${issue.path.join(".") || "request"}: ${issue.message}`,
  };
}

function createPlannedDiagnostics(
  request: ReplacementValidationRequest,
): ReplacementValidationDiagnostic[] {
  const diagnostics: ReplacementValidationDiagnostic[] = [
    {
      level: "info",
      code: "replacementValidation.plannedOnly",
      message:
        "Validation commands were selected for a candidate change, but no command was executed by this planning membrane.",
    },
  ];

  if (request.impactScope?.requiredProofCodes.includes("dependency-tree-persistence-check")) {
    diagnostics.push({
      level: "info",
      code: "replacementValidation.dependencyTreePersistenceRequired",
      message:
        "The request requires proof that the dependency tree still contains or no longer contains the package after direct dependency changes; this membrane only plans the check.",
    });
  }

  return diagnostics;
}

export function createReplacementValidationPlan(input: unknown): ReplacementValidationResult {
  const parsed = ReplacementValidationRequestSchema.safeParse(input);
  if (!parsed.success) {
    return unsupportedResult(parsed.error.issues.map(diagnosticFromIssue));
  }

  const request = parsed.data;
  const diagnostics: ReplacementValidationDiagnostic[] = [];

  if (!request.candidateChangeRef) {
    diagnostics.push({
      level: "error",
      code: "replacementValidation.candidateChangeRefRequired",
      message: "Replacement validation requires an explicit dep-surgeon plan/result reference.",
    });
  } else if (!DEP_SURGEON_REF_KINDS.has(request.candidateChangeRef.kind)) {
    diagnostics.push({
      level: "error",
      code: "replacementValidation.depSurgeonRefRequired",
      message:
        "Replacement validation accepts only dep-surgeon-plan or dep-surgeon-result candidate references.",
    });
  }

  if (!request.impactScope) {
    diagnostics.push({
      level: "error",
      code: "replacementValidation.impactScopeRequired",
      message:
        "Replacement validation requires explicit impact scope and repo-local validation commands.",
    });
  } else {
    if (request.impactScope.packageNames.length === 0) {
      diagnostics.push({
        level: "error",
        code: "replacementValidation.packageNamesRequired",
        message: "Impact scope must name at least one package under validation.",
      });
    }

    if (request.impactScope.validationCommands.length === 0) {
      diagnostics.push({
        level: "error",
        code: "replacementValidation.commandsRequired",
        message:
          "Impact scope must provide explicit repo-local validation commands; commands are planned, not executed.",
      });
    }
  }

  // only errors make a request unsupported; the warning is added on both paths
  if (diagnostics.length > 0) {
    return unsupportedResult([...diagnostics, ...proofCodesAbsentDiagnostics(request)], request);
  }

  const requiredProofCodes = request.impactScope?.requiredProofCodes ?? [];
  return {
    schemaVersion: REPLACEMENT_VALIDATION_RESULT_SCHEMA_VERSION,
    status: "planned",
    requestSummary: {
      target: request.target,
      candidateChangeRef: request.candidateChangeRef,
      packageNames: request.impactScope?.packageNames ?? [],
      changedPaths: request.impactScope?.changedPaths ?? [],
      requiredProofCodes,
      dryRun: request.dryRun,
    },
    selectedCommands: (request.impactScope?.validationCommands ?? []).map((command) => ({
      command,
      mode: "planned-not-executed",
      authority:
        "Command selection is a validation plan only; execution requires an explicit caller.",
    })),
    proofRequirements: proofRequirementLedger(requiredProofCodes),
    execution: {
      executed: false,
      reason:
        "Replacement validation membrane only plans target-owned validation commands and never mutates dependencies.",
    },
    diagnostics: [...createPlannedDiagnostics(request), ...proofCodesAbsentDiagnostics(request)],
    nonAuthorizations: REPLACEMENT_VALIDATION_NON_AUTHORIZATIONS,
    authority: RESULT_AUTHORITY,
  };
}
