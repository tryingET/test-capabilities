import { CHALLENGE_VERSION, challenge, guidance, limits } from "./challenge.js";
import { specSchema } from "./challenge-spec.js";
import { assessInputs, compareVerified } from "./contrast.js";
import { FrameworkError } from "./runtime-contract.js";
import { digest } from "./witness.js";
import { readLeaf, readWitness } from "./witness-reader.js";

type Side = "before" | "candidate";
function refusal(code: string, reason: string, side: Side | "spec" | null = null) {
  return new FrameworkError(
    code,
    `${side ? `${side}: ` : ""}${reason} read_only. No assessment or permission. ${guidance.instruction}`,
    {
      schemaVersion: CHALLENGE_VERSION,
      kind: "refusal",
      side,
      effect: "read_only",
      authorization: "not_granted",
      evidence: null,
      limits,
      nextStep: guidance,
    },
  );
}
export function challengeUsage() {
  return refusal(
    "challenge_usage",
    "Use challenge SPEC --against FILE --candidate FILE [--json]. One to eight files per side in pin order.",
  );
}
function readSpec(file: string) {
  let bytes: Buffer;
  try {
    bytes = readLeaf(file);
  } catch {
    throw refusal(
      "challenge_file",
      "Need one stable regular local leaf, no links, at most 16 KiB.",
      "spec",
    );
  }
  const invalid = () =>
    refusal(
      "challenge_spec",
      "Expected testcapabilities.challenge-spec.v1 data only, unique supported assertions and ordered pins. No escapes or duplicate keys.",
      "spec",
    );
  const text = bytes.toString("utf8");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid();
  }
  const parsed = specSchema.safeParse(value);
  // Every valid string is ASCII without whitespace. Compare the original key order
  // after checking the closed shape to catch shadowed keys and alternate encodings.
  if (!parsed.success || text.replace(/[ \t\r\n]/g, "") !== JSON.stringify(value)) throw invalid();
  return { spec: parsed.data, specSha256: digest(bytes) };
}

export function readChallenge(file: string, options: { against?: string[]; candidate?: string[] }) {
  const { against = [], candidate = [] } = options;
  if (!against.length || !candidate.length || against.length > 8 || candidate.length > 8)
    throw challengeUsage();
  const { spec, specSha256 } = readSpec(file);
  if (against.length !== spec.before.length || candidate.length !== spec.candidate.length)
    throw challengeUsage();
  function read(side: Side, files: string[]) {
    return files.map((name, i) => {
      try {
        return readWitness("verify", name, spec[side][i]);
      } catch (error) {
        if (!(error instanceof FrameworkError)) throw error;
        throw refusal(error.code, "Check original witness, file SHA-256 and run ID.", side);
      }
    });
  }
  const inputs = assessInputs(read("before", against), read("candidate", candidate));
  return challenge(spec, specSha256, compareVerified(inputs));
}
