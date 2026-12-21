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

export function readConfigSnapshot(file: string) {
  const configPath = path.resolve(file);

  if (!fs.existsSync(configPath)) {
    throw new FrameworkError("config_not_found", `Config file not found: ${configPath}`, {
      path: configPath,
    });
  }

  const configText = fs.readFileSync(configPath, "utf8");
  const raw = yaml.load(configText, YAML_LOAD_OPTIONS) ?? {};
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
    let detail = `Cannot read ${file}; check the file and its permissions`;
    if (error instanceof FrameworkError) {
      detail = error.message;
    } else if (error instanceof Error && error.name === "YAMLException") {
      detail = `Invalid YAML in ${file}; check the syntax`;
    } else if (error instanceof z.ZodError) {
      const field = error.issues[0]?.path[0];
      detail = `Invalid config in ${file}${field ? ` at ${String(field)}` : ""}; check the config schema`;
    }
    return { shape: { valid: false, detail } };
  }
}
