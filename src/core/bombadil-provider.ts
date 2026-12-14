import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const BUILT_BOMBADIL_RELATIVE_PATHS = [
  path.join("target", "release", "bombadil"),
  path.join("target", "debug", "bombadil"),
] as const;

export interface BombadilBinaryResolution {
  binaryPath: string;
  provider:
    | "explicit_bin"
    | "explicit_repo_build"
    | "workspace_contrib_build"
    | "vendored"
    | "path";
  resolutionNotes: string[];
}

function resolvePackageRoot(env: NodeJS.ProcessEnv = process.env): string {
  if (env.TEST_CAPABILITIES_PACKAGE_ROOT) {
    return path.resolve(env.TEST_CAPABILITIES_PACKAGE_ROOT);
  }

  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
}

function firstBuiltBombadilBinary(repoRoot: string): string | undefined {
  for (const relativePath of BUILT_BOMBADIL_RELATIVE_PATHS) {
    const candidate = path.join(repoRoot, relativePath);
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

function renderMissingBuildNote(repoRoot: string, contextLabel: string): string {
  if (!existsSync(repoRoot)) {
    return `${contextLabel} points to ${repoRoot}, but that Bombadil checkout does not exist.`;
  }

  const candidateList = BUILT_BOMBADIL_RELATIVE_PATHS.map((relativePath) =>
    path.join(repoRoot, relativePath),
  ).join(" or ");
  return `${contextLabel} found at ${repoRoot}, but no built Bombadil binary exists at ${candidateList}. Build Bombadil first (for example: 'cargo build --release --bin bombadil'). Upstream Bombadil 0.5 no longer requires esbuild, but local source builds may still need trunk or the project Nix shell.`;
}

function resolveBombadilRepoRoot(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const explicit = env.TEST_CAPABILITIES_BOMBADIL_REPO?.trim();
  if (explicit) {
    return path.resolve(explicit);
  }

  const packageRoot = resolvePackageRoot(env);
  const workspaceContribRepo = path.resolve(packageRoot, "..", "..", "contrib", "bombadil");
  return existsSync(workspaceContribRepo) ? workspaceContribRepo : undefined;
}

export function resolveBombadilBinaryResolution(
  env: NodeJS.ProcessEnv = process.env,
): BombadilBinaryResolution {
  const explicitBinary = env.TEST_CAPABILITIES_BOMBADIL_BIN?.trim();
  if (explicitBinary) {
    return {
      binaryPath: explicitBinary,
      provider: "explicit_bin",
      resolutionNotes: [],
    };
  }

  const repoRoot = resolveBombadilRepoRoot(env);
  if (repoRoot) {
    const builtBinary = firstBuiltBombadilBinary(repoRoot);
    if (builtBinary) {
      return {
        binaryPath: builtBinary,
        provider: env.TEST_CAPABILITIES_BOMBADIL_REPO
          ? "explicit_repo_build"
          : "workspace_contrib_build",
        resolutionNotes: [],
      };
    }
  }

  const resolutionNotes = repoRoot
    ? [
        renderMissingBuildNote(
          repoRoot,
          env.TEST_CAPABILITIES_BOMBADIL_REPO
            ? "TEST_CAPABILITIES_BOMBADIL_REPO"
            : "Workspace contrib Bombadil checkout",
        ),
      ]
    : [];

  const vendored = path.join(resolvePackageRoot(env), "external", "bombadil");
  if (existsSync(vendored)) {
    return {
      binaryPath: vendored,
      provider: "vendored",
      resolutionNotes,
    };
  }

  return {
    binaryPath: "bombadil",
    provider: "path",
    resolutionNotes,
  };
}

export function resolveBombadilBinary(env: NodeJS.ProcessEnv = process.env): string {
  return resolveBombadilBinaryResolution(env).binaryPath;
}
