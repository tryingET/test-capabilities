import fs from "node:fs";
import {
  byteLimit,
  decodeWitness,
  digest,
  gaps,
  hash,
  nextStep,
  refusal,
  uuid,
  WITNESS_REPORT_VERSION,
} from "./witness.js";

export function witnessUsage() {
  return refusal(
    "witness_usage",
    "Use witness inspect FILE or witness verify FILE --run-id UUID --sha256 HEX [--json].",
  );
}

// A flat inbox: no directory traversal, URI, manifest, archive, external reference or tool.
// Compare the named entry with the opened descriptor; do not follow even a swapped final link.
export function readLeaf(file: string) {
  const unsafe = () =>
    refusal(
      "witness_file",
      "Need one stable local regular file, safe leaf name, no links, at most 16 KiB.",
    );
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  if (!O_NOFOLLOW || !O_NONBLOCK || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(file))
    throw unsafe();
  try {
    const entry = fs.lstatSync(file, { bigint: true });
    if (!entry.isFile() || entry.nlink !== 1n || !entry.size || entry.size > byteLimit)
      throw unsafe();
    const stable = (stat: fs.BigIntStats) =>
      stat.dev === entry.dev &&
      stat.ino === entry.ino &&
      stat.ctimeNs === entry.ctimeNs &&
      stat.size === entry.size &&
      stat.nlink === 1n &&
      stat.isFile();
    const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    try {
      if (!stable(fs.fstatSync(fd, { bigint: true }))) throw unsafe();
      const bytes = Buffer.alloc(Number(entry.size) + 1);
      if (
        fs.readSync(fd, bytes) !== bytes.length - 1 ||
        !stable(fs.fstatSync(fd, { bigint: true })) ||
        !stable(fs.lstatSync(file, { bigint: true }))
      )
        throw unsafe();
      return bytes.subarray(0, -1);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    throw unsafe();
  }
}

export function readWitness(
  mode: string,
  file: string,
  options: { runId?: string; sha256?: string },
) {
  const { runId, sha256 } = options;
  if (
    mode === "inspect"
      ? runId !== undefined || sha256 !== undefined
      : mode !== "verify" || !uuid.safeParse(runId).success || !hash.safeParse(sha256).success
  )
    throw witnessUsage();
  const bytes = readLeaf(file);
  const witness = decodeWitness(bytes);
  const fileSha256 = digest(bytes);
  if (mode === "verify" && (runId !== witness.scope.runId || sha256 !== fileSha256))
    throw refusal("witness_identity", "Independent run and file pins did not both match.");
  const { scope, sample, limits } = witness;
  return {
    schemaVersion: WITNESS_REPORT_VERSION,
    mode,
    effect: "read_only",
    authorization: "not_granted",
    integrity: "internally_consistent",
    pins: mode === "verify" ? "matched_supplied" : "not_checked",
    attribution: "declared_not_authenticated",
    behavioralProof: "not_established",
    freshness: "historical",
    fileSha256,
    witness,
    reach: sample.action === "delivered" ? "observed_delivery" : "not_established",
    missing: gaps(sample),
    references: {
      action: "/sample/action",
      exceptions: "/sample/errors",
      before: "/sample/before",
      after: "/sample/after",
      effects: scope.anchors.map((_, i) => ({
        role: i === 0 ? "requested" : "companion",
        identity: `/scope/anchors/${i}`,
        before: `/sample/before/effects/${i}`,
        after: `/sample/after/effects/${i}`,
      })),
    },
    limits,
    nextStep: {
      ...nextStep,
      instruction: `${mode === "inspect" ? "Verify against independent trusted pins, never this report." : "Check pin source and declared scope independently."} ${nextStep.instruction}`,
    },
  } as const;
}

export function witnessText(report: ReturnType<typeof readWitness>) {
  const { witness, references, missing } = report;
  const { scope, sample } = witness;
  return [
    `${report.schemaVersion} ${report.mode}: ${report.integrity}; pins=${report.pins}; ${report.effect}; authorization=${report.authorization}`,
    `Historical ${scope.runId} sha256=${report.fileSha256} ${scope.startedAt} to ${witness.finishedAt}`,
    `${report.attribution}: ${JSON.stringify(scope.declared)}`,
    `${scope.stimulus}; ${scope.identity} ${scope.button}`,
    `${references.action}: ${sample.action} at ${sample.clickMs ?? "unknown"} ms; reach=${report.reach}; ${scope.sensors} (${sample.elapsedMs} ms)`,
    `${references.exceptions}: ${JSON.stringify(sample.errors)}`,
    `${references.before}: ${JSON.stringify(sample.before)}`,
    `${references.after}: ${JSON.stringify(sample.after)}`,
    ...references.effects.map(
      (ref, i) =>
        `${ref.role} ${scope.anchors[i]}: ${ref.before} ${sample.before.effects[i]} -> ${ref.after} ${sample.after.effects[i]}`,
    ),
    `Gaps: ${missing.join(", ") || "none flagged within scope"}`,
    report.limits,
    report.nextStep.instruction,
  ].join("\n");
}
