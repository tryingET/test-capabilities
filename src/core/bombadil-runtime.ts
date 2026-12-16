import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  type BombadilBinaryResolution,
  resolveBombadilBinaryResolution,
} from "./bombadil-provider.js";

export {
  type BombadilBinaryResolution,
  resolveBombadilBinary,
  resolveBombadilBinaryResolution,
} from "./bombadil-provider.js";

import type { Adapter, AdapterEffect, AdapterInvocation, AdapterStep } from "./adapter.js";
import { invokeAdapter } from "./adapter.js";
import {
  appendBombadilOptionArgs,
  type BombadilDialect,
  checkBombadilDuration,
  checkWebOptions,
  outputFile,
} from "./bombadil-arguments.js";
import { binaryEvidence, MAX_JSON_CHARS, replayDigest } from "./bombadil-binary-trace.js";
import { priorTrace, type TraceEvidence, traceEvidence } from "./bombadil-trace.js";
import type { ExpectDeclaration, RawResult, ResultOutcome } from "./result-classification.js";
import { classifyResult } from "./result-classification.js";
import { spawnStep } from "./spawn-step.js";

/** Bombadil is always run under an explicit budget; this is the floor when a caller omits one. */
const DEFAULT_BOMBADIL_TIMEOUT_MS = 10_000;

export type BombadilRunStatus =
  | "unverified_replay"
  | "completed"
  | "budget_exhausted"
  | "violation"
  | "runtime_error";

export type BombadilCommand = "test" | "test-external";

export interface BombadilTerminalRunOptions {
  command: string;
  args?: string[];
}

export interface BombadilRunOptions {
  command?: BombadilCommand;
  outputPath?: string;
  headers?: Record<string, string>;
  reproduceTracePath?: string;
  width?: number;
  height?: number;
  deviceScaleFactor?: number;
  instrumentJavaScript?: Array<"files" | "inline">;
  chromeGrantPermissions?: string[];
  headless?: boolean;
  noSandbox?: boolean;
  remoteDebugger?: string;
  createTarget?: boolean;
}

export interface BombadilRunInput {
  origin: string;
  durationMs: number;
  env?: NodeJS.ProcessEnv;
  options?: BombadilRunOptions;
}

interface BombadilAttempt extends Omit<TraceEvidence, "observed" | "checkbox"> {
  dialect?: BombadilDialect;
  diagnostic?:
    | "replay"
    | "runtime_error"
    | "watchdog"
    | "invalid_trace"
    | "exit_trace_mismatch"
    | "no_action";

  status: BombadilRunStatus;
  binaryPath: string;
  binaryProvider: BombadilBinaryResolution["provider"];
  resolutionNotes: string[];
  command: string[];
  durationMs: number;
  elapsedMs: number;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnFailed: boolean;
  /** Output or a fresh artifact consumes the attempt; neither proves a target observation. */
  ranEvidence: boolean;
  outcome: ResultOutcome;
}

export interface BombadilRunResult extends BombadilAttempt {
  origin: string;
  usedDefaultSpecification: boolean;
}

export interface BombadilAdapterProbe {
  binaryPath: string;
  provider: BombadilBinaryResolution["provider"];
  resolutionNotes: string[];
  /** synchronous resolution only; compatibility is checked asynchronously before action */
  versionProbed: false;
}

export interface BombadilTerminalRunInput {
  target: BombadilTerminalRunOptions;
  durationMs: number;
  env?: NodeJS.ProcessEnv;
}

export interface BombadilTerminalRunResult extends BombadilAttempt {
  targetCommand: string[];
}

function extractTracePath(output: string): string | undefined {
  const match = output.match(/storing trace in\s+(\S+)/i);
  return match?.[1];
}

function deriveBombadilStatus(input: {
  spawnFailed: boolean;
  ranEvidence: boolean;
  violationEvidence: boolean;
  timedOut: boolean;
  exitCode: number | null;
}): BombadilRunStatus {
  if (input.spawnFailed) {
    return "runtime_error";
  }
  if (!input.ranEvidence) {
    // Exit 0 with no trace and no output is not a passed run; it is no evidence of a run.
    return "runtime_error";
  }
  if (input.timedOut) {
    return "budget_exhausted";
  }
  if (input.exitCode === 0) {
    return "completed";
  }
  return input.violationEvidence ? "violation" : "runtime_error";
}

/** The Bombadil adapter: one resolution, one translation, one transport (review A7). */
export const bombadilAdapter: Adapter<BombadilBinaryResolution, BombadilAdapterProbe> = {
  id: "bombadil",

  resolve(env: NodeJS.ProcessEnv = process.env): BombadilBinaryResolution {
    return resolveBombadilBinaryResolution(env);
  },

  probe(resolution: BombadilBinaryResolution): BombadilAdapterProbe {
    return {
      binaryPath: resolution.binaryPath,
      provider: resolution.provider,
      resolutionNotes: resolution.resolutionNotes,
      versionProbed: false,
    };
  },

  translate(step: AdapterStep, resolution: BombadilBinaryResolution): AdapterInvocation {
    const args = [...(step.args ?? [])];
    return {
      source: "bombadil",
      command: resolution.binaryPath,
      args,
      maxOutputChars: step.command === "trace" ? MAX_JSON_CHARS : undefined,
      timeoutMs: step.timeoutMs ?? DEFAULT_BOMBADIL_TIMEOUT_MS,
      ...(step.env ? { env: step.env } : {}),
      display: [resolution.binaryPath, ...args],
    };
  },

  effects(step: AdapterStep): AdapterEffect {
    if (step.command === "--version" || step.command === "trace")
      return {
        effect: "read_only",
        reason: "Inspect Bombadil version or decode its trace without invoking a target.",
      };
    return {
      effect: "mutating",
      scope: "target",
      reason:
        step.command === "terminal"
          ? "bounded terminal fuzz against the configured command"
          : "bounded fuzz against the configured web origin",
    };
  },

  invoke(invocation: AdapterInvocation): Promise<RawResult> {
    return spawnStep({
      source: "bombadil",
      command: invocation.command,
      args: invocation.args,
      maxOutputChars: invocation.maxOutputChars,
      strictUtf8Stdout: invocation.args[0] === "trace",
      timeoutMs: invocation.timeoutMs,
      ...(invocation.env ? { env: invocation.env } : {}),
    });
  },

  normalize(raw: RawResult, declaration?: ExpectDeclaration): ResultOutcome {
    return classifyResult(raw, declaration);
  },
};

function invoke(
  resolution: BombadilBinaryResolution,
  env: NodeJS.ProcessEnv,
  command: string,
  args: string[],
  timeoutMs: number,
) {
  return invokeAdapter(
    { ...bombadilAdapter, resolve: () => resolution },
    { id: `bombadil.${command}`, command, args, timeoutMs, env },
    { env },
  );
}

const guidance =
  "Set TEST_CAPABILITIES_BOMBADIL_BIN to a trusted Bombadil 0.5.0 or 0.8.1 executable.";
export async function checkBombadilDialect(
  resolution: BombadilBinaryResolution,
  env: NodeJS.ProcessEnv,
): Promise<{ dialect: BombadilDialect } | { error: string }> {
  const { raw } = await invoke(resolution, env, "--version", ["--version"], 3000);
  if (raw.exitCode === 0 && !raw.signal && !raw.timedOut && !raw.spawnFailure && !raw.stderr) {
    const version = /^bombadil (0\.5\.0|0\.8\.1)\r?\n?$/.exec(raw.stdout)?.[1];
    if (version === "0.5.0" || version === "0.8.1") return { dialect: version };
  }
  const reason = raw.spawnFailure
    ? "could not start"
    : raw.timedOut
      ? "timed out"
      : "failed or unsupported";
  return { error: `Bombadil --version ${reason}. ${guidance}` };
}

type RunInput =
  | BombadilRunInput
  | { targetCommand: string[]; durationMs: number; env?: NodeJS.ProcessEnv };

function actionArguments(dialect: BombadilDialect, input: RunInput) {
  const modern = dialect === "0.8.1";
  const web = "origin" in input;
  const options = web ? (input.options ?? {}) : {};
  const replay = Boolean(options.reproduceTracePath);
  const command = web ? (options.command ?? "test") : "terminal";
  const args = web ? (modern ? ["browser", command] : [command]) : ["terminal", "test"];
  checkBombadilDuration(input.durationMs, modern, replay);
  if (web) checkWebOptions(input.origin, options);
  const outputPath = modern ? outputFile(options.outputPath, input.env) : options.outputPath;
  if (web) appendBombadilOptionArgs(args, { ...options, outputPath });
  else if (outputPath) args.push("--output-path", outputPath);
  if (!replay) {
    if (modern) args.push("--time-limit", `${Math.floor(input.durationMs / 1000)}s`);
    if (web || modern) args.push("--exit-on-violation");
  }
  if (!web) args.push("--", ...input.targetCommand);
  else {
    if (command === "test") {
      if (options.headless !== false) args.push("--headless");
      if (options.noSandbox) args.push("--no-sandbox");
    } else if (options.remoteDebugger) {
      args.push("--remote-debugger", options.remoteDebugger);
      if (options.createTarget) args.push("--create-target");
    }
    args.push(input.origin);
  }
  // Native exploration ends first. Allow bounded startup and trace flush outside it.
  const timeoutMs = input.durationMs + (modern && !replay ? 5000 : 0);
  return { command, args, timeoutMs, outputPath, replay };
}

// Probe and decoder output never settle the mutation receipt. Only the single action
// and fresh artifact can do so. Use exactly the provider selected for this attempt.
async function attempt(
  input: RunInput,
  checkbox = false,
): Promise<
  BombadilAttempt & Pick<TraceEvidence, "checkbox"> & { usedDefaultSpecification: boolean }
> {
  const env = { ...(input.env ?? process.env) };
  const resolution = bombadilAdapter.resolve(env);
  const { binaryPath, provider: binaryProvider, resolutionNotes } = resolution;
  const { durationMs } = input;
  const details = { binaryPath, binaryProvider, resolutionNotes, durationMs };
  const refuse = (message: string) => ({
    ...details,
    command: [],
    elapsedMs: 0,
    exitCode: null,
    signal: null,
    stdout: "",
    stderr: [message, ...resolutionNotes].join("\n"),
    status: "runtime_error" as const,
    spawnFailed: true,
    ranEvidence: false,
    timedOut: false,
    usedDefaultSpecification: false,
    outcome: bombadilAdapter.normalize({
      source: "bombadil",
      spawnFailure: message,
      exitCode: null,
      stdout: "",
      stderr: "",
    }),
  });
  if (checkbox && binaryProvider !== "explicit_bin") return refuse(guidance);
  const compatibility = await checkBombadilDialect(resolution, env);
  if ("error" in compatibility) return refuse(compatibility.error);
  const { dialect } = compatibility;
  let plan: ReturnType<typeof actionArguments>;
  let replaySha256: string | undefined;
  try {
    plan = actionArguments(dialect, input);
    if (checkbox) {
      if (dialect !== "0.8.1") return refuse("Checkbox proof requires Bombadil 0.8.1.");
      const spec = path.resolve("examples/bombadil-rich/checkbox.ts");
      if (createHash("sha256").update(readFileSync(spec)).digest("hex") !== checkboxSpecSha256)
        return refuse("Unexpected checkbox specification.");
      const source = "origin" in input && input.options?.reproduceTracePath;
      if (source) {
        replaySha256 = replayDigest(source);
        if (!replaySha256) return refuse("Invalid checkbox replay input.");
      }
      plan.args.push(spec);
    }
  } catch (error) {
    return refuse(
      error instanceof Error && !("code" in error)
        ? error.message
        : "Check Bombadil output file and parent directory permissions.",
    );
  }
  const { outputPath, replay } = plan;
  const modern = dialect === "0.8.1";
  const origin = "origin" in input ? input.origin : undefined;
  const prior = modern ? undefined : priorTrace(outputPath);
  const startedAt = Date.now();
  const { raw, invocation } = await invoke(
    resolution,
    env,
    plan.command,
    plan.args,
    plan.timeoutMs,
  );
  const spawnFailed = Boolean(raw.spawnFailure);
  const timedOut = Boolean(raw.timedOut);
  const combined = [raw.stdout, raw.stderr].join("\n").trim();
  const usedDefaultSpecification = /using default specification/i.test(combined);
  const normalExit =
    !(checkbox && usedDefaultSpecification) &&
    !timedOut &&
    !raw.signal &&
    !spawnFailed &&
    (!replay || checkbox) &&
    (raw.exitCode === 0 || raw.exitCode === 2);
  let trace: TraceEvidence = {};
  if (modern && outputPath && !spawnFailed) {
    const decode = async () =>
      (await invoke(resolution, env, "trace", ["trace", "--json", outputPath], 5000)).raw;
    trace = await binaryEvidence(
      outputPath,
      startedAt,
      origin,
      normalExit ? decode : undefined,
      checkbox ? { replaySha256 } : undefined,
    );
  } else if (!modern && origin && !replay) {
    trace = traceEvidence(outputPath ?? extractTracePath(combined), startedAt, origin, prior);
  }
  const ordinaryReplay = modern && replay && !checkbox;
  const replayReported =
    ordinaryReplay &&
    !spawnFailed &&
    !timedOut &&
    !raw.signal &&
    (raw.exitCode === 0 || raw.exitCode === 2);
  const ranEvidence = Boolean(combined) || (trace.traceBytes ?? 0) > 0;
  const violationEvidence = normalExit && raw.exitCode === 2 && trace.observed === "violation";
  const observed =
    violationEvidence || (normalExit && raw.exitCode === 0 && trace.observed === "clean");
  function diagnostic(): BombadilAttempt["diagnostic"] {
    if (!modern || observed) return;
    if (timedOut) return "watchdog";
    if (replayReported || (checkbox && replay)) return "replay";
    if (!normalExit) return "runtime_error";
    if (!trace.traceSummary) return "invalid_trace";
    if (raw.exitCode === 0 && !trace.observed) return "no_action";
    return "exit_trace_mismatch";
  }
  // 0.8.1 logs can include target data, headers and reproduce commands. Keep only facts.

  const stdout = modern ? "" : raw.stdout.trim();
  const stderr = modern ? "" : raw.stderr.trim();
  const command = modern
    ? invocation.display.map((value, i, args) =>
        args[i - 1] === "--header" ? "[redacted]" : value,
      )
    : invocation.display;
  return {
    ...details,
    dialect,
    diagnostic: diagnostic(),
    command,
    elapsedMs: raw.durationMs ?? 0,
    exitCode: raw.exitCode,
    signal: (raw.signal ?? null) as NodeJS.Signals | null,
    stdout,
    stderr: [raw.spawnFailure ?? stderr, ...resolutionNotes].filter(Boolean).join("\n"),
    timedOut,
    spawnFailed,
    ranEvidence,
    usedDefaultSpecification,
    ...(observed && trace.checkbox ? { checkbox: trace.checkbox } : {}),
    ...(trace.tracePath ? { tracePath: trace.tracePath } : {}),
    ...(trace.traceBytes !== undefined ? { traceBytes: trace.traceBytes } : {}),
    ...(trace.traceSummary ? { traceSummary: trace.traceSummary } : {}),
    status: replayReported
      ? "unverified_replay"
      : checkbox && !observed
        ? "runtime_error"
        : deriveBombadilStatus({
            spawnFailed,
            ranEvidence,
            violationEvidence,
            timedOut,
            exitCode: raw.exitCode,
          }),
    outcome: bombadilAdapter.normalize({
      ...raw,
      stdout,
      stderr,
      ...(spawnFailed ? {} : { effect: "mutating" }),
      ...(ordinaryReplay ? { trace: { bytes: trace.traceBytes, ordinaryReplay: true } } : {}),
      ...(observed ? { trace: { path: trace.tracePath, bytes: trace.traceBytes } } : {}),
    }),
  };
}

// Checkout-only proof. No public spec, target, settings or automatic replay option.
export const checkboxSpecSha256 =
  "ffbaf28e1ed89b05b7f176d7dffe954e494f7c78b516e2d95b96f81bd3381ebc";
export const checkboxOrigin = "http://127.0.0.1:8123/";
export function runCheckboxProbe(
  env: NodeJS.ProcessEnv,
  outputPath: string,
  reproduceTracePath?: string,
) {
  return attempt(
    {
      origin: checkboxOrigin,
      durationMs: reproduceTracePath ? 6000 : 1000,
      env,
      options: { outputPath, reproduceTracePath },
    },
    true,
  );
}

export async function runBombadil(input: BombadilRunInput): Promise<BombadilRunResult> {
  return { ...(await attempt(input)), origin: input.origin };
}

export async function runBombadilTerminalTest(
  input: BombadilTerminalRunInput,
): Promise<BombadilTerminalRunResult> {
  const targetCommand = [input.target.command, ...(input.target.args ?? [])];
  if (targetCommand.some((part) => !part.trim()))
    throw new Error("Bombadil terminal target command and args must be non-empty strings.");
  const { usedDefaultSpecification: _, ...result } = await attempt({
    targetCommand,
    durationMs: input.durationMs,
    env: input.env,
  });
  return { ...result, targetCommand };
}
