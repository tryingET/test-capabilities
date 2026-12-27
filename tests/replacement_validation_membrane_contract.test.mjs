import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { z } from "zod";

import * as contractSync from "../scripts/quality/check-contract-sync.mjs";
import { assertSupportedSchema, schemaErrors } from "./helpers/json-schema-subset.mjs";
import { importRuntimeModule, runtimeEnv } from "./helpers/runtime-dist.mjs";

const binPath = new URL("../bin/test-capabilities", import.meta.url).pathname;
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

const {
  createReplacementValidationPlan,
  REPLACEMENT_VALIDATION_REQUEST_SCHEMA_VERSION,
  REPLACEMENT_VALIDATION_RESULT_SCHEMA_VERSION,
} = await importRuntimeModule("index.js");
const replacementModule = await importRuntimeModule("core/replacement-validation.js");

const schemaPaths = [
  "schemas/testcapabilities.replacement-validation-request.v1.schema.json",
  "schemas/testcapabilities.replacement-validation-result.v1.schema.json",
];

function validRequest(overrides = {}) {
  return {
    schemaVersion: REPLACEMENT_VALIDATION_REQUEST_SCHEMA_VERSION,
    target: { repositoryPath: "." },
    candidateChangeRef: {
      kind: "dep-surgeon-plan",
      path: "out/dep-surgeon/chalk-plan.json",
    },
    evidenceRefs: [
      {
        kind: "dep-diet-review-program",
        path: "out/depdiet/dependency-review-program.v1.json",
      },
    ],
    impactScope: {
      packageNames: ["chalk"],
      changedPaths: ["bin/test-capabilities"],
      requiredProofCodes: ["terminal-rendering-equivalence", "impact-scoped-tests"],
      validationCommands: ["node --test tests/dependency_intelligence_chalk_proof.test.mjs"],
    },
    dryRun: true,
    ...overrides,
  };
}

for (const schemaPath of schemaPaths) {
  test(`${schemaPath} is a parseable interop schema with authority boundaries`, () => {
    const schema = JSON.parse(readFileSync(schemaPath, "utf8"));
    assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
    assert.equal(schema.type, "object");
    assert.equal(schema.additionalProperties, false);
    if (schemaPath.includes("request")) {
      assert.deepEqual(schema.required, ["schemaVersion", "candidateChangeRef", "impactScope"]);
      assert.equal(schema.properties.candidateChangeRef.$ref, "#/$defs/depSurgeonCandidateRef");
      assert.deepEqual(schema.$defs.depSurgeonCandidateRef.properties.kind.enum, [
        "dep-surgeon-plan",
        "dep-surgeon-result",
      ]);
      assert.deepEqual(schema.properties.impactScope.required, [
        "packageNames",
        "validationCommands",
      ]);
      assert.equal(schema.properties.impactScope.properties.packageNames.minItems, 1);
      assert.equal(schema.properties.impactScope.properties.validationCommands.minItems, 1);
    }
    if (schemaPath.includes("result")) {
      const nonAuthorizations = schema.properties.nonAuthorizations.properties;
      assert.equal(nonAuthorizations.mutationAuthority.const, false);
      assert.equal(nonAuthorizations.dependencyChangeAuthority.const, false);
      assert.equal(nonAuthorizations.replacementAuthority.const, false);
      assert.equal(nonAuthorizations.mergeAuthority.const, false);
      assert.equal(nonAuthorizations.releaseAuthority.const, false);
      assert.equal(nonAuthorizations.exploitabilityAuthority.const, false);
      assert.equal(nonAuthorizations.disclosureAuthority.const, false);
      assert.equal(nonAuthorizations.trustCertificationAuthority.const, false);
      assert.equal(schema.properties.execution.properties.executed.const, false);
    }
  });
}

test("replacement validation membrane plans explicit target-owned commands without executing them", () => {
  const result = createReplacementValidationPlan(validRequest());

  assert.equal(result.schemaVersion, REPLACEMENT_VALIDATION_RESULT_SCHEMA_VERSION);
  assert.equal(result.status, "planned");
  assert.equal(result.execution.executed, false);
  assert.deepEqual(result.requestSummary.packageNames, ["chalk"]);
  assert.deepEqual(
    result.selectedCommands.map((entry) => entry.command),
    ["node --test tests/dependency_intelligence_chalk_proof.test.mjs"],
  );
  assert.equal(
    result.selectedCommands.every((entry) => entry.mode === "planned-not-executed"),
    true,
  );
  assert.equal(result.nonAuthorizations.mutationAuthority, false);
  assert.equal(result.nonAuthorizations.dependencyChangeAuthority, false);
  assert.equal(result.nonAuthorizations.replacementAuthority, false);
  assert.equal(result.nonAuthorizations.mergeAuthority, false);
  assert.equal(result.nonAuthorizations.releaseAuthority, false);
  assert.equal(result.nonAuthorizations.exploitabilityAuthority, false);
  assert.equal(result.nonAuthorizations.disclosureAuthority, false);
  assert.equal(result.nonAuthorizations.trustCertificationAuthority, false);
  assert.match(result.authority, /does not authorize mutation/);
});

test("replacement validation membrane surfaces dependency-tree persistence proof requirements", () => {
  const result = createReplacementValidationPlan(
    validRequest({
      impactScope: {
        packageNames: ["chalk"],
        changedPaths: ["bin/test-capabilities", "package.json"],
        requiredProofCodes: ["dependency-tree-persistence-check", "terminal-rendering-equivalence"],
        validationCommands: [
          "npm ls chalk --depth=2",
          "node --test tests/dependency_intelligence_chalk_proof.test.mjs",
        ],
      },
    }),
  );

  assert.equal(result.status, "planned");
  assert.equal(result.execution.executed, false);
  assert.equal(
    result.diagnostics.some(
      (entry) => entry.code === "replacementValidation.dependencyTreePersistenceRequired",
    ),
    true,
  );
  assert.deepEqual(result.requestSummary.requiredProofCodes, [
    "dependency-tree-persistence-check",
    "terminal-rendering-equivalence",
  ]);
  assert.deepEqual(
    result.selectedCommands.map((entry) => entry.command),
    ["npm ls chalk --depth=2", "node --test tests/dependency_intelligence_chalk_proof.test.mjs"],
  );
});

test("replacement validation membrane fails closed without a dep-surgeon candidate ref", () => {
  const request = validRequest({ candidateChangeRef: undefined });
  const result = createReplacementValidationPlan(request);

  assert.equal(result.status, "unsupported");
  assert.deepEqual(result.selectedCommands, []);
  assert.equal(result.execution.executed, false);
  assert.equal(
    result.diagnostics.some(
      (entry) => entry.code === "replacementValidation.candidateChangeRefRequired",
    ),
    true,
  );
});

test("replacement validation membrane rejects non dep-surgeon candidate refs", () => {
  const result = createReplacementValidationPlan(
    validRequest({
      candidateChangeRef: {
        kind: "dep-diet-review-program",
        path: "out/depdiet/dependency-review-program.v1.json",
      },
    }),
  );

  assert.equal(result.status, "unsupported");
  assert.equal(
    result.diagnostics.some(
      (entry) => entry.code === "replacementValidation.depSurgeonRefRequired",
    ),
    true,
  );
});

test("replacement-validation CLI plans from a dep-surgeon request without executing commands", () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-replacement-validation-"));
  const requestPath = path.join(tempDir, "request.json");
  const resultPath = path.join(tempDir, "result.json");

  try {
    writeFileSync(requestPath, `${JSON.stringify(validRequest(), null, 2)}\n`, "utf8");
    const result = spawnSync(
      process.execPath,
      [
        binPath,
        "replacement-validation",
        "plan",
        "--request",
        requestPath,
        "--out",
        resultPath,
        "--json",
      ],
      {
        encoding: "utf8",
        env: runtimeEnv({ PATH: path.dirname(process.execPath) }),
      },
    );

    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.equal(result.stderr.trim(), "");
    const envelope = JSON.parse(result.stdout);
    const written = JSON.parse(readFileSync(resultPath, "utf8"));
    assert.equal(envelope.operationId, "replacement-validation");
    assert.equal(envelope.result.status, "planned");
    assert.equal(envelope.result.execution.executed, false);
    assert.deepEqual(written, envelope.result);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("replacement-validation CLI writes unsupported results and exits non-zero for incomplete requests", () => {
  const tempDir = mkdtempSync(
    path.join(os.tmpdir(), "test-capabilities-replacement-validation-unsupported-"),
  );
  const requestPath = path.join(tempDir, "request.json");
  const resultPath = path.join(tempDir, "result.json");

  try {
    writeFileSync(
      requestPath,
      `${JSON.stringify(
        {
          schemaVersion: REPLACEMENT_VALIDATION_REQUEST_SCHEMA_VERSION,
          impactScope: {
            packageNames: ["chalk"],
            validationCommands: ["node --test tests/dependency_intelligence_chalk_proof.test.mjs"],
          },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    const result = spawnSync(
      process.execPath,
      [
        binPath,
        "replacement-validation",
        "plan",
        "--request",
        requestPath,
        "--out",
        resultPath,
        "--json",
      ],
      {
        encoding: "utf8",
        env: runtimeEnv({ PATH: path.dirname(process.execPath) }),
      },
    );

    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
    assert.equal(result.stderr.trim(), "");
    const envelope = JSON.parse(result.stdout);
    const written = JSON.parse(readFileSync(resultPath, "utf8"));
    assert.equal(envelope.operationId, "replacement-validation");
    assert.equal(envelope.result.status, "unsupported");
    assert.deepEqual(written, envelope.result);
    assert.equal(envelope.result.execution.executed, false);
    assert.equal(
      envelope.result.diagnostics.some(
        (entry) => entry.code === "replacementValidation.candidateChangeRefRequired",
      ),
      true,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

function planInPlainText(request) {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-replacement-text-"));
  const requestPath = path.join(tempDir, "request.json");
  const resultPath = path.join(tempDir, "result.json");
  try {
    writeFileSync(requestPath, `${JSON.stringify(request, null, 2)}\n`, "utf8");
    const run = spawnSync(
      process.execPath,
      [binPath, "replacement-validation", "plan", "--request", requestPath, "--out", resultPath],
      { encoding: "utf8", env: runtimeEnv({ PATH: path.dirname(process.execPath) }) },
    );
    // read defensively: a run that wrote no result must fail on its status, with its output shown
    const written = existsSync(resultPath)
      ? JSON.parse(readFileSync(resultPath, "utf8"))
      : undefined;
    return { run, written };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function diagnosticLines(diagnostics) {
  return diagnostics.map((entry) => `${entry.level} ${entry.code}: ${entry.message}`);
}

test("AK11250: Given a dep-surgeon request without proof codes, When the CLI plans in plain text, Then every diagnostic is printed, the proofCodesAbsent warning included", () => {
  const request = validRequest();
  delete request.impactScope.requiredProofCodes;
  const { run, written } = planInPlainText(request);

  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.equal(written.status, "planned");
  const lines = run.stdout.split("\n");
  const expected = diagnosticLines(written.diagnostics);
  assert.ok(
    expected.some((line) => line.startsWith("warning replacementValidation.proofCodesAbsent: ")),
  );
  for (const line of expected) assert.ok(lines.includes(line), `missing line: ${line}`);
  assert.ok(lines.includes("plan node --test tests/dependency_intelligence_chalk_proof.test.mjs"));
  assert.match(run.stderr, /✔ Replacement validation planned\./);
  for (const line of expected) assert.ok(!run.stderr.includes(line), `on stderr: ${line}`);
});

test("AK11250: Given an unsupported request, When the CLI plans in plain text, Then each error reason is printed, the run is not reported as a success and the exit code is 1", () => {
  const request = validRequest();
  delete request.candidateChangeRef;
  delete request.impactScope.validationCommands;
  const { run, written } = planInPlainText(request);

  assert.equal(run.status, 1, `${run.stdout}\n${run.stderr}`);
  assert.equal(written.status, "unsupported");
  const lines = run.stdout.split("\n");
  const expected = diagnosticLines(written.diagnostics);
  assert.ok(expected.filter((line) => line.startsWith("error ")).length >= 2);
  for (const line of expected) assert.ok(lines.includes(line), `missing line: ${line}`);
  assert.match(run.stderr, /✖ Replacement validation unsupported\./);
  assert.doesNotMatch(run.stderr, /✔/);
  for (const line of expected) assert.ok(!run.stderr.includes(line), `on stderr: ${line}`);
});

test("AK11250: Given request text with an escape sequence and a line break, When the CLI prints in plain text, Then control characters are shown escaped and no forged line appears", () => {
  const request = validRequest();
  request["bad\u001b[31mkey\nerror fake.code: forged"] = true;
  request.impactScope.validationCommands = [
    "node --test a.test.mjs\nerror fake.code: forged command",
  ];
  const unsupported = planInPlainText(request);
  assert.equal(unsupported.run.status, 1, `${unsupported.run.stdout}\n${unsupported.run.stderr}`);
  delete request["bad\u001b[31mkey\nerror fake.code: forged"];
  const planned = planInPlainText(request);
  assert.equal(planned.run.status, 0, `${planned.run.stdout}\n${planned.run.stderr}`);

  for (const { run } of [unsupported, planned]) {
    assert.equal(run.stdout.includes("\u001b"), false, JSON.stringify(run.stdout));
    assert.equal(
      run.stdout.split("\n").some((line) => line.startsWith("error fake.code")),
      false,
      run.stdout,
    );
  }
  assert.match(unsupported.run.stdout, /bad\\u001b\[31mkey\\u000aerror fake\.code: forged/);
  assert.match(
    planned.run.stdout,
    /^plan node --test a\.test\.mjs\\u000aerror fake\.code: forged command$/m,
  );
  // the JSON result keeps the request text as it was
  assert.equal(
    planned.written.selectedCommands[0].command,
    request.impactScope.validationCommands[0],
  );
});

test("replacement validation membrane fails closed without explicit impact scope commands", () => {
  const result = createReplacementValidationPlan(
    validRequest({
      impactScope: {
        packageNames: ["chalk"],
        validationCommands: [],
      },
    }),
  );

  assert.equal(result.status, "unsupported");
  assert.deepEqual(result.selectedCommands, []);
  assert.equal(
    result.diagnostics.some((entry) => entry.code === "replacementValidation.commandsRequired"),
    true,
  );
});

// ---------------------------------------------------------------------------
// Proof-requirement ledger (AK7903; dep-surgeon AK7681 stage 2: proposal 4.2 and
// tests T7-T10, decided by the 2026-11-01 adjudication Q5 and Q9)
// ---------------------------------------------------------------------------

const resultSchemaPath = "schemas/testcapabilities.replacement-validation-result.v1.schema.json";
const resultSchema = JSON.parse(readFileSync(resultSchemaPath, "utf8"));

function ledgerOf(codes) {
  return codes.map((code) => ({ code, status: "not_run" }));
}

function withImpactScope(impactScope, overrides = {}) {
  return validRequest({ impactScope, ...overrides });
}

const commandsOnly = {
  packageNames: ["chalk"],
  validationCommands: ["node --test tests/dependency_intelligence_chalk_proof.test.mjs"],
};

function proofCodesAbsent(result) {
  return result.diagnostics.filter(
    (entry) => entry.code === "replacementValidation.proofCodesAbsent",
  );
}

test("T7: Given request proof codes, When the membrane plans, Then the ledger has one not_run entry per code, verbatim and in request order", () => {
  // unknown, duplicate and oddly spelled codes stay as sent: TC keeps no code registry (Q7)
  const codes = [
    "terminal-rendering-equivalence",
    "impact-scoped-tests",
    "a-code-no-registry-knows",
    "dependency-tree-persistence-check",
    "impact-scoped-tests",
    " Mixed.Case_code/v2 ",
  ];
  const result = createReplacementValidationPlan(
    withImpactScope({ ...commandsOnly, requiredProofCodes: codes }),
  );

  assert.equal(result.status, "planned");
  assert.deepEqual(result.proofRequirements, ledgerOf(codes));
  assert.deepEqual(result.requestSummary.requiredProofCodes, codes);
  assert.equal(result.execution.executed, false);
  assert.deepEqual(schemaErrors(resultSchema, result), []);
});

test("T7: Given any request, When the membrane answers, Then the result carries the ledger, mirroring the parsed codes and [] when none were parsed", () => {
  const cases = [
    ["planned with codes", validRequest(), "planned"],
    ["planned without the codes key", withImpactScope(commandsOnly), "planned"],
    [
      "unsupported: no commands",
      withImpactScope({ packageNames: ["chalk"], requiredProofCodes: ["impact-scoped-tests"] }),
      "unsupported",
    ],
    [
      "unsupported: no candidate ref",
      validRequest({ candidateChangeRef: undefined }),
      "unsupported",
    ],
    ["unsupported: no impact scope", validRequest({ impactScope: undefined }), "unsupported"],
    ["unparsed: unknown request key", validRequest({ requestId: "tc-1" }), "unsupported"],
    ["unparsed: not an object", null, "unsupported"],
  ];
  for (const [label, request, status] of cases) {
    const result = createReplacementValidationPlan(request);
    assert.equal(result.status, status, label);
    assert.equal(Object.hasOwn(result, "proofRequirements"), true, label);
    assert.deepEqual(
      result.proofRequirements,
      ledgerOf(result.requestSummary.requiredProofCodes),
      label,
    );
    assert.deepEqual(schemaErrors(resultSchema, result), [], label);
  }
  assert.deepEqual(
    createReplacementValidationPlan(
      withImpactScope({ packageNames: ["chalk"], requiredProofCodes: ["impact-scoped-tests"] }),
    ).proofRequirements,
    ledgerOf(["impact-scoped-tests"]),
  );
});

test("T8: Given a dep-surgeon ref with absent or empty proof codes, When the membrane plans, Then a proofCodesAbsent warning appears and the status stays planned", () => {
  for (const kind of ["dep-surgeon-plan", "dep-surgeon-result"]) {
    for (const [label, impactScope] of [
      ["absent", commandsOnly],
      ["empty", { ...commandsOnly, requiredProofCodes: [] }],
    ]) {
      const result = createReplacementValidationPlan(
        withImpactScope(impactScope, { candidateChangeRef: { kind, path: "out/ds.json" } }),
      );
      const warnings = proofCodesAbsent(result);
      assert.equal(result.status, "planned", `${kind} ${label}`);
      assert.equal(warnings.length, 1, `${kind} ${label}`);
      assert.equal(warnings[0].level, "warning");
      assert.match(warnings[0].message, /requiredProofCodes/);
      assert.equal(
        result.diagnostics.some((entry) => entry.level === "error"),
        false,
      );
      assert.deepEqual(result.proofRequirements, []);
      assert.deepEqual(schemaErrors(resultSchema, result), [], `${kind} ${label}`);
    }
  }
});

test("T8: Given codes or a non dep-surgeon ref, Then no proofCodesAbsent; Given an unsupported dep-surgeon request without codes, Then the warning joins its errors", () => {
  assert.deepEqual(proofCodesAbsent(createReplacementValidationPlan(validRequest())), []);

  const foreignRef = createReplacementValidationPlan(
    withImpactScope(commandsOnly, {
      candidateChangeRef: { kind: "dep-diet-review-program", path: "out/depdiet/program.json" },
    }),
  );
  assert.equal(foreignRef.status, "unsupported");
  assert.deepEqual(proofCodesAbsent(foreignRef), []);

  for (const request of [
    withImpactScope({ packageNames: ["chalk"] }),
    validRequest({ impactScope: undefined }),
  ]) {
    const result = createReplacementValidationPlan(request);
    assert.equal(result.status, "unsupported");
    assert.equal(
      result.diagnostics.some((entry) => entry.level === "error"),
      true,
    );
    assert.equal(proofCodesAbsent(result).length, 1);
    assert.equal(proofCodesAbsent(result)[0].level, "warning");
  }

  // an unparsed request has no ref to judge: only the parse errors are reported
  const unparsed = createReplacementValidationPlan(
    validRequest({ impactScope: { ...commandsOnly, requiredProofCodes: [] }, requestId: "tc-1" }),
  );
  assert.equal(unparsed.status, "unsupported");
  assert.deepEqual(proofCodesAbsent(unparsed), []);
});

test("Q9: Given a candidate digest, When the membrane plans, Then requestSummary echoes it unchanged and no digest format is checked", () => {
  for (const digest of [`sha256:${"0123456789abcdef".repeat(4)}`, "blake3:not-checked-by-tc"]) {
    const candidateChangeRef = { kind: "dep-surgeon-plan", path: "out/ds/plan.json", digest };
    const result = createReplacementValidationPlan(validRequest({ candidateChangeRef }));
    assert.equal(result.status, "planned", digest);
    assert.deepEqual(result.requestSummary.candidateChangeRef, candidateChangeRef);
  }
});

test("T9: Given the published result schema and the zod ledger schema, Then only status not_run is accepted, with no evidence or owner fields in v1", () => {
  const { ReplacementValidationProofRequirementSchema } = replacementModule;
  assertSupportedSchema(resultSchema);
  assert.deepEqual(resultSchema.properties.proofRequirements.items, {
    $ref: "#/$defs/proofRequirement",
  });
  assert.deepEqual(resultSchema.$defs.proofRequirement, {
    type: "object",
    additionalProperties: false,
    required: ["code", "status"],
    properties: {
      code: { type: "string", minLength: 1 },
      status: { const: "not_run" },
    },
  });
  // additive in v1: results written before the ledger existed stay valid
  assert.equal(resultSchema.required.includes("proofRequirements"), false);

  const planned = createReplacementValidationPlan(validRequest());
  const historical = Object.fromEntries(
    Object.entries(planned).filter(([key]) => key !== "proofRequirements"),
  );
  assert.deepEqual(schemaErrors(resultSchema, historical), []);

  const evidenceRefs = [{ kind: "test-log", path: "out/impact.log" }];
  const forged = [
    ...["satisfied", "failed", "inconclusive", "not_owned", "passed", "NOT_RUN", ""].map(
      (status) => ({ code: "impact-scoped-tests", status }),
    ),
    { code: "impact-scoped-tests", status: "satisfied", evidenceRefs },
    { code: "impact-scoped-tests", status: "not_run", evidenceRefs },
    { code: "impact-scoped-tests", status: "not_run", owner: "target-repo" },
    { code: "", status: "not_run" },
    { status: "not_run" },
    { code: "impact-scoped-tests" },
  ];
  for (const entry of forged) {
    const label = JSON.stringify(entry);
    assert.notDeepEqual(
      schemaErrors(resultSchema, { ...planned, proofRequirements: [entry] }),
      [],
      label,
    );
    assert.equal(
      ReplacementValidationProofRequirementSchema.safeParse(entry).success,
      false,
      label,
    );
  }
  assert.equal(
    ReplacementValidationProofRequirementSchema.safeParse({ code: "x", status: "not_run" }).success,
    true,
  );
});

test("the schema-subset checker refuses keywords it does not implement instead of passing them", () => {
  assert.throws(
    () => schemaErrors({ type: "object", patternProperties: {} }, {}),
    /unsupported keyword patternProperties/,
  );
  assert.throws(
    () => assertSupportedSchema({ $defs: { never: { oneOf: [] } } }),
    /unsupported keyword oneOf at \/\$defs\/never/,
  );
  assert.throws(() => schemaErrors({ $ref: "other.json#/x" }, {}), /only local \$ref/);
  assert.deepEqual(
    schemaErrors(
      {
        type: "object",
        additionalProperties: false,
        required: ["a"],
        properties: { a: { const: 1 } },
      },
      { a: 2, b: 3 },
    ),
    ["/a: expected const 1, got 2", "/: unexpected property b"],
  );
  // a key that names an Object.prototype member is still an unexpected property
  assert.deepEqual(
    schemaErrors(
      { type: "object", additionalProperties: false, properties: { a: { const: 1 } } },
      JSON.parse('{"a":1,"constructor":1,"toString":"x","__proto__":2}'),
    ),
    [
      "/: unexpected property constructor",
      "/: unexpected property toString",
      "/: unexpected property __proto__",
    ],
  );
});

function schemaRootWith(mutateResultSchema) {
  const root = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-ledger-sync-"));
  mkdirSync(path.join(root, "schemas"));
  for (const file of schemaPaths) {
    const schema = JSON.parse(readFileSync(path.join(repoRoot, file), "utf8"));
    if (file === resultSchemaPath) {
      mutateResultSchema(schema);
    }
    writeFileSync(path.join(root, file), `${JSON.stringify(schema, null, 2)}\n`, "utf8");
  }
  return root;
}

test("T10: contract-sync binds the result ledger node to the zod ledger schema and names each drift", () => {
  assert.deepEqual(contractSync.checkSchemas(repoRoot, replacementModule), []);

  const drifts = [
    [
      "a satisfied status",
      (schema) => {
        schema.$defs.proofRequirement.properties.status = { enum: ["not_run", "satisfied"] };
      },
      /result\.\$defs\.proofRequirement\.status: .*not_run/,
    ],
    [
      "an evidenceRefs property",
      (schema) => {
        schema.$defs.proofRequirement.properties.evidenceRefs = { type: "array" };
      },
      /result\.\$defs\.proofRequirement properties: unknown evidenceRefs/,
    ],
    [
      "an open entry",
      (schema) => {
        delete schema.$defs.proofRequirement.additionalProperties;
      },
      /result\.\$defs\.proofRequirement: additionalProperties open but the zod object is strict/,
    ],
    [
      "an entry that need not carry its status",
      (schema) => {
        schema.$defs.proofRequirement.required = ["code"];
      },
      /result\.\$defs\.proofRequirement: required lacks status/,
    ],
    [
      "an unbounded code",
      (schema) => {
        schema.$defs.proofRequirement.properties.code = { type: "string" };
      },
      /result\.\$defs\.proofRequirement\.code: .*minLength 1/,
    ],
    [
      "a required ledger",
      (schema) => {
        schema.required.push("proofRequirements");
      },
      /result\.required: names proofRequirements/,
    ],
    [
      "no entry node",
      (schema) => {
        delete schema.$defs.proofRequirement;
      },
      /result\.\$defs\.proofRequirement: the published schema has no such object node/,
    ],
    [
      "no ledger property",
      (schema) => {
        delete schema.properties.proofRequirements;
      },
      /result\.proofRequirements: not an array of #\/\$defs\/proofRequirement/,
    ],
  ];
  for (const [label, mutate, expected] of drifts) {
    const root = schemaRootWith(mutate);
    try {
      const failures = contractSync.checkSchemas(root, replacementModule);
      assert.equal(
        failures.some((failure) => expected.test(failure)),
        true,
        `${label}: ${failures.join(" | ") || "no failure"}`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

// ---------------------------------------------------------------------------
// The strictness fence (AK11450): a published closed node must be bound to a zod
// object that refuses unknown keys, not to one that silently strips them
// ---------------------------------------------------------------------------

const requestShape = replacementModule.ReplacementValidationRequestSchema.shape;
const ledgerShape = replacementModule.ReplacementValidationProofRequirementSchema.shape;
const stripping = (schema) => z.object(schema.shape);
const artifactRef = requestShape.candidateChangeRef.unwrap();

test("AK11450: Given an unknown key inside any nested request object, When the membrane parses, Then the request is refused and nothing is planned", () => {
  const cases = [
    ["target", { target: { repositoryPath: ".", extra: 1 } }],
    [
      "candidateChangeRef",
      { candidateChangeRef: { kind: "dep-surgeon-plan", path: "p", extra: 1 } },
    ],
    ["evidenceRefs[0]", { evidenceRefs: [{ kind: "k", path: "p", extra: 1 }] }],
    [
      "impactScope",
      { impactScope: { packageNames: ["chalk"], validationCommands: ["node -v"], extra: 1 } },
    ],
  ];
  for (const [label, overrides] of cases) {
    const result = createReplacementValidationPlan(validRequest(overrides));
    assert.equal(result.status, "unsupported", label);
    assert.equal(result.execution.executed, false, label);
    assert.deepEqual(result.proofRequirements, [], label);
    assert.equal(
      result.diagnostics.some((entry) => entry.code === "replacementValidation.requestInvalid"),
      true,
      label,
    );
  }
});

test("AK11451: a refused request names each bad field by level, code and path; the validator's words after the path are not the contract", () => {
  const { diagnostics } = createReplacementValidationPlan(
    validRequest({ target: { repositoryPath: 7 }, impactScope: { packageNames: [""] } }),
  );
  assert.deepEqual(
    diagnostics.map(({ level, code, message }) => [level, code, message.split(": ")[0]]),
    [
      ["error", "replacementValidation.requestInvalid", "target.repositoryPath"],
      ["error", "replacementValidation.requestInvalid", "impactScope.packageNames.0"],
    ],
  );
});

test("AK11450: contract-sync names a request object that stopped refusing unknown keys, at the root and in each nested object", () => {
  const withKey = (key, schema) => z.strictObject({ ...requestShape, [key]: schema });
  const drifts = [
    ["request", z.object(requestShape)],
    ["request", z.looseObject(requestShape)],
    ["request.target", withKey("target", stripping(requestShape.target.unwrap()).default({}))],
    [
      "request.impactScope",
      withKey("impactScope", stripping(requestShape.impactScope.unwrap()).optional()),
    ],
    [
      "request.$defs.artifactRef",
      withKey("evidenceRefs", z.array(stripping(artifactRef)).default([])),
    ],
    [
      "request.$defs.depSurgeonCandidateRef",
      withKey("candidateChangeRef", stripping(artifactRef).optional()),
    ],
  ];
  for (const [label, request] of drifts) {
    const failures = contractSync.checkSchemas(repoRoot, {
      ...replacementModule,
      ReplacementValidationRequestSchema: request,
    });
    assert.deepEqual(
      failures.filter((failure) => failure.includes("additionalProperties")),
      [
        `schema ${label}: additionalProperties false but the zod object is open (the runtime accepts keys the published schema refuses)`,
      ],
      label,
    );
  }
});

test("AK11450: contract-sync names a ledger entry that stopped refusing unknown keys or made a key optional", () => {
  const drifts = [
    [
      "a stripping entry",
      z.object(ledgerShape),
      /result\.\$defs\.proofRequirement: additionalProperties false but the zod object is open/,
    ],
    [
      "an optional status",
      z.strictObject({ ...ledgerShape, status: ledgerShape.status.optional() }),
      /result\.\$defs\.proofRequirement: the zod entry makes status optional/,
    ],
  ];
  for (const [label, entry, expected] of drifts) {
    const failures = contractSync.checkProofLedger(resultSchema, entry);
    assert.equal(
      failures.some((failure) => expected.test(failure)),
      true,
      `${label}: ${failures.join(" | ") || "no failure"}`,
    );
  }
});

test("AK11450: the closedness comparison is two-sided and survives a type JSON Schema cannot express", () => {
  const open = { type: "object", properties: { at: {} } };
  const closed = { ...open, additionalProperties: false };
  assert.deepEqual(contractSync.compareSchemaNode("x", open, z.object({ at: z.string() })), []);
  assert.deepEqual(contractSync.compareSchemaNode("x", open, z.strictObject({ at: z.string() })), [
    "schema x: additionalProperties open but the zod object is strict (a published schema that accepts more than the runtime does is a false contract)",
  ]);
  assert.deepEqual(
    contractSync.compareSchemaNode("x", closed, z.strictObject({ at: z.date() })),
    [],
  );
  assert.deepEqual(
    contractSync.compareSchemaNode(
      "x",
      closed,
      z.strictObject({ at: z.string().transform(Number) }),
    ),
    [],
  );
});
