import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { z } from "zod";
import type { TestCapabilitiesConfig } from "../config.js";
import { TestCapabilitiesConfigSchema, YAML_LOAD_OPTIONS } from "../config.js";
import { FrameworkError } from "../runtime-contract.js";

export function loadConfig(file: string): TestCapabilitiesConfig {
  return readConfigSnapshot(file).config;
}

/**
 * Read and parse a config file; every failure carries a registry code. A parser's message, and
 * even its reason, may quote the file, values included: say what kind and where only.
 */
export function readConfigYaml(file: string): { configText: string; raw: unknown } {
  const configPath = path.resolve(file);

  if (!fs.existsSync(configPath)) {
    throw new FrameworkError("config_not_found", `Config file not found: ${configPath}`, {
      path: configPath,
    });
  }

  let configText: string;
  try {
    configText = fs.readFileSync(configPath, "utf8");
  } catch {
    throw new FrameworkError(
      "config_invalid",
      `Cannot read ${configPath}; check the file and its permissions`,
      { path: configPath },
    );
  }
  try {
    return { configText, raw: yaml.load(configText, YAML_LOAD_OPTIONS) ?? {} };
  } catch (error) {
    const { mark, reason } = error as {
      mark?: { line: number; column: number };
      reason?: string;
    };
    const at = mark ? ` at line ${mark.line + 1}, column ${mark.column + 1}` : "";
    const fix = reason?.includes("maxTotalMergeKeys")
      ? `its '<<' merges pass the limit of ${YAML_LOAD_OPTIONS.maxTotalMergeKeys} merged keys, write them out`
      : "check the syntax";
    throw new FrameworkError("config_invalid", `Invalid YAML in ${configPath}${at}; ${fix}`, {
      path: configPath,
    });
  }
}

export function readConfigSnapshot(file: string) {
  const { configText, raw } = readConfigYaml(file);
  const parsed = TestCapabilitiesConfigSchema.parse(raw);
  return { config: parsed, configText };
}

export interface ConfigInspection {
  valid: boolean;
  detail: string;
}

/** For doctor: validate once; never copy raw YAML or validator input into diagnostics. */
export function inspectConfig(file: string): {
  config?: TestCapabilitiesConfig;
  shape: ConfigInspection;
} {
  try {
    const config = loadConfig(file);
    const enabled = Object.values(config.agents ?? {}).filter((agent) => agent.enabled).length;
    return {
      config,
      shape: {
        valid: true,
        detail: `${file} parses as test-capabilities config with ${enabled} enabled agent(s)`,
      },
    };
  } catch (error) {
    let detail = `Cannot inspect ${file}`;
    if (error instanceof FrameworkError) {
      detail = error.message;
    } else if (error instanceof z.ZodError) {
      const field = error.issues[0]?.path[0];
      detail = `Invalid config in ${file}${field ? ` at ${String(field)}` : ""}; check the config schema`;
    }
    return { shape: { valid: false, detail } };
  }
}
