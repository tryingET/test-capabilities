import { stop } from "./discovery-guidance.js";
import { type LocalFile, limits, type Scan, scanProject } from "./inspect-tree.js";

export const INSPECT_SCHEMA_VERSION = "testcapabilities.inspect.v1";

interface Hint {
  signal: string;
  evidence: string;
  confidence: "low" | "medium" | "high";
  reason: string;
}
interface Hints {
  executableCandidates: Hint[];
  webEntrypoints: Hint[];
  testFrameworks: Hint[];
  configs: Hint[];
  projectMarkers: Hint[];
}

type Add = (
  group: keyof Hints,
  signal: string,
  evidence: string,
  confidence: Hint["confidence"],
  reason: string,
) => void;
const tests = [
  "vitest",
  "jest",
  "mocha",
  "@playwright/test",
  "cypress",
  "ava",
  "@cucumber/cucumber",
];
const web = ["vite", "next", "express", "nuxt", "react-dom"];
const markers = new Set([
  "pyproject.toml",
  "go.mod",
  "Cargo.toml",
  "pom.xml",
  "Gemfile",
  "package.json",
  "pnpm-workspace.yaml",
]);
const configs = new Set(["test-capabilities.yaml", "test-capabilities.yml"]);

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Validate only the shape of the declaration, never look up its value. Do not
// include user-selected bin keys (or paths, script bodies, URLs, versions) in hints.
function bins(value: unknown, path: string, scan: Scan, add: Add) {
  const entries = object(value) ? Object.values(value) : [value];
  if (!entries.length) scan.gaps.add("invalid_manifest");
  for (const [index, target] of entries.entries()) {
    if (
      typeof target !== "string" ||
      target.length > 256 ||
      !target
        .replace(/^\.\//, "")
        .split("/")
        .every((part) => /^[\w][\w.-]*$/.test(part))
    ) {
      scan.gaps.add("unsafe_declaration");
      continue;
    }
    const at = object(value) ? `${path}#bin/@${index + 1}` : `${path}#bin`;
    add(
      "executableCandidates",
      "bin",
      at,
      "high",
      "Declared package executable; existence and safety unknown.",
    );
  }
}

function packageFields(text: string, path: string, scan: Scan, add: Add) {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    scan.gaps.add("invalid_manifest");
    return;
  }
  if (!object(data)) {
    scan.gaps.add("invalid_manifest");
    return;
  }
  if (Object.hasOwn(data, "bin")) bins(data.bin, path, scan, add);
  for (const key of ["dependencies", "devDependencies", "scripts"]) {
    if (!Object.hasOwn(data, key)) continue;
    const section = data[key];
    if (!object(section)) {
      scan.gaps.add("invalid_manifest");
      continue;
    }
    const script = key === "scripts";
    for (const name of script ? ["start", "dev", "serve"] : [...tests, ...web]) {
      if (!Object.hasOwn(section, name)) continue;
      if (typeof section[name] !== "string" || !section[name].trim()) {
        scan.gaps.add("invalid_manifest");
        continue;
      }
      const at = `${path}#${key}.${name}`;
      if (script)
        add("webEntrypoints", name, at, "low", "Conventional script key; may not serve HTTP.");
      else if (tests.includes(name))
        add(
          "testFrameworks",
          name === "@playwright/test" ? "playwright" : name,
          at,
          "medium",
          "Declared dependency, not an installed runner or supported adapter.",
        );
      else add("webEntrypoints", name, at, "low", "Web dependency; no server or address inferred.");
    }
  }
}

function collect(file: LocalFile, scan: Scan, add: Add) {
  const { name, locator } = file;
  // Only print exact allowlisted basenames. Other names stay local, represented by
  // their ordinal in the sorted directory (including ignored entries).
  const path = locator.slice(0, locator.lastIndexOf("/") + 1) + name;
  if (markers.has(name)) {
    add(
      "projectMarkers",
      name,
      path,
      "medium",
      "Conventional project marker; contents not verified.",
    );
    if (file.manifest !== undefined) packageFields(file.manifest, path, scan, add);
    return;
  }
  if (configs.has(name)) {
    add(
      "configs",
      "test-capabilities",
      path,
      "high",
      "Config filename present; not opened or checked.",
    );
    return;
  }
  const framework = /^(jest|vitest|playwright|cypress)\.config\.(ts|js|mjs|cjs)$/.exec(name)?.[1];
  if (framework || name === "pytest.ini" || name === "conftest.py") {
    add(
      "testFrameworks",
      framework ?? "pytest",
      path,
      "medium",
      "Framework filename only; not loaded.",
    );
  } else if (name === "index.html") {
    add(
      "webEntrypoints",
      "html",
      path,
      "medium",
      "Conventional page filename; no serving URL known.",
    );
  } else if (file.executable) {
    add(
      "executableCandidates",
      "execute_bit",
      locator,
      "low",
      "Execute bit set; may not be a CLI.",
    );
  } else if (name === "__main__.py" || name === "main.go" || name === "main.rs") {
    add(
      "executableCandidates",
      name,
      path,
      "low",
      "Conventional program source; not a runnable command.",
    );
  }
}

function ambiguity(hints: Hints) {
  const reasons = [];
  if (hints.executableCandidates.length && hints.webEntrypoints.length)
    reasons.push("mixed_surfaces");
  if (hints.executableCandidates.length > 1) reasons.push("multiple_cli_hints");
  if (hints.webEntrypoints.length > 1) reasons.push("multiple_web_hints");
  if (hints.configs.length > 1) reasons.push("multiple_configs");
  if (new Set(hints.testFrameworks.map((h) => h.signal)).size > 1)
    reasons.push("multiple_frameworks");
  return reasons;
}

function nextActions(hints: Hints) {
  const actions = [
    {
      command: "capabilities",
      reason:
        "Compare static support with these hints. Resolve gaps and ambiguity manually; no target selected.",
    },
  ];
  if (hints.executableCandidates.length)
    actions.push({
      command: "init",
      reason:
        "See init --print for a template only. Confirm a trusted executable and safe --help before considering cli-tester.",
    });
  if (hints.webEntrypoints.length)
    actions.push({
      command: "surf",
      reason:
        "Read surf --help for explore prerequisites. Confirm the URL, effects and authorization independently.",
    });
  if (hints.configs.length)
    actions.push({
      command: "doctor",
      reason:
        "Inspect the config manually first. Only with trusted tools consider doctor --for test --config <file> --json; it may probe tools.",
    });
  return actions;
}

/** A bounded static hint report, deliberately outside the operation kernel. */
export function inspectProject(directory = ".") {
  const scan: Scan = { gaps: new Set(), counts: { directories: 0, entries: 0, bytes: 0 } };
  const hints: Hints = {
    executableCandidates: [],
    webEntrypoints: [],
    testFrameworks: [],
    configs: [],
    projectMarkers: [],
  };
  let count = 0;
  const add: Add = (group, signal, evidence, confidence, reason) => {
    if (count >= limits.hints) scan.gaps.add("hint_limit");
    else {
      hints[group].push({ signal, evidence, confidence, reason });
      count++;
    }
  };
  scanProject(directory, scan, (file) => collect(file, scan, add));
  if (!hints.executableCandidates.length) scan.gaps.add("no_cli_candidate");
  if (!hints.webEntrypoints.length) scan.gaps.add("no_web_candidate");
  if (!hints.testFrameworks.length) scan.gaps.add("no_test_framework");
  if (!hints.configs.length) scan.gaps.add("no_config");
  const reasons = ambiguity(hints);
  const status: "no_match" | "ambiguous" | "hints" = !count
    ? "no_match"
    : reasons.length
      ? "ambiguous"
      : "hints";
  return {
    schemaVersion: INSPECT_SCHEMA_VERSION,
    status,
    effect: "read_only",
    authorization: "not_granted",
    targetEvidence: "not_checked",
    boundary: `Static hints only. Confidence concerns the signal, not operability. Neither proof nor permission. ${stop}`,
    limits,
    counts: scan.counts,
    ...hints,
    ambiguity: reasons,
    gaps: [...scan.gaps].sort(),
    nextActions: nextActions(hints),
  } as const;
}

export type ProjectInspection = ReturnType<typeof inspectProject>;

export function inspectionText(report: ProjectInspection) {
  const rows: string[] = [report.status, report.boundary];
  for (const group of [
    "projectMarkers",
    "executableCandidates",
    "webEntrypoints",
    "testFrameworks",
    "configs",
  ] as const) {
    for (const h of report[group])
      rows.push(`${group}: ${h.signal} [${h.confidence}] ${h.evidence} - ${h.reason}`);
  }
  if (report.ambiguity.length) rows.push(`Ambiguity: ${report.ambiguity.join(", ")}`);
  if (report.gaps.length) rows.push(`Gaps: ${report.gaps.join(", ")}`);
  for (const action of report.nextActions) rows.push(`Next (${action.command}): ${action.reason}`);
  return rows.join("\n");
}
