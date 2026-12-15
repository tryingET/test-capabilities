import { statSync } from "node:fs";
import { checkBombadilDuration, checkWebOptions, outputFile } from "../bombadil-arguments.js";
import {
  ORCHESTRATOR_CAPABILITY_MATRIX,
  validateCapabilityContract,
} from "../capability-matrix.js";
import { type ParsedTestCapabilitiesConfig, TestCapabilitiesConfigSchema } from "../config.js";
import { type EffectDeclaration, webOriginOf } from "../effects.js";
import { type RunContext, takeDoctorSnapshot } from "../run-context.js";
import { errorCode } from "../runtime-contract.js";
import { applyTargetOverride, assertMeaningfulTestTargetOverride } from "./config-targets-core.js";
import { checkReceiptStore } from "./doctor-receipts.js";
import {
  type Agent,
  accessibility,
  bombadilProbe,
  cliTarget,
  type Dependency,
  reason,
  type Status,
  surfProbe,
  webTarget,
} from "./doctor-test-probes.js";
import { AGENT_EFFECTS } from "./test/agent-findings.js";
import { parseDurationToMs } from "./test/duration.js";
import { testEffectForConfig } from "./test/request.js";
import type { DoctorCheck, DoctorOperationInput } from "./types.js";

interface AgentAssessment {
  name: string;
  type: Agent["type"];
  target: "targets.cli" | "terminal.command" | "targets.web" | "targets.api";
  overridden: boolean;
  effect: EffectDeclaration | null;
  status: Status;
  dependencies: Dependency[];
}

interface NextAction {
  code: string;
  agent?: string;
  instruction: string;
  requiresAuthorization: boolean;
}

export interface TestPreflight {
  schemaVersion: "testcapabilities.doctor-test.v1";
  operation: "test" | null;
  status: Status;
  effect: EffectDeclaration | null;
  authorization: "not_granted";
  targetEvidence: "not_checked";
  limitations: string[];
  dependencies: Dependency[];
  agents: AgentAssessment[];
  nextActions: NextAction[];
}

function aggregate(dependencies: Dependency[]): Status {
  const required = dependencies.filter((d) => d.required);
  if (required.some((d) => d.status === "blocked")) return "blocked";
  return required.some((d) => d.status === "unknown") ? "unknown" : "ready";
}

function report(
  operation: TestPreflight["operation"],
  dependencies: Dependency[],
  agents: AgentAssessment[] = [],
  effect: EffectDeclaration | null = null,
): TestPreflight {
  const status = aggregate([...dependencies, ...agents.flatMap((a) => a.dependencies)]);
  const nextActions: NextAction[] = [];
  function actions(items: Dependency[], agent?: string) {
    for (const { code, status, detail, required } of items) {
      if (status === "ready" || (!required && code !== "receipt_in_doubt")) continue;
      nextActions.push({
        code,
        ...(agent !== undefined ? { agent } : {}),
        instruction: detail,
        requiresAuthorization: [
          "origin_not_allowed",
          "receipt_in_doubt",
          "receipt_ephemeral",
          "a11y_unchecked",
          "surf_browser_failed",
          "surf_probe_failed",
          "receipt_scan_incomplete",
          "web_reserved",
        ].includes(code),
      });
    }
  }
  actions(dependencies);
  for (const agent of agents) actions(agent.dependencies, agent.name);
  if (status === "ready")
    nextActions.push({
      code: "confirm_authorization",
      instruction:
        "Obtain separate authorization for the exact targets and effects before any test. Never retry an uncertain act.",
      requiresAuthorization: true,
    });
  return {
    schemaVersion: "testcapabilities.doctor-test.v1",
    operation,
    status,
    effect,
    authorization: "not_granted",
    targetEvidence: "not_checked",
    limitations: [
      "Local prerequisites only. No target execution, reachability check, permission or target proof.",
      "A later test resolves a fresh request. Process exit and mutation receipts do not verify a target; fuzzers alone cannot verify a run. CLI test invalidates an existing workspace slot even without retention.",
    ],
    dependencies,
    agents,
    nextActions,
  };
}

/** Do not expose receipt subjects, reuse a prior decision or supersede a lock.
 * Conservatively stop mutation on any known doubt, even on a partial scan. */
async function storeChecks(context: RunContext, required: boolean): Promise<Dependency[]> {
  const { data } = await checkReceiptStore(context, false);
  const checks: Dependency[] = [];
  if (Array.isArray(data?.receipts) && data.receipts.length) {
    checks.push(
      reason(
        "receipt_in_doubt",
        "blocked",
        "Stop. Inspect the configured store and post-state with the operator; never retry or supersede an uncertain act.",
        required,
      ),
    );
  }
  if (data?.complete === false)
    checks.push(
      reason(
        "receipt_scan_incomplete",
        "unknown",
        "Stop and inspect store permissions, symlinks and receipt JSON. Do not retry.",
        required,
      ),
    );
  if (data?.ephemeralDetected && !data.ephemeralAccepted)
    checks.push(
      reason(
        "receipt_ephemeral",
        "blocked",
        "Confirm store durability with the operator; do not bypass the receipt policy.",
        required,
      ),
    );
  return checks.length
    ? checks
    : [
        reason(
          "receipt_scan_clear",
          "ready",
          "No unresolved receipts observed; writability and future state not proven.",
          required,
        ),
      ];
}

function optionsChecks(agent: Agent, web: string | undefined, tool?: Dependency): Dependency[] {
  try {
    if (agent.type !== "surf" && agent.duration !== undefined) {
      const duration = parseDurationToMs(agent.duration, 0);
      if (agent.type === "cli-tester") {
        if (duration <= 0 || !Number.isSafeInteger(duration) || duration > 2147483647)
          throw Error();
      } else {
        checkBombadilDuration(
          duration,
          tool?.dialect === "0.8.1",
          agent.type === "bombadil" && !!agent.bombadil?.reproduceTrace,
        );
      }
    }
  } catch {
    return [
      reason(
        "duration_invalid",
        "blocked",
        "Use a bounded positive duration (at least 1s for Bombadil 0.8.1 exploration).",
      ),
    ];
  }
  const options = agent.bombadil;
  if (agent.type === "bombadil" && options && web) {
    try {
      checkWebOptions(web, { ...options, reproduceTracePath: options.reproduceTrace });
      // Never allocate the default trace. The explicit-path branch checks exclusive creation only.
      if (options.outputPath !== undefined && tool?.dialect === "0.8.1")
        outputFile(options.outputPath);
      if (options.reproduceTrace && !statSync(options.reproduceTrace).isFile()) throw Error();
    } catch {
      return [
        reason(
          "bombadil_options_invalid",
          "blocked",
          "Check Bombadil command options, replay input and unused trace destination.",
        ),
      ];
    }
  }
  return [];
}

function targetFor(agent: Agent): AgentAssessment["target"] {
  switch (agent.type) {
    case "api-fuzzer":
      return "targets.api";
    case "terminal-fuzzer":
      return agent.terminal?.command ? "terminal.command" : "targets.cli";
    case "cli-tester":
      return "targets.cli";
    default:
      return "targets.web";
  }
}

function suiteChecks(config: ParsedTestCapabilitiesConfig, override?: string): Dependency[] {
  const checks: Dependency[] = [];
  try {
    assertMeaningfulTestTargetOverride(override, config);
    // test ignores a CLI override with no consumer. Never suggest the intended
    // target was checked when terminal.command would still run instead.
    if (
      override !== undefined &&
      (!override ||
        (!URL.canParse(override) &&
          !Object.values(config.agents ?? {}).some(
            (a) => a.enabled && targetFor(a) === "targets.cli",
          )))
    )
      throw new Error("Unused CLI override");
  } catch {
    checks.push(
      reason(
        "target_unused",
        "blocked",
        "Remove the override or select a matching consumer. terminal.command takes precedence over targets.cli.",
      ),
    );
  }
  try {
    validateCapabilityContract(config);
  } catch (error) {
    const code = errorCode(error);
    const detail =
      code === "unsupported_intelligence"
        ? "Disable unsupported intelligence features (prediction, selfHealing, collective)."
        : code === "unsupported_config_section"
          ? "Remove unsupported chaos settings."
          : code === "unsupported_agent_type"
            ? "Check the unsupported agent rows. Config parsing is not runtime support."
            : "Enable at least one implemented agent and supply its required targets.";

    checks.push(reason("suite_unsupported", "blocked", detail));
  }
  if (config.quantum?.enabled) {
    checks.push(webTarget(config.targets.web));
    try {
      parseDurationToMs(config.quantum.timeout, 60_000);
    } catch {
      checks.push(reason("duration_invalid", "blocked", "Correct quantum.timeout."));
    }
  }
  return checks;
}

export async function inspectTest(
  input: DoctorOperationInput,
  context: RunContext,
  checks: DoctorCheck[],
): Promise<TestPreflight> {
  if (input.for !== "test")
    return report(null, [reason("intent_unsupported", "blocked", "Only --for test is supported.")]);
  if (!input.config)
    return report("test", [
      reason("config_required", "blocked", "Supply --config FILE for the intended test."),
    ]);
  const snapshot = takeDoctorSnapshot(context.config);
  if (
    !snapshot ||
    context.operationId !== "doctor" ||
    context.config.configInspection?.argument !== input.config ||
    context.receiptStore.dir !== context.config.receipts.dir
  ) {
    return report("test", [
      reason(
        "config_invalid",
        "blocked",
        "Check the config file, schema and matching fresh doctor context.",
      ),
    ]);
  }
  const config = TestCapabilitiesConfigSchema.parse(applyTargetOverride(snapshot, input.target));
  return assessTestConfig(config, context, checks, input.target);
}

/** A plan supplies a collector for static executable identities. Never probe in that mode. */
export async function assessTestConfig(
  config: ParsedTestCapabilitiesConfig,
  context: RunContext,
  checks: DoctorCheck[],
  override?: string,
  planTargets?: Set<string>,
): Promise<TestPreflight> {
  const probe = planTargets === undefined;
  const dependencies = suiteChecks(config, override);
  if (!probe && config.quantum?.enabled)
    dependencies.push(
      reason(
        "quantum_parked",
        "blocked",
        "Parked simulation cannot test the web target. Do not silently drop it.",
      ),
    );
  if (checks.some((c) => c.required && c.status === "fail"))
    dependencies.push(
      reason("package_unhealthy", "blocked", "Resolve required package and Node checks."),
    );
  const effect = testEffectForConfig(config);
  const entries = Object.entries(config.agents ?? {}).filter(([, agent]) => agent.enabled);
  const targets = new Set<string>();
  const agents: AgentAssessment[] = entries.map(([name, agent]) => {
    const target = targetFor(agent);
    const supported = ORCHESTRATOR_CAPABILITY_MATRIX.agents[agent.type] === "implemented";
    const overridden =
      !!override && target === (URL.canParse(override) ? "targets.web" : "targets.cli");
    const dep = !supported
      ? reason(
          "agent_unsupported",
          "blocked",
          "Choose an implemented agent; config support does not imply execution support.",
        )
      : target === "targets.web"
        ? webTarget(config.targets.web)
        : cliTarget(agent, config.targets.cli, targets, planTargets);
    return {
      name,
      type: agent.type,
      target,
      overridden,
      status: dep.status,
      effect: supported ? { ...AGENT_EFFECTS[agent.type] } : null,
      dependencies: [dep],
    };
  });

  // Resolve every requested CLI first. Probe each selected tool at most once per invocation.
  const needsBombadil = agents.some((a) => a.type === "terminal-fuzzer" || a.type === "bombadil");
  const needsSurf = agents.some((a) => a.type === "surf");
  const store = await storeChecks(context, needsBombadil);
  const bombadil =
    probe || needsBombadil ? await bombadilProbe(targets, needsBombadil, probe) : undefined;
  const surf = probe || needsSurf ? surfProbe(targets, needsSurf, probe) : [];
  if (!needsBombadil) {
    if (bombadil) dependencies.push(bombadil);
    // Planning stops even a read-only proposal on doubt or incomplete inspection.
    for (const check of store) {
      if (!probe && check.code !== "receipt_ephemeral") check.required = true;
      dependencies.push(check);
    }
  }
  if (probe && !needsSurf) dependencies.push(...surf);
  for (const [i, [, agent]] of entries.entries()) {
    const row = agents[i];
    if (!row.effect) continue;
    const deps = row.dependencies;
    if (!probe && row.target === "targets.web" && row.status !== "blocked")
      deps.push(
        reason(
          "web_unprobed",
          "unknown",
          "Confirm target scope and access separately. No web request or browser check.",
        ),
      );
    deps.push(...optionsChecks(agent, config.targets.web, bombadil));
    if (agent.type === "surf") deps.push(...surf, ...accessibility(agent));
    if (row.effect.effect === "mutating" && bombadil) deps.push(bombadil, ...store);
    const origin =
      agent.type === "bombadil" && config.targets.web && webOriginOf(config.targets.web);
    if (origin)
      deps.push(
        context.config.mutation.allowOrigins.includes(origin)
          ? reason("origin_listed", "ready", "Origin listed by policy; not permission.")
          : reason(
              "origin_not_allowed",
              "blocked",
              "Ask the owner about the exact origin; do not change mutation.allowOrigins yourself.",
            ),
      );
    row.status = aggregate(deps);
  }
  return report("test", dependencies, agents, effect);
}
