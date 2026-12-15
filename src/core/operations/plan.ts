import { z } from "zod";
import { inspectProject } from "../inspect.js";
import { FrameworkError } from "../runtime-contract.js";
import type { TestPreflight } from "./doctor-test.js";
import { type Dependency, reason } from "./doctor-test-probes.js";
import { PLAN_SCHEMA_VERSION, snapshot } from "./plan-snapshot.js";
export { PLAN_SCHEMA_VERSION };
const inputSchema = z
  .object({ directory: z.string().optional(), config: z.string().optional() })
  .strict();
const boundary = {
  schemaVersion: PLAN_SCHEMA_VERSION,
  effect: "read_only",
  authorization: "not_granted",
  targetEvidence: "not_checked",
  limitations: [
    "Static planning only. No tool probe, target action, installation, permission or proof.",
    "Stop on doubt. Never retry an uncertain act. A receipt or exit code alone is not target evidence.",
  ],
} as const;

const expectations = {
  "cli-tester": [
    "execute_exact_command_with_help",
    "Classified --help payload against the configured expectation, or a finding.",
  ],
  surf: ["open_owned_browser_tab", "Page observations and channel availability or a refusal."],
  bombadil: [
    "mutate_allowed_web_origin",
    "Bounded exploration findings or trace; cannot verify a run alone.",
  ],
  "terminal-fuzzer": [
    "mutate_terminal_target",
    "Bounded terminal findings or trace; cannot verify a run alone.",
  ],
  "api-fuzzer": ["unsupported", "No evidence available; agent not implemented."],
} as const;

function describeAgent(row: TestPreflight["agents"][number], index: number) {
  const [permission, expectedEvidence] = expectations[row.type];
  // Stable position among enabled rows, not a user-controlled name, URL or command.
  const { type, target, status, effect, dependencies } = row;
  return {
    id: `agent_${index + 1}`,
    type,
    target,
    status,
    effect,
    dependencies,
    permission,
    expectedEvidence,
  };
}

function steps(configured: boolean, valid: boolean, ready: boolean) {
  const checks = [
    {
      id: configured ? "read_config" : "inspect_project",
      dependsOn: [] as string[],
      instruction: configured
        ? "Check the explicit file. Never substitute a different suite."
        : "Inspect bounded local hints. Confirm the intended surface and provide a trusted --config file.",
    },
  ];
  if (valid)
    checks.push({
      id: "check_dependencies",
      dependsOn: ["read_config"],
      instruction: "Check all enabled agents, package and receipt state. Stop on any required gap.",
    });
  if (ready)
    checks.push(
      {
        id: "confirm_authorization",
        dependsOn: ["check_dependencies"],
        instruction:
          "Stop for separate authorization of every target, argument, effect and evidence disclosure. CLI test invalidates an existing workspace slot; retaining a new result is opt-in only.",
      },
      {
        id: "recheck_test",
        dependsOn: ["confirm_authorization"],
        instruction:
          "Only after authorization: recheck the same suite before test. Enabled agents run concurrently, never a fallback subset.",
      },
      {
        id: "assess_evidence",
        dependsOn: ["recheck_test"],
        instruction:
          "Check runId, declared effect, outcomes, findings and summary.determination; stop on uncertainty.",
      },
    );
  return checks;
}

/** Project hints never select a config. A plan for a file is all-or-nothing;
 * neither an optional tool nor a guessed target can expand the proposed suite. */
export async function planTest(input: z.input<typeof inputSchema> = {}) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success || (parsed.data.directory !== undefined && parsed.data.config !== undefined))
    throw new FrameworkError("unsupported_option", "Use plan [directory] OR plan --config FILE.");
  const { directory, config } = parsed.data;
  const project = config === undefined ? inspectProject(directory) : null;
  const current = config === undefined ? undefined : await snapshot(config).catch(() => undefined);
  const diagnosis = current?.diagnosis;
  const dependencies: Dependency[] = diagnosis?.dependencies ?? [];
  const suggestions = [{ id: "compare_support", argv: ["capabilities", "--json"] }];
  if (project) {
    if (project.status === "ambiguous")
      dependencies.push(
        reason(
          "project_ambiguous",
          "blocked",
          "Resolve competing signals manually; no surface selected.",
        ),
      );
    dependencies.push(
      reason(
        "config_required",
        "blocked",
        "Supply a trusted --config file. Even a single hint is not a selection.",
      ),
    );
    if (project.executableCandidates.length)
      suggestions.push({ id: "inspect_template_help", argv: ["init", "--help"] });
    if (project.webEntrypoints.length)
      suggestions.push({ id: "inspect_browser_help", argv: ["surf", "--help"] });
  } else if (!current) {
    dependencies.push(
      reason("config_invalid", "blocked", "Check the file, schema and local access. No fallback."),
    );
  }
  const agents = diagnosis?.agents.map(describeAgent) ?? [];
  const reasons = [...dependencies, ...agents.flatMap((agent) => agent.dependencies)]
    .filter((d) => d.required && d.status !== "ready")
    .map((d) => d.code);
  const status = diagnosis?.status ?? "blocked";
  const candidate =
    current && status === "ready"
      ? ({
          id: "test",
          kind: "conditional",
          requiresAuthorization: true,
          argv: ["test", `--config=${config}`, `--expect-plan=${current.fingerprint}`, "--json"],
        } as const)
      : null;
  return {
    ...boundary,
    limitations: [...boundary.limitations],
    mode: project ? ("project" as const) : ("config" as const),
    status,
    project: project
      ? { status: project.status, ambiguity: project.ambiguity, gaps: project.gaps }
      : null,
    checks: steps(!project, !!current, !!candidate),
    dependencies,
    testEffect: diagnosis?.effect ?? null,
    agents,
    stopReasons: [...new Set([...reasons, "authorization_required"])],
    suggestions,
    candidate,
  };
}

export type TestPlan = Awaited<ReturnType<typeof planTest>>;

export function planText(plan: TestPlan) {
  const lines = [
    `Plan: ${plan.status} (static, read_only). Authorization: ${plan.authorization}.`,
    ...plan.limitations,
  ];
  if (plan.project)
    lines.push(
      `Project: ${plan.project.status}. ${[...plan.project.ambiguity, ...plan.project.gaps].join(", ")}`,
    );
  for (const [i, step] of plan.checks.entries())
    lines.push(`${i + 1}. ${step.id}: ${step.instruction}`);
  if (plan.testEffect)
    lines.push(`Proposed test: ${plan.testEffect.effect} — ${plan.testEffect.reason}`);
  const describe = (d: Dependency) =>
    `  ${d.code} (${d.required ? d.status : "optional"}): ${d.detail}`;
  lines.push(...plan.dependencies.map(describe));
  for (const row of plan.agents) {
    lines.push(
      `${row.id} ${row.type} on ${row.target}: ${row.effect?.effect ?? "unsupported"}; permission: ${row.permission}`,
      `  Expected: ${row.expectedEvidence}`,
      ...row.dependencies.map(describe),
    );
  }
  lines.push(
    `Suggestions only: ${plan.suggestions.map((s) => s.id).join(", ")}`,
    `STOP: ${plan.stopReasons.join(", ")}`,
    plan.candidate
      ? "Conditional test only. See --json for guarded argv; never join into a shell command."
      : "No test candidate.",
  );
  return lines.join("\n");
}
