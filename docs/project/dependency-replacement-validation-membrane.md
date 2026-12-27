---
title: Dependency replacement validation membrane
summary: Generic non-authoritative validation-planning membrane between dep-diet, dep-surgeon, and test-capabilities.
status: draft
updated: 2026-12-20
read_when:
  - You are wiring dependency replacement/reimplementation candidates into test-capabilities validation.
  - You need to understand why dep-diet proof plans do not directly authorize target validation or mutation.
  - You read or produce the result's proofRequirements ledger, or join a result to a dep-surgeon plan or result by digest.
---

# Dependency replacement validation membrane

This membrane prevents dependency-intelligence review evidence from becoming accidental dependency-change authority.

Flow:

```text
dep-diet review evidence / proof-plan ranking
-> dep-surgeon explicit candidate plan or result
-> test-capabilities replacement validation request
-> target-owned validation plan/result
```

`test-capabilities` does not infer a replacement candidate directly from dep-diet. A request must cite a `dep-surgeon-plan` or `dep-surgeon-result` artifact and an explicit impact scope.

## Current surface

Runtime export:

```ts
createReplacementValidationPlan(input)
```

Request schema version:

```text
testcapabilities.replacement-validation-request.v1
```

Published JSON schema:

```text
schemas/testcapabilities.replacement-validation-request.v1.schema.json
```

Result schema version:

```text
testcapabilities.replacement-validation-result.v1
```

Published JSON schema:

```text
schemas/testcapabilities.replacement-validation-result.v1.schema.json
```

The current implementation is planning-only. It selects explicit repo-local validation commands but does not execute them. When a request includes `dependency-tree-persistence-check`, the result surfaces an explicit diagnostic that installed-tree persistence proof is required; the membrane still only plans the check. Every result lists the request's proof codes in a `proofRequirements` ledger, each `not_run` (see [Proof-requirement ledger](#proof-requirement-ledger)).

CLI handoff:

```bash
test-capabilities replacement-validation plan \
  --request out/dep-surgeon/testcap-validation-request.json \
  --out out/test-capabilities/replacement-validation-result.json \
  --json
```

## Required request shape

A supported request requires the published schema fields:

- `candidateChangeRef.kind`: `dep-surgeon-plan` or `dep-surgeon-result`;
- `candidateChangeRef.path`;
- `impactScope.packageNames[]` with at least one package;
- `impactScope.validationCommands[]` with at least one explicit command.

The runtime parser still fails closed for malformed or incomplete inputs by returning `unsupported` with no selected commands. The published JSON schema defines the supported interop request shape.

## Proof-requirement ledger

Decided by the dep-surgeon adjudication `docs/project/2026-11-01-ak7681-open-questions-adjudication.md` (Q5, Q9) of the proposal `docs/project/2026-10-31-ak7681-proof-handoff-contract-proposal.md` (section 4.2); implemented by AK7903.

```json
"proofRequirements": [
  { "code": "impact-scoped-tests", "status": "not_run" },
  { "code": "dependency-tree-persistence-check", "status": "not_run" }
]
```

What this receiver emits:

- **R1, verbatim and in order.** One entry per request `impactScope.requiredProofCodes` entry, in request order. A code this repo does not know is kept, never dropped or refused; a repeated code stays repeated; nothing is trimmed, sorted or deduplicated. So `proofRequirements[i].code` equals `requestSummary.requiredProofCodes[i]` on every result.
- **Every result, `[]` when empty.** The field is on `planned` and `unsupported` results alike. An `unsupported` result whose request was parsed (for example, one without validation commands) lists the request's codes. One whose request could not be parsed (`replacementValidation.requestInvalid`) has `[]`, because no codes were read, not because the candidate has none. This applies, by analogy, the adjudication's Q4 rule for dep-surgeon's `pendingProofRequirements` (always emitted, `[]` when empty); mirroring `requestSummary.requiredProofCodes` keeps one rule for every path, and codes salvaged from an unparsed request would echo unchecked input.
- **`replacementValidation.requestInvalid` diagnostics.** The contract is `level`, `code` and the field path before the first `: ` in `message` (`request` when the whole request is refused). The words after the path come from the validator (zod) and may change with it, as they did from zod 3 to zod 4 on 2026-12-21; match the code, not the wording (AK11451).
- **`not_run` only.** `execution.executed` is the constant `false`, so `not_run` is the only status in v1. There is no `satisfied`, `failed`, `inconclusive` or `not_owned` in v1, and entries carry no evidence or owner fields.
- **R3, `replacementValidation.proofCodesAbsent`.** A request whose `candidateChangeRef.kind` is `dep-surgeon-plan` or `dep-surgeon-result` and whose `requiredProofCodes` is absent or empty gets this `warning`. It is not an error, because request v1 lets the field be absent; refusing such requests needs a request v2. The warning never changes `status`: an otherwise complete request stays `planned`, and an incomplete one is `unsupported` because of its errors, with the warning next to them. A request that could not be parsed gets no warning, as there is no parsed reference to judge.

Schema: `proofRequirements` and `$defs/proofRequirement` are optional in the result v1 schema (additive, same `schemaVersion`), so results written before AK7903 still validate. The TypeScript `ReplacementValidationResult` makes the field non-optional. `scripts/quality/check-contract-sync.mjs` binds the published entry node to the zod `ReplacementValidationProofRequirementSchema`, from which the exported type `ReplacementValidationProofRequirement` is inferred: same keys, all required, closed, `code` a string of at least one character, `status` exactly the const `not_run`, and the ledger itself not required on the result.

How to read it:

- A result without `proofRequirements` predates AK7903. Read the absence as unknown, never as "no requirements".
- `planned` and `not_run` are not proof. This membrane runs nothing, so no v1 result shows that any code was satisfied.
- **Outstanding codes** (adjudication Q8): a code is outstanding unless some party reports it satisfied with per-code evidence, joined by the rule below. A v1 result from this repo reports no code satisfied, so it never shrinks the outstanding set. The code set of record is dep-surgeon's (plan `validationProofRequirements`, result `validationHandoff.pendingProofRequirements`); this ledger echoes the request. Outstanding codes block any trust or adoption claim: ts-quality evaluates that criterion inside its bounded trust/adoption proof, and human review is the decision gate, which may grant a recorded per-code waiver. test-capabilities never decides promotion.

Join rule (Q9). This receiver echoes `candidateChangeRef` unchanged into `requestSummary.candidateChangeRef`, so a result from here joins to dep-surgeon's artefacts on that digest. What the digest names depends on the reference kind (dep-surgeon `contracts/dep-surgeon-contract.md`, AK7681 and AK7902):

```text
kind "dep-surgeon-plan"   (plan-time request):
  result.requestSummary.candidateChangeRef.digest == "sha256:" + sha256(published plan bytes)
                                                  == "sha256:" + depSurgeonResult.approval.planSha256   (for a result that applied exactly that plan file)
kind "dep-surgeon-result" (post-apply request):
  result.requestSummary.candidateChangeRef.digest == "sha256:" + sha256(published dep-surgeon result bytes)
```

A post-apply result therefore joins to the dep-surgeon result file by its bytes, and reaches the plan through that file's `approval.planSha256`. The post-apply request also names the plan in `evidenceRefs` (`kind: "dep-surgeon-plan"`, digest `"sha256:" + approval.planSha256`), but the result v1 does not echo `evidenceRefs`, so the plan digest cannot be read from a post-apply result alone.

`digest` is passed through unchanged: this repo does not parse, check or normalise it and never opens `candidateChangeRef.path`. Generic digest slots carry `<algorithm>:<hex>`; fields that name their algorithm, such as `planSha256`, stay bare hex. A request without a digest cannot be joined this way.

Ownership (Q1) and vocabulary (Q7): the request has no owner field, and this receiver does not route on owners; dep-surgeon carries dep-diet's declared owners as `declaredOwners` in its own result. Codes are free strings: dep-diet owns the list of known codes, and this repo keeps no registry or `enum`. The one code it knows by name, `dependency-tree-persistence-check`, only adds an info diagnostic.

Rules for a future executing result (a result v2; not implemented):

- **R2.** No code is reported `satisfied` without per-code `evidenceRefs`, and a top-level status such as `passed` never implies that any code is satisfied.
- **R4.** `not_owned` means the receiver declines the code; the code stays outstanding for another owner.
- The v2 status vocabulary is not decided. The proposal's draft (`not_run | satisfied | failed | inconclusive | not_owned`, `evidenceRefs` required for `satisfied` and `failed`) is input to that decision, not a commitment: no `satisfied` until something executes (adjudication Q5).

## Authority boundary

The result always preserves false authority for mutation, dependency change, removal, replacement, merge, release, exploitability claims, disclosure claims, and trust certification.

A planned validation command means only:

> this target-owned validation command is relevant to the explicit candidate request.

It does not mean the dependency change is safe, approved, merged, released, exploitable/non-exploitable, disclosure-ready, or behaviorally equivalent.
