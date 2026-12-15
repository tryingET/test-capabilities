import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import path from "node:path";
import { createRunContext } from "../run-context.js";
import { FrameworkError } from "../runtime-contract.js";
import { readConfigSnapshot } from "./config-load-core.js";
import { packageChecks } from "./doctor-operation.js";
import { assessTestConfig } from "./doctor-test.js";
import { testEffectForConfig } from "./test/request.js";
import type { TestOperationInput } from "./types.js";

export const PLAN_SCHEMA_VERSION = "testcapabilities.plan.v1";
/** One fresh read, never a saved plan or cached doctor result. A test context gives
 * the exact same receipt base and policy as execution; it creates no store. */
export async function snapshot(file: string) {
  if (!file.trim() || /[\0\r\n]/.test(file) || !statSync(path.resolve(file)).isFile())
    throw new Error("Expected a regular config file");
  const { config, configText } = readConfigSnapshot(file);
  const context = createRunContext({
    operationId: "test",
    input: { config: file },
    config,
    effect: testEffectForConfig(config),
  });
  const targets = new Set<string>();
  const diagnosis = await assessTestConfig(config, context, packageChecks(), undefined, targets);
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([PLAN_SCHEMA_VERSION, process.cwd(), configText, context.config, ...targets]),
    )
    .digest("hex");
  return { config, context, diagnosis, fingerprint };
}

/** An additional refusal condition, never a grant. The caller must execute this
 * exact snapshot, not load the file again after checking it. */
export async function recheckPlan(input: TestOperationInput & { config: string }) {
  const current = await snapshot(input.config).catch(() => undefined);
  if (!current || current.diagnosis.status !== "ready" || current.fingerprint !== input.expectPlan)
    throw new FrameworkError(
      "plan_mismatch",
      "Stop. Plan inputs or prerequisites no longer match. Inspect before considering a new plan.",
    );
  return { config: current.config, context: current.context };
}
