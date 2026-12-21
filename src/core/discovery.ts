import type { Command, Option } from "commander";
import { z } from "zod";
import { CAPABILITY_MATRIX } from "./capabilities.js";
import { challengeText } from "./challenge.js";
import { challengeUsage, readChallenge } from "./challenge-reader.js";
import { contrastFlag, declareCli } from "./cli-parser.js";
import { contrastText, contrastUsage, readContrast } from "./contrast-reader.js";
import { contrastReadiness } from "./contrast-readiness.js";
import {
  type Guidance,
  operations,
  type Sensor,
  type StaticSupport,
  sensors,
  stop,
} from "./discovery-guidance.js";
import type { EffectDeclaration } from "./effects.js";
import { inspectionText, inspectProject } from "./inspect.js";
import { explainLast, lastResult } from "./last-result.js";
import { CLI_OPERATION_REGISTRY, CLI_ROUTE_MANIFEST } from "./operations/dispatch-manifest.js";
import { planTest, planText } from "./operations/plan.js";
import type {
  CliCommand,
  CliRouteManifestEntry,
  OperationId,
  OperationStatus,
  SurfAction,
} from "./operations/types.js";
import {
  captureError,
  captureResult,
  explainResult,
  explanationText,
  invalidUsage,
} from "./saved-result.js";

import { readWitness, witnessText, witnessUsage } from "./witness-reader.js";

export const CAPABILITIES_SCHEMA_VERSION = "testcapabilities.capabilities.v1";

interface Flag {
  name: string;
  syntax: string;
  description: string;
  support: StaticSupport;
  behavior: "handled" | "refused" | "ignored";
}

type StaticEffect = EffectDeclaration | { effect: "conditional"; reason: string };
interface Route extends Guidance {
  command: CliCommand;
  action: SurfAction | null;
  kind: "operation" | "static" | "group" | "compatibility";
  operationId: OperationId | null;
  implementation: OperationStatus;
  support: StaticSupport;
  description: string;
  effect: StaticEffect | null;
  flags: Flag[];
}

export interface CapabilityDiscovery {
  schemaVersion: typeof CAPABILITIES_SCHEMA_VERSION;
  assessment: { configured: "not_checked"; operational: "not_checked"; proven: "not_checked" };
  boundary: string;
  globalFlags: Flag[];
  routes: Route[];
  sensors: Sensor[];
  features: { name: string; support: StaticSupport; evidenceLimit: string }[];
}

const boundary = `Static support only. No configuration, runtime or target checks. Neither proof nor permission. ${stop}`;
const refusal: Guidance = {
  prerequisites: "Compatibility syntax only; invocation fails closed.",
  evidenceLimit: "No implementation or evidence.",
  nextCheck: "Choose a supported route from capabilities.",
};

// Never evaluate a resolver here: test.effect reads the caller's config. Describe its range instead.
const dynamicEffects: Partial<Record<OperationId, StaticEffect>> = {
  test: {
    effect: "conditional",
    reason:
      "Worst enabled sensor effect: read_only or mutating (target); check config and receipts. CLI invalidates an existing workspace slot before execution; only --retain-last creates or saves one.",
  },
  init: { effect: "conditional", reason: "Writes workspace config unless --print (read_only)." },
  heal: {
    effect: "conditional",
    reason:
      "Mutates workspace test files unless --dry-run (read_only analysis; optional artifact writes).",
  },
  "replacement-validation": {
    effect: "conditional",
    reason: "Reads request; --out writes a workspace file.",
  },
  "surf.apply": {
    effect: "mutating",
    scope: "target",
    reason: "Fills even without --submit; may click with approval.",
  },
};

function flag(option: Option, support: StaticSupport, ignored = false): Flag {
  return {
    name: option.long ?? option.flags,
    syntax: option.flags,
    description: option.description,
    support,
    behavior: ignored ? "ignored" : support === "unsupported" ? "refused" : "handled",
  };
}

// A schema key is necessary for operation input but not sufficient: reserved keys parse too.
function operationFlags(
  id: OperationId,
  options: readonly Option[],
  support: StaticSupport,
): Flag[] {
  let input: z.ZodType = CLI_OPERATION_REGISTRY[id].inputSchema;
  while (input instanceof z.ZodPipe) {
    input = (input.in instanceof z.ZodObject ? input.in : input.out) as z.ZodType;
  }
  if (!(input instanceof z.ZodObject)) throw new Error(`Unknown option schema for ${id}`);
  const keys = new Set(Object.keys(input.shape));
  const { testOptions, surfExploreOptions } = CAPABILITY_MATRIX.cli;
  const guards: Record<string, OperationStatus> =
    id === "test" ? testOptions : id === "surf.explore" ? surfExploreOptions : {};
  const result: Flag[] = [];
  for (const option of options) {
    const key = option.attributeName();
    // Run context and output flags do not belong in the operation input.
    const dispatch = id === "test" && ["supersedeReceipt", "capture", "retainLast"].includes(key);
    if (keys.has(key) || dispatch || (id === "doctor" && contrastFlag(option.long))) {
      result.push(flag(option, guards[key] === "unsupported" ? "unsupported" : support));
    } else if (id === "surf.explore" && key === "config") {
      result.push(flag(option, "unsupported", true));
    } else if (id.startsWith("surf.")) {
      // Shared parser: the action guard refuses foreign options before dispatch.
      result.push(flag(option, "unsupported"));
    } else {
      throw new Error(`Unclassified option ${id} ${option.flags}`);
    }
  }
  return result;
}

function route(entry: CliRouteManifestEntry, parser: Command): Route {
  const { command, action, operationId, status } = entry;
  const matrix = CAPABILITY_MATRIX.cli;
  if (status !== (action ? matrix.surfActions[action] : matrix.commands[command])) {
    throw new Error(`Capability matrix mismatch: ${command} ${action ?? ""}`);
  }
  const base = {
    command,
    action: action ?? null,
    implementation: status,
    operationId: operationId ?? null,
    description: action ? entry.description : parser.description(),
  };
  if (status === "unsupported")
    return {
      ...base,
      ...refusal,
      kind: "compatibility",
      support: "unsupported",
      effect: null,
      flags: action ? [] : parser.options.map((option) => flag(option, "unsupported")),
    };
  if (command === "challenge")
    return {
      ...base,
      kind: "static",
      support: "supported",
      effect: { effect: "read_only", reason: "Local spec and witness leaves only. No test code." },
      prerequisites:
        "One challenge-spec.v1 with target hashes, assertions and independent pins. One to eight files per side in pin order; safe regular leaves up to 16 KiB each.",
      evidenceLimit:
        "Historical predicates only; a change in observed exceptions cannot prove a reveal or correctness.",
      nextCheck:
        "Check intended effects, pin sources and all diagnostic rows. Stop on uncertainty; never retry.",
      flags: parser.options.map((option) => flag(option, "supported")),
    };
  if (command === "contrast")
    return {
      ...base,
      kind: "static",
      support: "supported",
      effect: {
        effect: "read_only",
        reason: "Local witness files only. No target, receipt or config access.",
      },
      prerequisites:
        "One to eight independent resets per side, safe regular witness leaves (16 KiB each); repeat each side's three flags in matching order with trusted original pins.",
      evidenceLimit:
        "Only complete matched historical samples. A difference may still be broken. No proof of correctness, equivalence, independence or permission.",
      nextCheck:
        "Check scope, origins, gaps and all transitions including companions. Stop on uncertainty; never retry.",
      flags: parser.options.map((option) => flag(option, "supported")),
    };
  if (command === "witness")
    return {
      ...base,
      kind: "static",
      support: "supported",
      effect: {
        effect: "read_only",
        reason: "One local witness file; no target, receipt or config access.",
      },
      prerequisites:
        "inspect FILE or verify FILE --run-id UUID --sha256 HEX; safe leaf in current directory, regular file up to 16 KiB, no links.",
      evidenceLimit:
        "Inspect checks internal consistency; verify also checks supplied pins. Neither authenticates claims, proves behavior nor grants permission.",
      nextCheck:
        "Use independent trusted pins, never the file's own digest. Stop on uncertainty; never retry.",
      flags: parser.options.map((option) => flag(option, "supported")),
    };
  if (command === "explain")
    return {
      ...base,
      kind: "static",
      support: "supported",
      effect: {
        effect: "read_only",
        reason: "One pinned file or --last project slot. No target or receipt lookup.",
      },
      prerequisites:
        "test --capture --json stdout file and both independent stderr pins, or --last --json in the same project after test --retain-last --json.",
      evidenceLimit: "Historical observation only, not authenticity, current state or permission.",
      nextCheck:
        "Stop on missing or mismatched evidence. Operator resolves unknown effects; never retry.",
      flags: parser.options.map((option) => flag(option, "supported")),
    };
  if (command === "plan")
    return {
      ...base,
      kind: "static",
      support: "supported",
      effect: {
        effect: "read_only",
        reason:
          "Project hints, config + receipt checks OR witness files only for contrast. No probes.",
      },
      prerequisites:
        "Choose a trusted --config file OR a directory under . as for inspect. For offline --for contrast use only --before/--after witness leaves; independent pins required for ready.",
      evidenceLimit: `No permission, execution or target proof. ${stop}`,
      nextCheck:
        "Resolve stop reasons. Contrast: check original pins and scope independently. Tests need separate authorization.",
      flags: parser.options.map((option) => flag(option, "supported")),
    };
  if (command === "inspect")
    return {
      ...base,
      kind: "static",
      support: "supported",
      effect: {
        effect: "read_only",
        reason: "Local names, metadata and bounded package.json reads only.",
      },
      prerequisites: "Linux with /proc; . or a safe relative subdirectory without links.",
      evidenceLimit: `Hints only. No configuration checks, project execution, target proof or permission. ${stop}`,
      nextCheck:
        "Compare inspect . --json with capabilities --json before selecting a trusted target.",
      flags: parser.options.map((option) => flag(option, "supported")),
    };
  if (command === "capabilities")
    return {
      ...base,
      kind: "static",
      support: "supported",
      effect: { effect: "read_only", reason: "Prints static metadata only." },
      prerequisites: "Installed package and Node only.",
      evidenceLimit: boundary,
      nextCheck: "See <command> --help for syntax.",
      flags: parser.options.map((option) => flag(option, "supported")),
    };
  if (command === "surf" && !action)
    return {
      ...base,
      kind: "group",
      support: "supported",
      effect: null,
      flags: [],
      prerequisites: "Select one supported action.",
      evidenceLimit: "Group only; see each action for effects and flags.",
      nextCheck: "See surf --help.",
    };
  if (!operationId) throw new Error(`Missing operation: ${command}`);
  const operation = CLI_OPERATION_REGISTRY[operationId];
  const support = operationId === "quantum" ? "parked" : "supported";
  const effect =
    typeof operation.effect === "function" ? dynamicEffects[operationId] : operation.effect;
  if (!effect) throw new Error(`Missing static effect range: ${operationId}`);
  return {
    ...base,
    ...operations[operationId],
    description: operation.description,
    kind: "operation",
    support,
    effect: { ...effect },
    flags: operationFlags(operationId, parser.options, support),
  };
}

function features(): CapabilityDiscovery["features"] {
  const { intelligence, chaos, quantum } = CAPABILITY_MATRIX.orchestrator;
  const config = (
    name: string,
    status: OperationStatus,
  ): CapabilityDiscovery["features"][number] => ({
    name,
    support: status === "implemented" ? "supported" : "unsupported",
    evidenceLimit:
      status === "implemented"
        ? "Diagnostic synthesis, not verdict authority."
        : "Enabling this fails closed.",
  });
  return [
    ...Object.entries(intelligence).map(([key, status]) => config(`intelligence.${key}`, status)),
    config("chaos", chaos),
    {
      name: "quantum",
      support: quantum === "implemented" ? "parked" : "unsupported",
      evidenceLimit: operations.quantum.evidenceLimit,
    },
    {
      name: "PredictionEngine",
      support: "parked",
      evidenceLimit: "Library only; no target evidence. CLI and config prediction are unsupported.",
    },
  ];
}

function commandFor(program: Command, name: CliCommand) {
  const command = program.commands.find((item) => item.name() === name);
  if (!command) throw new Error(`Missing parser for ${name}`);
  return command;
}

function project(program: Command): CapabilityDiscovery {
  return {
    schemaVersion: CAPABILITIES_SCHEMA_VERSION,
    assessment: { configured: "not_checked", operational: "not_checked", proven: "not_checked" },
    boundary,
    globalFlags: program
      .createHelp()
      .visibleOptions(program)
      .map((option) => flag(option, "supported")),
    routes: CLI_ROUTE_MANIFEST.map((entry) => route(entry, commandFor(program, entry.command))),
    sensors: sensors(),
    features: features(),
  };
}

/** No parse, config reads, effect resolution, run context, runtime probes or target access. */
export function discoverCapabilities(): CapabilityDiscovery {
  return project(declareCli(""));
}

function label(route: Route) {
  return route.kind === "compatibility" ? "[unsupported compatibility]" : `[${route.support}]`;
}

function detail(item: Guidance & { effect: StaticEffect | null }) {
  const effect = item.effect;
  return [
    ...(effect
      ? [
          `  Effect: ${effect.effect}${"scope" in effect && effect.scope ? `/${effect.scope}` : ""} - ${effect.reason}`,
        ]
      : []),
    `  Needs: ${item.prerequisites}`,
    `  Limit: ${item.evidenceLimit}`,
    `  Next: ${item.nextCheck}`,
  ].join("\n");
}

function human(catalog: CapabilityDiscovery) {
  const lines = [boundary, "", "Commands (see <command> --help for flags):"];
  for (const route of catalog.routes) {
    const name = route.action ? `${route.command} ${route.action}` : route.command;
    lines.push(`${name} ${label(route)}`);
    if (
      route.kind === "operation" ||
      ["inspect", "plan", "explain", "challenge", "contrast", "witness"].includes(route.command)
    )
      lines.push(detail(route));
  }
  lines.push("", "Sensors:");
  for (const sensor of catalog.sensors) {
    lines.push(`${sensor.name} [${sensor.support}]`, detail(sensor));
    for (const [version, limit] of Object.entries(sensor.dialects))
      lines.push(`  ${version}: ${limit}`);
  }
  lines.push("", "Other surfaces:");
  for (const item of catalog.features)
    lines.push(`${item.name} [${item.support}] ${item.evidenceLimit}`);
  return lines.join("\n");
}

function annotateOptions(parser: Command, routes: Route[]) {
  for (const option of parser.options) {
    const applies: string[] = [];
    for (const route of routes) {
      const match = route.flags.find((item) => item.syntax === option.flags);
      if (match?.behavior === "handled") applies.push(route.action ?? route.support);
    }
    const status = applies.length ? applies.join("/") : "unsupported compatibility";
    option.description = `[${status}] ${option.description}`;
  }
}

/** Fresh syntax and annotated help. Only static discovery is bound; the executable supplies operation handlers. */
export function createCliParser(version: string) {
  const program = declareCli(version);
  const command = (name: CliCommand) => commandFor(program, name);
  const catalog = project(program);
  program.addHelpText(
    "after",
    "\nStart with capabilities --json for static support. Use doctor for separate runtime checks.",
  );
  for (const route of catalog.routes) {
    if (route.action) continue;
    const parser = command(route.command);
    parser.description(`${label(route)} ${parser.description()}`);
    const routes = catalog.routes.filter((item) => item.command === route.command);
    annotateOptions(parser, routes);
    if (route.kind === "group") {
      const actions = routes
        .filter((item) => item.action)
        .map((item) => {
          const title = `  ${item.action} ${label(item)}`;
          return item.kind === "operation" ? `${title}\n${detail(item)}` : title;
        });
      parser.addHelpText(
        "after",
        `\nActions (flag labels name applicable actions):\n${actions.join("\n")}\n${stop}`,
      );
    } else {
      parser.addHelpText("after", `\n${detail(route)}`);
    }
  }
  command("capabilities").action((options) => {
    console.log(options.json ? JSON.stringify(catalog, null, 2) : human(catalog));
  });
  command("challenge").action((spec, options) => {
    const report = readChallenge(spec, options);
    console.log(options.json ? JSON.stringify(report, null, 2) : challengeText(report));
  });
  command("contrast").action((options) => {
    const report = readContrast(options);
    console.log(options.json ? JSON.stringify(report, null, 2) : contrastText(report));
  });
  command("witness").action((mode, file, options) => {
    const report = readWitness(mode, file, options);
    console.log(options.json ? JSON.stringify(report, null, 2) : witnessText(report));
  });
  command("explain").action((file, options) => {
    const { last, json, runId, sha256 } = options;
    if (
      last
        ? !json || file !== undefined || runId !== undefined || sha256 !== undefined
        : file === undefined || runId === undefined || sha256 === undefined
    )
      throw invalidUsage(true);
    const report = last ? explainLast(version) : explainResult(file, options, version);
    console.log(options.json ? JSON.stringify(report, null, 2) : explanationText(report));
  });
  command("plan").action(async (directory, options, parsed) => {
    if (contrastReadiness(program.args, parsed)) return;
    const report = await planTest({ directory, config: options.config });
    console.log(options.json ? JSON.stringify(report, null, 2) : planText(report));
  });
  command("inspect").action((directory, options) => {
    const report = inspectProject(directory);
    console.log(options.json ? JSON.stringify(report, null, 2) : inspectionText(report));
  });
  return {
    program,
    command,
    challengeUsage,
    contrastUsage,
    contrastReadiness,
    witnessUsage,
    savedResult: { captureError, captureResult, invalidUsage, lastResult },
  };
}
