import { isDeepStrictEqual } from "node:util";
import type { ParsedTestCapabilitiesConfig, TestCapabilitiesConfig } from "../../config.js";
import { type EffectDeclaration, resolveEffectDeclaration, worstEffect } from "../../effects.js";
import { createRunContext, type RunContext, resolveRunConfig } from "../../run-context.js";
import { FrameworkError } from "../../runtime-contract.js";
import { AGENT_EFFECTS } from "./agent-findings.js";

/** Only freshly parsed request data, never caller input, shared declarations or journals. */
export function freezeSnapshot<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) freezeSnapshot(child);
  return value;
}

/** Classify exactly the enabled agents. Don't hand out or freeze a shared declaration. */
export function testEffectForConfig(config: TestCapabilitiesConfig): EffectDeclaration {
  const enabled = Object.values(config.agents ?? {})
    .filter((agent) => agent.enabled !== false)
    .map((agent) => AGENT_EFFECTS[agent.type]);
  const effect =
    enabled.length === 0
      ? { effect: "read_only", reason: "no enabled agent declares an effect" }
      : worstEffect(enabled);
  return resolveEffectDeclaration({ ...effect }, "operation 'test'");
}

export interface BoundTestRequest<T> {
  readonly operationId: "test";
  readonly input: T;
  readonly config: ParsedTestCapabilitiesConfig;
  readonly effect: EffectDeclaration;
  readonly context: RunContext;
}

export interface TestRunOptions {
  context?: RunContext;
  supersedeReceiptId?: string;
  /** Trusted adapter only. Synchronous, after binding and before any agent runs. */
  onTestBound?: (runId: string, receiptsDir: string) => void;
}

/** A supplied run may contribute identity and its ledger, never a different policy. */
export function bindTestRequest<T extends object>(
  config: ParsedTestCapabilitiesConfig,
  input: T,
  { context, supersedeReceiptId, onTestBound }: TestRunOptions,
): BoundTestRequest<T> {
  const effect = testEffectForConfig(config);
  const request = freezeSnapshot({
    input,
    config,
    effect,
    operationId: "test" as const,
    supersedeReceiptId,
  });
  const run = context ?? createRunContext(request);
  if (
    (context &&
      (run.operationId !== request.operationId ||
        !isDeepStrictEqual(run.effect, effect) ||
        !isDeepStrictEqual(run.config, resolveRunConfig(request)) ||
        run.receiptStore.dir !== run.config.receipts.dir)) ||
    !run.ledger.tryBindInvocation(run)
  ) {
    throw new FrameworkError(
      "config_invalid",
      "The supplied run is in use or does not match the current test request. Start a new run with this config.",
    );
  }
  onTestBound?.(run.runId, run.receiptStore.dir);
  return Object.freeze({ ...request, context: run });
}
