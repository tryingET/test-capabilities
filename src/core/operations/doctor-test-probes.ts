import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";
import { resolveCdpEndpoint } from "../a11y-cdp.js";
import { checkBombadilDialect, resolveBombadilBinaryResolution } from "../bombadil-runtime.js";
import { parseCommandLine } from "../cli-adapter.js";
import type { ParsedTestCapabilitiesConfig } from "../config.js";
import { webOriginOf } from "../effects.js";
import { probeSurfRuntime, runSurfCommand } from "../surf-adapter.js";
import { resolveSurfRuntimeResolution } from "../surf-runtime.js";

export type Agent = NonNullable<ParsedTestCapabilitiesConfig["agents"]>[string];
export type Status = "ready" | "blocked" | "unknown";
export interface Dependency {
  code: string;
  required: boolean;
  status: Status;
  detail: string;
  dialect?: import("../bombadil-arguments.js").BombadilDialect;
}

export function reason(code: string, status: Status, detail: string, required = true): Dependency {
  return { code, required, status, detail };
}

/** Resolve like a shell-free spawn, including PATH commands. Compare file identity
 * rather than names so a tool symlink or hard link cannot run the CLI target. */
function executable(command: string, metadata?: Set<string>): string | undefined {
  const dirs = command.includes(path.sep)
    ? [""]
    : (process.env.PATH ?? "/usr/bin:/bin").split(path.delimiter);
  for (const dir of dirs) {
    // Do not normalize '..' across symlinks: let the OS walk the same path as spawn.
    const file = dir ? `${dir}${path.sep}${command}` : command;
    try {
      accessSync(file, constants.X_OK);
      const stat = statSync(file, { bigint: true });
      if (stat.isFile()) {
        const id = `${stat.dev}:${stat.ino}`;
        metadata?.add(`${file}:${id}:${stat.ctimeNs}:${stat.size}`);
        return id;
      }
    } catch {
      // A later PATH entry may still match.
    }
  }
  return undefined;
}

export function cliTarget(
  agent: Agent,
  cli: string | undefined,
  targets: Set<string>,
  metadata?: Set<string>,
): Dependency {
  const terminal = agent.type === "terminal-fuzzer";
  const line = terminal ? (agent.terminal?.command ?? cli) : cli;
  if (!line) return reason("cli_missing", "blocked", "Supply the required CLI executable.");
  try {
    const { command, args } = terminal
      ? { command: line, args: agent.terminal?.args ?? [] }
      : parseCommandLine(line);
    const id = executable(command, metadata);
    if (id) targets.add(id);
    if (
      !command.trim() ||
      [command, ...args].some((part) => part.includes("\0") || (terminal && !part.trim()))
    ) {
      return reason(
        "cli_invalid",
        "blocked",
        "Use a nonempty executable and arguments without NUL.",
      );
    }
    return id
      ? reason(
          "cli_executable",
          "ready",
          "Executable file resolved; command and arguments not run.",
        )
      : reason(
          "cli_not_executable",
          "blocked",
          "Check the command path, PATH and execute permission.",
        );
  } catch {
    return reason("cli_invalid", "blocked", "Check CLI command quoting and executable name.");
  }
}

export function webTarget(web?: string): Dependency {
  if (!web) return reason("web_missing", "blocked", "Supply targets.web for this consumer.");
  if (!webOriginOf(web) || /[\0\r\n]/.test(web)) {
    return reason("web_invalid", "blocked", "Use an HTTP(S) URL with a host.");
  }
  if (/(^|\.)invalid\.?$/i.test(new URL(web).hostname)) {
    return reason(
      "web_reserved",
      "unknown",
      "Valid URL but reserved .invalid host. Confirm the intended local mapping or correct the URL; no request made.",
    );
  }
  return reason("web_syntax_only", "ready", "HTTP(S) URL syntax only; reachability not checked.");
}

const collision = () =>
  reason(
    "tool_is_target",
    "blocked",
    "Use a trusted diagnostic tool distinct from every requested CLI target. No probe run.",
  );

export async function bombadilProbe(
  targets: Set<string>,
  required: boolean,
  allowProbe = true,
): Promise<Dependency> {
  const resolution = resolveBombadilBinaryResolution();
  const id = executable(resolution.binaryPath);
  const select = "Select a trusted Bombadil 0.5.0 or 0.8.1 via TEST_CAPABILITIES_BOMBADIL_BIN.";
  if (!id) return reason("bombadil_missing", "blocked", select, required);
  if (
    !allowProbe ||
    !required ||
    !["explicit_bin", "explicit_repo_build"].includes(resolution.provider)
  ) {
    return reason(
      "bombadil_unchecked",
      "unknown",
      `Version not probed (${resolution.provider}). ${select}`,
      required,
    );
  }
  if (targets.has(id)) return collision();
  const probe = await checkBombadilDialect(resolution, process.env);
  return "error" in probe
    ? reason("bombadil_incompatible", "blocked", probe.error)
    : {
        ...reason(
          "bombadil_supported",
          "ready",
          `Bombadil ${probe.dialect} via ${resolution.provider}; version only.`,
        ),
        dialect: probe.dialect,
      };
}

export function surfProbe(targets: Set<string>, required: boolean, probe = true): Dependency[] {
  let resolution: ReturnType<typeof resolveSurfRuntimeResolution>;
  try {
    resolution = resolveSurfRuntimeResolution();
  } catch {
    return [
      reason(
        "surf_missing",
        "blocked",
        "Check TEST_CAPABILITIES_SURF_BIN and remove retired Surf Go settings.",
        required,
      ),
    ];
  }
  if (!required)
    return [reason("surf_unchecked", "unknown", "Surf not requested; no probe run.", false)];
  const id = executable(resolution.command);
  if (!id) return [reason("surf_missing", "blocked", "Select an executable Surf file.")];
  if (targets.has(id)) return [collision()];
  if (!probe)
    return [
      reason(
        "surf_unchecked",
        "unknown",
        "Executable found; browser and Surf mechanisms not probed.",
      ),
    ];
  const checks: Dependency[] = [];
  try {
    const { missingExploreMechanisms: missing } = probeSurfRuntime(resolution, { cache: false });
    checks.push(
      missing.length
        ? reason(
            "surf_mechanisms_missing",
            "blocked",
            `Select a Surf build with ${missing.join(" and ")}.`,
          )
        : reason("surf_mechanisms", "ready", "Help lists wait.ready and extract."),
    );
    const browser = process.env.TEST_CAPABILITIES_SURF_BROWSER?.trim() || "chromium";
    const run = runSurfCommand(resolution, ["doctor", "--browser", browser, "--json"], {
      timeoutMs: 15000,
    });
    const payload = JSON.parse(run.stdout);
    const rows = payload?.checks;
    if (
      typeof payload?.ok !== "boolean" ||
      (rows !== undefined &&
        (!Array.isArray(rows) ||
          rows.some((row) => !["pass", "warn", "fail"].includes(row?.status)))) ||
      (payload.environment?.browsers && !payload.environment.browsers.includes(browser))
    )
      throw new Error("Unusable Surf doctor response");

    checks.push(
      run.ok &&
        payload?.ok === true &&
        !payload.summary?.fail &&
        !rows?.some((check: { status: string }) => check.status === "fail")
        ? reason(
            "surf_browser",
            "ready",
            "Surf doctor reports the selected browser healthy; no tab opened.",
          )
        : reason(
            "surf_browser_failed",
            "blocked",
            "Check the selected Surf browser, native host and extension with the operator.",
          ),
    );
  } catch {
    checks.push(
      reason(
        "surf_probe_failed",
        "unknown",
        "Check Surf help and machine-readable browser diagnostics; no usable answer.",
      ),
    );
  }
  return checks;
}

/** Only classify endpoint policy. Even loopback traffic is not implied by --for test. */
export function accessibility(agent: Agent): Dependency[] {
  const mode = agent.observation?.a11ySnapshot;
  if (!mode || mode === "off") return [];
  const required = mode === "required";
  try {
    resolveCdpEndpoint();
    return [
      reason(
        "a11y_unchecked",
        "unknown",
        "Confirm the loopback CDP channel separately with the browser owner; endpoint syntax only.",
        required,
      ),
    ];
  } catch {
    return [
      reason(
        "a11y_endpoint_invalid",
        "blocked",
        "Check TEST_CAPABILITIES_CDP_ENDPOINT; only HTTP loopback is supported.",
        required,
      ),
    ];
  }
}
