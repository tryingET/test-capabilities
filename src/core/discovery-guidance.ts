import type { BombadilDialect } from "./bombadil-arguments.js";
import { CAPABILITY_MATRIX } from "./capabilities.js";
import type { EffectDeclaration } from "./effects.js";
import { AGENT_EFFECTS } from "./operations/test/agent-findings.js";
import type { OperationId, OperationStatus } from "./operations/types.js";

export type StaticSupport = "supported" | "experimental" | "parked" | "unsupported";
export interface Guidance {
  prerequisites: string;
  evidenceLimit: string;
  nextCheck: string;
}

const surf =
  "External surf-cli (recommend 2.20.0+; require wait.ready and extract), isolated browser, extension and native host";
const bombadil = "Trusted external Bombadil (exact --version; no fallback retry)";
const preflight =
  "Inspect doctor --config <file> --for test --json for preflight only; it may probe tools.";
const fuzzerLimit =
  "An applied receipt is not a pass. No coverage denominator; a fuzzer alone cannot verify a run.";
export const stop =
  "Stop on an unknown outcome; inspect receipts and post-state, never retry automatically.";

// Exhaustive notes supplement (never grant) the status and effects owned by the runtime.
export const operations: Record<OperationId, Guidance> = {
  doctor: {
    prerequisites:
      "Node; optionally --config or --target. Only explicit Bombadil binaries/builds get a version probe. For --for contrast use only --before/--after witness leaves; no probes, independent pins required for ready.",
    evidenceLimit:
      "Preflight only; missing optional tools may only warn. No target execution or permission.",
    nextCheck:
      "Contrast: check original pins and scope independently. For tests inspect checks and the receipt store before selecting a sensor.",
  },
  init: {
    prerequisites: "Writable output unless --print; overwrites require --force.",
    evidenceLimit: "A template does not validate or run a target.",
    nextCheck: "Preview with init --print and inspect the CLI target.",
  },
  demo: {
    prerequisites: "Node and the packaged fixture.",
    evidenceLimit: "Only the bundled CLI smoke, not your target.",
    nextCheck: "Inspect demo --json observations for the fixture subject.",
  },
  test: {
    prerequisites:
      "Valid config with enabled sensors, their targets and authority for each effect.",
    evidenceLimit:
      "Check the determination, subject and observed evidence, not just exit or receipts.",
    nextCheck: preflight,
  },
  quantum: {
    prerequisites: "--target URL as simulation input; positive integer --branches.",
    evidenceLimit: "Parked: no target contact, target evidence or verdict input.",
    nextCheck: "Choose a supported sensor for actual testing.",
  },
  heal: {
    prerequisites:
      "Test files; apply needs an external --checkpoint-ref. Dry run may export artifacts.",
    evidenceLimit: "Heuristic selector repairs are not proof that tests pass.",
    nextCheck: "Inspect heal --dry-run proposals before any authorized apply.",
  },
  "replacement-validation": {
    prerequisites: "plan --request <file> (replacement-validation-request.v1).",
    evidenceLimit: "A plan only; no selected command runs.",
    nextCheck: "Inspect the selected commands and non-authorizations.",
  },
  "surf.explore": {
    prerequisites: `${surf}; --url. Optional a11y snapshot needs loopback CDP.`,
    evidenceLimit: "Graded user-flow probes only; process exit alone cannot verify a page.",
    nextCheck:
      "Check doctor --json for Surf, then inspect URL-bound probe evidence from an authorized run.",
  },
  "surf.plan": {
    prerequisites: `${surf}; --url, --field and --out (private plan file); --frame needs CDP.`,
    evidenceLimit: "Reads the form and writes a plan; neither fill nor submit nor permission.",
    nextCheck: "Inspect fields, origins, fingerprint and submit control before deciding on apply.",
  },
  "surf.apply": {
    prerequisites: `${surf}; --plan, mutation.allowOrigins even for fills, receipts; frame plans need CDP. Submit needs --submit and --confirm-plan.`,
    evidenceLimit:
      "Filling mutates even without submit. A click receipt alone cannot establish the post-condition.",
    nextCheck: `Inspect plan, origins and post-condition. ${stop}`,
  },
  "surf.flow": {
    prerequisites: `${surf}, loopback CDP and --file. Acts need mutation.allowOrigins and receipts; submits need --submit and --confirm-flow.`,
    evidenceLimit:
      "Can act before stopping at a submit. Inspect step outcomes and expected post-conditions.",
    nextCheck: `Inspect steps and origins before execution. ${stop}`,
  },
};

type Agent = keyof typeof CAPABILITY_MATRIX.orchestrator.agents;
const sensorNotes: Record<Agent, Guidance> = {
  "cli-tester": {
    prerequisites: "A safe executable in targets.cli that accepts --help.",
    evidenceLimit: "Smoke only. --help is assumed read-only, not guaranteed.",
    nextCheck: "Inspect doctor --target <command> --json for resolution only.",
  },
  surf: {
    ...operations["surf.explore"],
    prerequisites: `${surf}; targets.web. Optional a11y snapshot needs loopback CDP.`,
  },
  bombadil: {
    prerequisites: `${bombadil}, browser, targets.web, mutation.allowOrigins and durable receipts.`,
    evidenceLimit: `Require fresh origin-bound trace evidence for a property finding. ${fuzzerLimit}`,
    nextCheck: preflight,
  },
  "terminal-fuzzer": {
    prerequisites: `${bombadil}, isolated terminal.command or targets.cli and durable receipts.`,
    evidenceLimit: `Bounded terminal input; short-lived commands may see no action. Output alone cannot prove a target property. ${fuzzerLimit}`,
    nextCheck: preflight,
  },
  "api-fuzzer": {
    prerequisites: "No implementation; enabling the API agent fails closed.",
    evidenceLimit: "No API probing or API coverage from this agent.",
    nextCheck: "Leave disabled; do not infer support from targets.api.",
  },
};

export interface Sensor extends Guidance {
  name: Agent;
  implementation: OperationStatus;
  support: StaticSupport;
  effect: EffectDeclaration | null;
  dialects: Partial<Record<BombadilDialect, string>>;
}

function dialects(name: Agent): Sensor["dialects"] {
  const modern =
    "At least 1s exploration. Omit output_path for a private trace. Fresh binary trace decoded with trace --json; exit 0 needs an action after initial state, exit 2 a matching final violation.";
  if (name === "bombadil")
    return {
      "0.5.0":
        "test or test-external. A finding needs a fresh same-origin trace, supported violation and matching exit.",
      "0.8.1": `browser test or browser test-external. ${modern}`,
    } satisfies Record<BombadilDialect, string>;
  if (name === "terminal-fuzzer")
    return {
      "0.5.0": "terminal test -- <command>. Attempt evidence only; no browser trace inference.",
      "0.8.1": `terminal test -- <command>. ${modern}`,
    } satisfies Record<BombadilDialect, string>;
  return {};
}

export function sensors(): Sensor[] {
  const agents = CAPABILITY_MATRIX.orchestrator.agents;
  return (Object.keys(agents) as Agent[]).map((name) => ({
    name,
    implementation: agents[name],
    support:
      agents[name] !== "implemented"
        ? "unsupported"
        : name === "terminal-fuzzer"
          ? "experimental"
          : "supported",
    effect: agents[name] === "implemented" ? { ...AGENT_EFFECTS[name] } : null,
    dialects: dialects(name),
    ...sensorNotes[name],
  }));
}
