import { assessInputs, boundary, CONTRAST_VERSION, compareVerified, guidance } from "./contrast.js";
import { FrameworkError } from "./runtime-contract.js";
import { readWitness } from "./witness-reader.js";

export interface ContrastOptions {
  before: string[];
  beforeRunId: string[];
  beforeSha256: string[];
  after: string[];
  afterRunId: string[];
  afterSha256: string[];
}
function refusal(code: string, reason: string, side: "before" | "after" | null) {
  return new FrameworkError(
    code,
    `${side ? `${side}: ` : ""}${reason} read_only. No comparison or permission. ${guidance.instruction}`,
    {
      schemaVersion: CONTRAST_VERSION,
      kind: "refusal",
      side,
      effect: "read_only",
      authorization: "not_granted",
      evidence: null,
      limits: boundary,
      nextStep: guidance,
    },
  );
}
export function contrastUsage() {
  return refusal(
    "contrast_usage",
    "Use contrast --before FILE --after FILE --before-run-id UUID --before-sha256 HEX --after-run-id UUID --after-sha256 HEX [--json]. One to eight pinned files per side.",
    null,
  );
}

// Only preflight may inspect unpinned files. Even one supplied pin forces full
// verification of both groups; never recover from a refusal via inspection.
export function assessContrast(input: Partial<ContrastOptions>, allowInspection: boolean) {
  const options = {
    before: [],
    beforeRunId: [],
    beforeSha256: [],
    after: [],
    afterRunId: [],
    afterSha256: [],
    ...input,
  };
  const groups = ["before", "after"] as const;
  const inspect =
    allowInspection &&
    groups.every((side) => !options[`${side}RunId`].length && !options[`${side}Sha256`].length);
  for (const side of groups) {
    const count = options[side].length;
    const expected = inspect ? 0 : count;
    if (
      !count ||
      count > 8 ||
      options[`${side}RunId`].length !== expected ||
      options[`${side}Sha256`].length !== expected
    )
      throw contrastUsage();
  }
  function read(side: (typeof groups)[number]) {
    return options[side].map((file, i) => {
      try {
        return readWitness(inspect ? "inspect" : "verify", file, {
          runId: options[`${side}RunId`][i],
          sha256: options[`${side}Sha256`][i],
        });
      } catch (error) {
        if (!(error instanceof FrameworkError)) throw error;
        return fail(error.code, side);
      }
    });
  }
  return { inspectedOnly: inspect, inputs: assessInputs(read("before"), read("after")) };
}

export function readContrast(options: Partial<ContrastOptions>) {
  return compareVerified(assessContrast(options, false).inputs);
}
function fail(code: string, side: "before" | "after"): never {
  throw refusal(
    code,
    "Witness verification refused; check the original file and independent run ID and SHA-256.",
    side,
  );
}

type Report = ReturnType<typeof compareVerified>;
const summary = {
  DIFFERENT: "Observed changes only; check all rows, including what did not change.",
  NO_DIFFERENCE_SEEN: "No difference in these sampled dimensions only; not equivalence.",
  UNSTABLE: "Same-build observations disagree; no directional conclusion.",
  INCOMPARABLE: "Required checks failed. No behavioral comparison; gaps are not negative findings.",
};
export function contrastText(report: Report) {
  const { evidence, outcome } = report;
  const values = (series: Report["dimensions"][number]["before"]) =>
    series.map((v) => `${v.start} -> ${v.end}`).join(", ");
  return [
    `${outcome} | ${summary[outcome]}`,
    `${report.schemaVersion} ${report.effect}; authorization=${report.authorization}; ${report.freshness}; pins=${report.pins}; ${report.attribution}`,
    `All specimens declare one build (revision + artifact): ${report.sameBuild}. Samples before=${evidence.before.length}, after=${evidence.after.length}. No stability guarantee.`,
    "Pointers apply to both sides, in evidence order. Arrows: initial -> final, or separate pre-click and post-click counts. Requested = anchor 0; companions follow in order.",
    ...report.dimensions.map(
      (d) =>
        `${d.name} ${d.comparison}: before [${values(d.before)}] | after [${values(d.after)}] (${d.startPointer}, ${d.endPointer})`,
    ),
    ...report.checks.map((c) => `${c.aspect}: ${c.reason} (${c.locators.join(", ")})`),
    ...(["before", "after"] as const).flatMap((side) =>
      evidence[side].flatMap(({ fileSha256, missing, reach, witness }, i) => {
        const { scope, sample } = witness;
        return [
          `${side}[${i}] ${scope.runId} sha256=${fileSha256} ${scope.startedAt} to ${witness.finishedAt}`,
          `/scope/declared ${JSON.stringify(scope.declared)}`,
          `${scope.stimulus}; ${scope.identity} ${scope.button}; ${scope.effects}: ${scope.anchors.join(", ")}`,
          `${scope.sensors}; /sample/action ${sample.action} at ${sample.clickMs ?? "unknown"} ms of ${sample.elapsedMs} ms; reach=${reach}`,
          `/sample/before ${JSON.stringify(sample.before)} /sample/after ${JSON.stringify(sample.after)} /sample/errors ${JSON.stringify(sample.errors)}`,
          `Gaps: ${missing.join(", ") || "none flagged within scope"}`,
        ];
      }),
    ),
    report.limits,
    report.nextStep.instruction,
  ].join("\n");
}
