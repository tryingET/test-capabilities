import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputPath = path.join(repoRoot, "governance", "capability-passport.json");
const stdoutMode = process.argv.includes("--stdout");

const runtimeDistRoot = path.resolve(
  process.env.TEST_CAPABILITIES_DIST_ROOT ?? path.join(repoRoot, "dist"),
);
const runtimeCapabilitiesModuleUrl = pathToFileURL(path.join(runtimeDistRoot, "index.js")).href;

let capabilityMatrix;
let catalog;
try {
  const runtime = await import(runtimeCapabilitiesModuleUrl);
  capabilityMatrix = runtime.CAPABILITY_MATRIX;
  catalog = runtime.discoverCapabilities();
} catch (error) {
  throw new Error(
    `Capability passport generation requires built runtime artifacts. Run 'npm run build' first. ${error instanceof Error ? error.message : String(error)}`,
  );
}

const packageJson = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const bombadilBinaryPath = path.join(repoRoot, "external", "bombadil");
const bombadilPresent = existsSync(bombadilBinaryPath);

function capabilityEntry({
  id,
  name,
  surfaceKind,
  presenceState,
  supportState,
  verificationState,
  evidence = {},
  attachPoints = [],
  activationRequirements = [],
  notes,
}) {
  return {
    id,
    name,
    surface_kind: surfaceKind,
    presence_state: presenceState,
    support_state: supportState,
    verification_state: verificationState,
    evidence,
    attach_points: attachPoints,
    activation_requirements: activationRequirements,
    ...(notes ? { notes } : {}),
  };
}

const contrastFiles = ["contrast", "contrast-reader", "witness-reader"];
const challengeFiles = ["challenge", "challenge-reader", "challenge-spec", ...contrastFiles];
const commandEvidence = {
  challenge: {
    tests: ["tests/challenge_contract.test.mjs", "scripts/check-consumer-contrast.mjs"],
    commands: ["npm test", "npm run consumer:smoke", "test-capabilities challenge --help"],
  },
  contrast: {
    tests: ["tests/contrast_contract.test.mjs", "scripts/check-consumer-contrast.mjs"],
    commands: ["npm test", "npm run consumer:smoke", "test-capabilities contrast --help"],
  },
  witness: {
    tests: ["tests/witness_contract.test.mjs", "scripts/witness-browser-proof.mjs"],
    commands: ["npm test", "test-capabilities witness --help"],
  },
  explain: {
    tests: [
      "tests/explain_contract.test.mjs",
      "tests/last_result_contract.test.mjs",
      "scripts/check-consumer-discovery.mjs",
    ],
    commands: ["npm test", "npm run consumer:smoke", "test-capabilities explain --help"],
  },
  plan: {
    tests: [
      "tests/plan_contract.test.mjs",
      "tests/contrast_readiness_contract.test.mjs",
      "scripts/check-consumer-contrast.mjs",
      "scripts/check-consumer-discovery.mjs",
    ],
    commands: ["npm test", "npm run consumer:smoke", "test-capabilities plan . --json"],
  },
  inspect: {
    tests: ["tests/inspect_contract.test.mjs", "scripts/check-consumer-discovery.mjs"],
    commands: ["npm test", "npm run consumer:smoke", "test-capabilities inspect . --json"],
  },
  capabilities: {
    tests: ["tests/discovery_contract.test.mjs", "scripts/consumer_contract_smoke.mjs"],
    commands: ["npm test", "npm run consumer:smoke", "test-capabilities capabilities --json"],
  },
  demo: {
    tests: [
      "tests/operation_kernel_contract.test.mjs",
      "tests/cli_fail_closed_contract.test.mjs",
      "scripts/consumer_contract_smoke.mjs",
    ],
    commands: ["npm test", "npm run consumer:smoke", "test-capabilities demo --json"],
  },
  doctor: {
    tests: [
      "tests/doctor_test_contract.test.mjs",
      "tests/contrast_readiness_contract.test.mjs",
      "scripts/check-consumer-contrast.mjs",
      "scripts/check-consumer-discovery.mjs",
      "tests/cli_fail_closed_contract.test.mjs",
      "tests/operation_kernel_contract.test.mjs",
      "scripts/consumer_contract_smoke.mjs",
    ],
    commands: ["npm test", "npm run consumer:smoke"],
  },
  test: {
    tests: [
      "tests/cli_fail_closed_contract.test.mjs",
      "tests/operation_kernel_contract.test.mjs",
      "tests/capability_drill_contract.test.mjs",
      "tests/last_result_contract.test.mjs",
    ],
    commands: ["npm test", "npm run capability:drill -- --surf-mode shim --skip-build"],
  },
  surf: {
    tests: [
      "tests/cli_fail_closed_contract.test.mjs",
      "tests/operation_kernel_contract.test.mjs",
      "tests/capability_drill_contract.test.mjs",
    ],
    commands: ["npm test", "npm run capability:drill -- --surf-mode shim --skip-build"],
  },
  heal: {
    tests: [
      "tests/healing_contract.test.mjs",
      "tests/operation_kernel_contract.test.mjs",
      "tests/capability_drill_contract.test.mjs",
    ],
    commands: ["npm test", "npm run capability:drill -- --surf-mode shim --skip-build"],
  },
  quantum: {
    tests: [
      "tests/cli_fail_closed_contract.test.mjs",
      "tests/operation_kernel_contract.test.mjs",
      "tests/quantum_simulator_contract.test.mjs",
      "tests/capability_drill_contract.test.mjs",
    ],
    commands: ["npm test", "npm run capability:drill -- --surf-mode shim --skip-build"],
  },
  predict: {
    tests: ["tests/cli_fail_closed_contract.test.mjs"],
    commands: ["npm test"],
  },
  visualize: {
    tests: ["tests/cli_fail_closed_contract.test.mjs"],
    commands: ["npm test"],
  },
  report: {
    tests: ["tests/cli_fail_closed_contract.test.mjs"],
    commands: ["npm test"],
  },
};

const actionEvidence = {
  explore: {
    tests: [
      "tests/operation_kernel_contract.test.mjs",
      "tests/surf_runtime_contract.test.mjs",
      "tests/capability_drill_contract.test.mjs",
    ],
    commands: ["npm run capability:drill -- --surf-mode shim --skip-build"],
  },
  plan: {
    tests: ["tests/surf_submit_gate_contract.test.mjs", "tests/operation_kernel_contract.test.mjs"],
    commands: ["npm test"],
    docs: ["docs/project/2026-09-07-submit-gate-live-run.md"],
  },
  apply: {
    tests: ["tests/surf_submit_gate_contract.test.mjs", "tests/operation_kernel_contract.test.mjs"],
    commands: ["npm test"],
    docs: ["docs/project/2026-09-07-submit-gate-live-run.md"],
  },
  flow: {
    tests: [
      "tests/operation_kernel_contract.test.mjs",
      "tests/surf_flow_contract.test.mjs",
      "tests/surf_flow_submit_contract.test.mjs",
    ],
    commands: ["npm test"],
  },
  assert: { tests: ["tests/operation_kernel_contract.test.mjs"], commands: ["npm test"] },
  compare: { tests: ["tests/operation_kernel_contract.test.mjs"], commands: ["npm test"] },
  replay: { tests: ["tests/operation_kernel_contract.test.mjs"], commands: ["npm test"] },
};

const PARKED_QUANTUM_NOTE =
  "Parked (operator decision D1, 2026-09-07): the route stays registered and its simulator tests pass, but it contacts no target and produces no target evidence. It must never write a Finding or Observation and never influences TestResult.passed or the run determination; dist/quantum/** is excluded from the coverage floor. It is not a testing capability in the sense of the capability contract.";
const PARKED_PREDICTION_NOTE =
  "Parked (operator decision D1, 2026-09-07): a library API with passing contract tests that produces no target evidence. It must never write a Finding or Observation and never influences TestResult.passed or the run determination; the intelligence.prediction config flag stays unsupported and fails closed; dist/prediction/** is excluded from the coverage floor.";

const capabilities = [];

// Keep local evidence pointers here, but use the same guidance as packed discovery.
function guidance(row, detail) {
  const versions = Object.entries(row.dialects ?? {}).map(
    ([version, note]) => `${version}: ${note}`,
  );
  return [row.prerequisites, ...versions, row.evidenceLimit, detail, row.nextCheck]
    .filter(Boolean)
    .join(" ");
}

const commandNotes = {
  quantum: PARKED_QUANTUM_NOTE,
  test: "A URL override replaces only targets.web and requires enabled surf or bombadil or effective quantum simulation. Other targets replace targets.cli. --quick disables quantum and prediction, not mutations. Do not combine overrides with --expect-plan.",
  heal: "Running without --dry-run selects apply. Require independent authorization, reviewed proposals and durable receipts. Stop on unknown state; never retry or supersede.",
};

for (const [command, status] of Object.entries(capabilityMatrix.cli.commands)) {
  const route = catalog.routes.find((item) => item.command === command && !item.action);
  capabilities.push(
    capabilityEntry({
      id: `cli:${command}`,
      name: `${command} command`,
      surfaceKind: "cli-command",
      presenceState: "present",
      supportState: route.support,
      verificationState: status === "implemented" ? "verified" : "contract_only",
      evidence: commandEvidence[command],
      attachPoints:
        command === "challenge" || command === "contrast"
          ? (command === "challenge" ? challengeFiles : contrastFiles).map(
              (n) => `src/core/${n}.ts`,
            )
          : command === "witness"
            ? ["src/core/witness.ts", "src/core/browser-witness.ts", "src/core/witness-reader.ts"]
            : command === "explain"
              ? [
                  "src/core/saved-result.ts",
                  "src/core/last-result.ts",
                  "src/core/determination.ts",
                  "bin/test-capabilities",
                ]
              : command === "plan"
                ? [
                    "src/core/operations/plan.ts",
                    "src/core/contrast-readiness.ts",
                    "src/core/operations/doctor-test.ts",
                    "src/core/inspect.ts",
                  ]
                : command === "inspect"
                  ? ["src/core/inspect.ts", "src/core/inspect-tree.ts", "src/core/discovery.ts"]
                  : [
                      "src/core/operations.ts",
                      "src/core/capabilities.ts",
                      ...(command === "doctor" ? ["src/core/contrast-readiness.ts"] : []),
                    ],
      notes: guidance(route, commandNotes[command]),
    }),
  );
}

capabilities.push(
  capabilityEntry({
    id: "cli-option:heal-proposal-and-verification-output",
    name: "heal --proposal-output / --verification-output / --checkpoint-ref / --receipt-output / --supersede-receipt",
    surfaceKind: "cli-option",
    presenceState: "present",
    supportState: "supported",
    verificationState: "verified",
    evidence: {
      tests: ["tests/operation_kernel_contract.test.mjs"],
      commands: ["npm test"],
    },
    attachPoints: [
      "bin/test-capabilities",
      "src/core/operations/heal-operation.ts",
      "docs/project/2026-04-30-recovery-backed-repair-readiness.md",
    ],
    activationRequirements: [],
    notes:
      "Writes dry-run-only JSON healing proposal and in-memory verification artifacts for review or future replay-ledger artifact follow-through, and requires an externally-owned checkpoint ref before apply-mode healing mutates files. Apply mode can export mutation receipts with --receipt-output. Never use --supersede-receipt for automatic recovery. Stop for independent operator inspection of post-state; the per-receipt files under receipts.dir are written either way and are what the interlock reads. It does not create checkpoints, emit Replay Fabric milestones, or execute rollback.",
  }),
);

capabilities.push(
  capabilityEntry({
    id: "kernel:mutation-ledger",
    name: "effect classes, mutation receipts and the in-doubt interlock",
    surfaceKind: "kernel",
    presenceState: "present",
    supportState: "supported",
    verificationState: "verified",
    evidence: {
      tests: [
        "tests/effects_contract.test.mjs",
        "tests/receipt_store_contract.test.mjs",
        "tests/spawn_boundary_contract.test.mjs",
        "tests/operation_kernel_contract.test.mjs",
      ],
      commands: ["npm test"],
    },
    attachPoints: [
      "src/core/effects.ts",
      "src/core/run-context.ts",
      "src/core/receipt-store.ts",
      "src/core/artifacts.ts",
      "src/core/config.ts",
    ],
    activationRequirements: [],
    notes:
      "Every operation and agent declares an effect class with a reason, and the kernel refuses an unclassified one before it runs. A mutating step is attempted at most once behind a receipt that is fsynced to receipts.dir before the act; a receipt left attempting or unknown refuses the next run for that key until an operator passes --supersede-receipt. Workspace writes are conditional on a precondition hash. A mutating step whose subject is a web origin runs only when mutation.allowOrigins names it, Bombadil included, and a receipt store that does not survive the run is refused unless receipts.ephemeral is set.",
  }),
);

const SUBMIT_GATE_NOTES = {
  plan: "Reads a form in an owned tab and writes a reviewable plan artifact 0600: every field's resolved selector and intended value, the one control that may be clicked (or an explicit ambiguous/none), the form-level buttons that never may, a page fingerprint and an RFC 8785 approval token over the plan's content. Read-only: nothing is typed and nothing is clicked, and a field that resolves to a button is refused with value_via_button_refused before any artifact exists.",
  apply:
    "Carries out a plan on a capability-restricted runner whose addressable set is the plan's own fields plus, in submit mode only, the one identified submit control; there is no click/press/key path that takes a free selector. Default fill mutates even without submit and needs an allowlisted origin. Submit is not wired to any agent, hook or retry path in this repo and is reachable through the library like every operation; the controls are mutation.allowOrigins in operator config and the runner's construction, not this sentence. One mutation receipt per attempt, written before the click, and a submit-mode receipt for a plan id refuses every later submit of it.",
};

for (const [action, status] of Object.entries(capabilityMatrix.cli.surfActions)) {
  const route = catalog.routes.find((item) => item.command === "surf" && item.action === action);
  capabilities.push(
    capabilityEntry({
      id: `surf-action:${action}`,
      name: `surf ${action}`,
      surfaceKind: "cli-subcommand",
      presenceState: "present",
      supportState: route.support,
      verificationState: status === "implemented" ? "verified" : "contract_only",
      evidence: actionEvidence[action],
      attachPoints: ["src/core/operations.ts", "src/core/capabilities.ts"],
      notes: guidance(route, SUBMIT_GATE_NOTES[action]),
    }),
  );
}

const agentNotes = {
  bombadil:
    "Provider order: TEST_CAPABILITIES_BOMBADIL_BIN, built TEST_CAPABILITIES_BOMBADIL_REPO, checkout-only external/bombadil, then PATH. No bundled runtime. Require a clean exact version reply, exit 0 and empty stderr.",
  surf: "Use an owned tab. Detection checks nicobailon/surf-cli mechanisms, not just version. Probe --help-full first, --version only if needed. Resolve TEST_CAPABILITIES_SURF_BIN, PATH, then ~/.local/bin/surf. Retired surf-go variables refuse.",
  "terminal-fuzzer":
    "Experimental mutation. terminal.command wins over literal targets.cli; pass terminal.args separately. No web origin check. Require terminal-specific evidence, not a browser trace.",
};

for (const sensor of catalog.sensors) {
  const { name: agent, implementation: status, support } = sensor;
  const bombadilAgent = agent === "bombadil";
  const tests = ["tests/orchestrator_fail_closed_contract.test.mjs"];
  const commands = ["npm test"];
  if (bombadilAgent || agent === "surf") {
    tests.push(
      "tests/config_overrides_contract.test.mjs",
      "tests/cli_fail_closed_contract.test.mjs",
    );
  }
  if (bombadilAgent || agent === "terminal-fuzzer") {
    tests.push(
      "tests/bombadil_runtime_contract.test.mjs",
      "tests/bombadil_modern_contract.test.mjs",
    );
  }
  if (agent === "surf") {
    tests.push(
      "tests/capability_drill_contract.test.mjs",
      "tests/surf_runtime_contract.test.mjs",
      "scripts/check-consumer-discovery.mjs",
    );
    commands.push("npm run capability:drill -- --surf-mode shim", "npm run consumer:smoke");
  }
  capabilities.push(
    capabilityEntry({
      id: `agent:${agent}`,
      name: `${agent} orchestrator agent`,
      surfaceKind: "orchestrator-agent",
      presenceState: status === "implemented" ? "present" : "absent",
      supportState: support,
      verificationState:
        status === "implemented"
          ? "verified"
          : bombadilAgent && bombadilPresent
            ? "present_only"
            : "contract_only",
      evidence: {
        files: bombadilAgent && bombadilPresent ? ["external/bombadil"] : undefined,
        tests,
        commands,
      },
      attachPoints: ["src/core/capabilities.ts", "src/core/orchestrator.ts"],
      notes: guidance(sensor, agentNotes[agent]),
    }),
  );
}

capabilities.push(
  capabilityEntry({
    id: "tool:bombadil-binary",
    name: "Vendored Bombadil binary",
    surfaceKind: "vendored-tool",
    presenceState: bombadilPresent ? "present" : "absent",
    supportState: bombadilPresent ? "parked" : "unsupported",
    verificationState: bombadilPresent ? "present_only" : "unverified",
    evidence: bombadilPresent
      ? {
          files: ["external/bombadil"],
          commands: ["file external/bombadil", "npm run consumer:smoke"],
        }
      : {},
    attachPoints: ["external/bombadil", "README.md", "docs/project/product-posture.md"],
    activationRequirements: bombadilPresent
      ? [
          "Intentionally include the vendored Bombadil binary in packed artifacts before treating this vendored tool itself as a consumer-facing supported surface; the current packed-consumer contract treats Bombadil as an external binary requirement.",
        ]
      : [],
    notes: bombadilPresent
      ? "Repo-local external/bombadil is one binary provider for the supported Bombadil agent in this checkout; a built source checkout referenced by TEST_CAPABILITIES_BOMBADIL_REPO can override it locally, while packed consumers still need TEST_CAPABILITIES_BOMBADIL_BIN, TEST_CAPABILITIES_BOMBADIL_REPO, or bombadil on PATH."
      : "Bombadil binary is not currently vendored in this checkout.",
  }),
);

capabilities.push(
  capabilityEntry({
    id: "protocol:observation-v1",
    name: "Observation protocol v1",
    surfaceKind: "orchestrator-protocol",
    presenceState: "present",
    supportState: "supported",
    verificationState: "verified",
    evidence: {
      files: ["src/core/orchestrator.ts", "docs/api/types.md"],
      tests: [
        "tests/orchestrator_fail_closed_contract.test.mjs",
        "tests/root_cause_corpus_contract.test.mjs",
        "tests/runtime_diagnostic_corpus_contract.test.mjs",
        "tests/docs_runtime_contract.test.mjs",
      ],
      commands: [
        "npm test",
        "npm run root-cause:corpus",
        "npm run runtime-diagnostic:corpus",
        "npm run consumer:smoke",
      ],
    },
    attachPoints: ["src/core/orchestrator.ts", "docs/api/types.md"],
    notes:
      "Supported orchestrator agents emit observation.v1 diagnostic events for Surf coverage, Bombadil property exploration, and CLI smoke execution. When correlation is enabled, orchestrator runs can also include component-level semantic synthesis, suite-level observation correlation, deterministic calibrated root_cause observations for at least two independent same-component failed-or-errored observed current-run evidence units from at least two sensors that agree on the same failure class, and non-authoritative propagation observations when dependent components both have high-calibration root_causes and a bounded propagation link appears across default or operator-configured topology edges (e.g., api timeout paired with web runtime failure). Propagation observations carry low calibration by design, declare non-authoritative heuristic status in their evidence, and never make prediction or causality-overclaim language. The root-cause corpus dogfoods CLI, API contract/runtime/auth-boundary/network-connectivity/resource-exhaustion/configuration, Surf, selector/DOM, Bombadil/property ambiguity, same-component mixed-class suppression, linked finding/current-run evidence disagreement suppression, simultaneous component-scoped diagnoses, three-sensor agreement calibration, multi-component (Bombadil+CLI, Surf+CLI+API) fixtures, cli-to-api/cli-to-web/custom-topology propagation cases, and propagation synthesis guardrails including auth-boundary, network-connectivity, resource-exhaustion, and configuration-error no-propagation with machine-readable root-cause and propagation coverage floors. The runtime diagnostic corpus adds a narrow real cli-tester subprocess proof lane for single-sensor suppression, two-sensor command_resolution, two-sensor timeout_or_latency, same-component mixed-class suppression, correlation-disabled suppression, unique observation IDs, and no prediction/causal/repair-order wording. The public library exports the bounded root-cause vocabulary as RootCauseFailureClass plus ROOT_CAUSE_FAILURE_CLASSES, root_cause observations expose structured semantics.failureClass, propagation observations expose structured semantics.propagationLink, and the packed-consumer smoke proves calibrated root_cause and low-calibration non-authoritative propagation observations survive through the distributed library API. Observations explain sensor facts. Read summary.determination with classified outcomes, coverage and unresolved effects, not findings or exit status alone.",
  }),
);

// library:SurfClient left the passport at 0.4.0 with the export (D2); the kernel
// Session interface is the browser surface that replaced it (adjudication 22, 36).
const libraryCapabilities = [
  {
    id: "library:Session",
    name: "Session",
    surfaceKind: "library-api",
    verificationState: "verified",
    evidence: {
      tests: ["tests/surf_session_contract.test.mjs", "tests/operation_kernel_contract.test.mjs"],
      commands: ["npm test", "npm run consumer:smoke"],
      docs: ["docs/project/2026-09-07-slice-s6-notes.md"],
    },
    notes:
      "The browser surface in this checkout: an owned scope over unowned state. SurfSession opens one tab, gates it once with wait.ready, runs declared steps through the run's mutation ledger, runs registered read-only observers after the steps and closes the tab in finally. The effect class of every step comes from the surf adapter's static command map, not from the caller; the browser lifecycle verbs belong to the session; a step that names a tab this run did not create, or runs before open(), is refused with owned_tab_required. Page-side script carries no class: evaluate(code, {effect, reason}) refuses an undeclared script and checks a read_only claim against a static denylist before any process exists. plan reads a form, apply returns a restricted runner after readiness, and explainUnreachable diagnoses selector reachability. Neither a plan nor an applied receipt proves a postcondition.",
  },
  {
    id: "library:A11ySnapshotChannel",
    name: "a11y snapshot observation channel",
    surfaceKind: "library-api",
    verificationState: "verified",
    evidence: {
      tests: [
        "tests/a11y_snapshot_contract.test.mjs",
        "tests/a11y_cdp_contract.test.mjs",
        "tests/a11y_snapshot_observer_contract.test.mjs",
      ],
      commands: ["npm test"],
      docs: [
        "docs/project/2026-09-07-a11y-snapshot-live-run.md",
        "docs/project/2026-09-07-slice-s9-notes.md",
        "docs/project/2026-09-26-a11y-producer-switch.md",
      ],
    },
    notes:
      "An optional, read-only second observation channel registered on Session.observe: Chromium's own accessibility tree of the tab the surf run already owns, read with Accessibility.getFullAXTree over the loopback CDP endpoint from the existing page target (no new target or tab) and from each out-of-process frame through its own flattened session, then detached. The producer was chosen by a measured series (AK #5915): surf's content-script tree missed 964 shadow-root buttons on MDN and gave non-accessible names (86% agreement on GitHub). The schema a11y-snapshot.v1 is the contract (channel chromium-ax-cdp). The artifact carries the rendered tree (controls, headings, landmarks, named images; wrappers collapsed; refs in document order), the {role, name} refs map, the sha256 digest, the role counts and semanticCoverage, written under receipts.dir/<runId>/ at 0600 while the envelope keeps the digest, the refs and the counts. openA11yLiveView gives evaluateA11yAssertion a read-only reader for visible, text and attr, in-frame too. The endpoint must be loopback and is refused before any request otherwise; the tab binds to exactly one target or refuses. Off by default. Live on Chromium (Agent) Chrome/153: GitHub releases 256 refs / 7308 bytes with the same digest across tabs and hours, MDN 1260 refs across 6 frames, page count unchanged, in-frame checks passed.",
  },
  {
    id: "library:executeCliOperation",
    name: "executeCliOperation",
    surfaceKind: "library-api",
    verificationState: "verified",
    evidence: {
      tests: ["tests/operation_kernel_contract.test.mjs"],
      commands: ["npm test"],
    },
  },
  {
    id: "library:QuantumSimulator",
    name: "QuantumSimulator",
    surfaceKind: "library-api",
    supportState: "parked",
    verificationState: "verified",
    evidence: {
      tests: ["tests/quantum_simulator_contract.test.mjs"],
      commands: ["npm test"],
    },
    notes: PARKED_QUANTUM_NOTE,
  },
  {
    id: "library:PredictionEngine",
    name: "PredictionEngine",
    surfaceKind: "library-api",
    supportState: "parked",
    verificationState: "verified",
    evidence: {
      tests: [
        "tests/prediction_collector_contract.test.mjs",
        "tests/capability_drill_contract.test.mjs",
      ],
      commands: ["npm test", "npm run capability:drill -- --surf-mode shim --skip-build"],
    },
    notes: PARKED_PREDICTION_NOTE,
  },
  {
    id: "library:SelfHealingEngine",
    name: "SelfHealingEngine",
    surfaceKind: "library-api",
    verificationState: "verified",
    evidence: {
      tests: ["tests/healing_contract.test.mjs"],
      commands: ["npm test"],
    },
  },
  {
    id: "library:TestFileHealer",
    name: "TestFileHealer",
    surfaceKind: "library-api",
    verificationState: "verified",
    evidence: {
      tests: ["tests/healing_contract.test.mjs", "tests/capability_drill_contract.test.mjs"],
      commands: ["npm test", "npm run capability:drill -- --surf-mode shim --skip-build"],
    },
  },
];

for (const libraryCapability of libraryCapabilities) {
  capabilities.push(
    capabilityEntry({
      ...libraryCapability,
      presenceState: "present",
      supportState: libraryCapability.supportState ?? "library_only",
      attachPoints: ["src/index.ts"],
    }),
  );
}

const passport = {
  schema_version: 1,
  kind: "capability_passport_projection",
  repo_name: packageJson.name,
  package_version: packageJson.version,
  projection_note:
    "Informational projection for this checkout only. Not packed. Neither package_version nor verified establishes published behavior. Use capabilities --json in the matching local tarball. Candidate future AK model. Repository checks are not configuration, operational status, target proof or permission.",
  support_state_vocabulary: ["supported", "experimental", "unsupported", "parked", "library_only"],
  verification_state_vocabulary: ["verified", "contract_only", "present_only", "unverified"],
  capabilities: capabilities.sort((left, right) => left.id.localeCompare(right.id)),
};

const serialized = `${JSON.stringify(passport, null, 2)}\n`;

function formatPassportJson(input) {
  const biomePath = path.join(repoRoot, "node_modules", ".bin", "biome");
  if (!existsSync(biomePath)) {
    return input;
  }

  const formatted = spawnSync(biomePath, ["format", "--stdin-file-path", outputPath], {
    cwd: repoRoot,
    encoding: "utf8",
    input,
  });
  if (formatted.status !== 0) {
    throw new Error(
      `Biome formatting failed for capability passport: ${formatted.stderr || formatted.stdout}`,
    );
  }

  return formatted.stdout;
}

const formatted = formatPassportJson(serialized);

if (stdoutMode) {
  process.stdout.write(formatted);
} else {
  writeFileSync(outputPath, formatted, "utf8");
  process.stdout.write(`${outputPath}\n`);
}
