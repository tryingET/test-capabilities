import { z } from "zod";
import type { TestCapabilitiesConfig } from "../config.js";
import { countOutcomeBases, countOutcomeClasses } from "../determination.js";
import type { EffectDeclaration } from "../effects.js";
import type { TestResult } from "../orchestrator.js";
import { TestCapabilitiesOrchestrator } from "../orchestrator.js";
import type { RunContext } from "../run-context.js";
import { finalizeEnvelope } from "../run-context.js";
import { FrameworkError } from "../runtime-contract.js";
import {
  applyQuickMode,
  applyTargetOverride,
  assertMeaningfulTestTargetOverride,
  loadConfig,
} from "./config-overrides.js";
import { recheckPlan } from "./plan-snapshot.js";
import { assertSupportedTestOptions } from "./support.js";
import { type TestRunOptions, testEffectForConfig } from "./test/request.js";
import type {
  OperationDefinition,
  TestOperationInput,
  TestOperationResultEnvelope,
  TestOperationSummary,
} from "./types.js";

export const TestOperationInputSchema = z
  .object({
    json: z.boolean().optional().default(false),
    target: z.string().optional(),
    config: z.string().default("test-capabilities.yaml"),
    autonomous: z.boolean().optional().default(false),
    selfHeal: z.boolean().optional().default(false),
    predict: z.boolean().optional().default(false),
    expectPlan: z.string().optional(),
    quick: z.boolean().optional().default(false),
    failThreshold: z.string().optional(),
    uploadArtifacts: z.boolean().optional().default(false),
    report: z.string().optional(),
  })
  .transform((input) => {
    assertSupportedTestOptions(input);
    return input;
  });

type NormalizedTestOperationInput = z.output<typeof TestOperationInputSchema>;

/** Each call (including a standalone effect query) reads the file independently, exactly once. */
function effectiveTestConfig(input: {
  config: string;
  target?: string;
  quick: boolean;
}): TestCapabilitiesConfig {
  const config = applyTargetOverride(loadConfig(input.config), input.target);
  return input.quick ? applyQuickMode(config) : config;
}

/**
 * `test` resolves to the worst class of the agents it will actually enable (mutation-safety
 * packet, "Declaration points"): a suite of cli-tester and surf agents is read-only, and one
 * enabled bombadil or terminal-fuzzer agent makes the whole run mutating, with that agent's
 * reason carried into the envelope.
 */
export function testOperationEffect(input: {
  config: string;
  target?: string;
  quick: boolean;
}): EffectDeclaration {
  return testEffectForConfig(effectiveTestConfig(input));
}

function summarizeTestResult(result: TestResult): TestOperationSummary {
  const outcomes = result.outcomes;
  return {
    // `pass` is `determination.value === "verified"` and nothing else: a run that produced no
    // evidence either way is not a pass (operator decision D3).
    health: result.passed ? "pass" : "fail",
    determination: result.determination,
    findings: result.findings.length,
    coverage: result.coverage,
    outcomes: countOutcomeClasses(outcomes),
    bases: countOutcomeBases(outcomes),
    predictions: result.predictions?.length ?? 0,
    quantumUniverses: result.quantumInsights?.universesSimulated,
  };
}

/** The file-backed entry uses the same run binding as the in-memory suite. */
class TestOperationSuite extends TestCapabilitiesOrchestrator {
  async execute(
    input: NormalizedTestOperationInput,
    options: TestRunOptions,
  ): Promise<TestOperationResultEnvelope> {
    const { request, result } = await this.runRequest(input, options);
    return finalizeEnvelope(
      {
        operationId: request.operationId,
        mode: request.input.quick ? "quick" : ("standard" as "quick" | "standard"),
        input: request.input,
        effectiveConfig: request.config,
        summary: summarizeTestResult(result),
        result,
      },
      request.context,
      request.effect,
    );
  }
}

/** Kernel entry for both CLI and library calls. No prepared request escapes to a later call. */
export async function runTestOperation(
  rawInput: unknown,
  options: TestRunOptions = {},
): Promise<TestOperationResultEnvelope> {
  const input = TestOperationInputSchema.parse(rawInput);
  if (input.expectPlan !== undefined) {
    if (
      input.quick ||
      input.target !== undefined ||
      options.supersedeReceiptId !== undefined ||
      options.context
    )
      throw new FrameworkError(
        "plan_mismatch",
        "A guarded test requires a fresh run without overrides.",
      );
    const { config, context } = await recheckPlan(input);
    return new TestOperationSuite(config).execute(input, {
      context,
      onTestBound: options.onTestBound,
    });
  }
  const config = effectiveTestConfig(input);
  assertMeaningfulTestTargetOverride(input.target, config);
  return new TestOperationSuite(config).execute(input, options);
}

export const TEST_OPERATION = {
  id: "test",
  effect: testOperationEffect,
  route: { command: "test" },
  description: "Run the capability-backed orchestrator path",
  inputSchema: TestOperationInputSchema,
  execute: executeTestOperation,
} satisfies OperationDefinition<NormalizedTestOperationInput, TestOperationResultEnvelope>;

export async function executeTestOperation(
  input: TestOperationInput,
  context?: RunContext,
): Promise<TestOperationResultEnvelope> {
  return runTestOperation(input, { context });
}
