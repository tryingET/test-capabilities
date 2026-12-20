import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { freezeBudgets } from "./helpers/frozen-budgets.mjs";
import { legacyScript } from "./helpers/legacy-bombadil.mjs";
import { importRuntimeModule } from "./helpers/runtime-dist.mjs";

const {
  resolveBombadilBinary,
  resolveBombadilBinaryResolution,
  runBombadil,
  runBombadilTerminalTest,
} = await importRuntimeModule("core/bombadil-runtime.js");

// Every test below that starts a fake Bombadil freezes the budget clock first: the 3000 ms
// version probe and the action budget are then never raced by a slow shell start (AK11249).
function writeExecutable(filePath, script = "#!/bin/sh\nexit 0\n") {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, legacyScript(script), { mode: 0o755 });
}

test("resolveBombadilBinary is the path of the resolution, nothing more", () => {
  const env = { TEST_CAPABILITIES_BOMBADIL_BIN: "/opt/bombadil/bin/bombadil" };
  assert.equal(resolveBombadilBinary(env), resolveBombadilBinaryResolution(env).binaryPath);
  assert.equal(resolveBombadilBinary(env), "/opt/bombadil/bin/bombadil");
});

test("explicit Bombadil binary env wins over all other providers", () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-bombadil-resolution-"));
  const explicitBinary = path.join(tempDir, "custom-bombadil");
  const packageRoot = path.join(tempDir, "softwareco", "owned", "test-capabilities");
  const vendoredBinary = path.join(packageRoot, "external", "bombadil");
  const contribBinary = path.join(
    tempDir,
    "softwareco",
    "contrib",
    "bombadil",
    "target",
    "release",
    "bombadil",
  );

  writeExecutable(explicitBinary);
  writeExecutable(vendoredBinary);
  writeExecutable(contribBinary);

  try {
    const resolution = resolveBombadilBinaryResolution({
      TEST_CAPABILITIES_BOMBADIL_BIN: explicitBinary,
      TEST_CAPABILITIES_PACKAGE_ROOT: packageRoot,
    });

    assert.equal(resolution.provider, "explicit_bin");
    assert.equal(resolution.binaryPath, explicitBinary);
    assert.deepEqual(resolution.resolutionNotes, []);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("explicit Bombadil repo env resolves built release/debug binaries", () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-bombadil-repo-"));
  const repoRoot = path.join(tempDir, "bombadil");
  const debugBinary = path.join(repoRoot, "target", "debug", "bombadil");

  writeExecutable(debugBinary);

  try {
    const resolution = resolveBombadilBinaryResolution({
      TEST_CAPABILITIES_BOMBADIL_REPO: repoRoot,
    });

    assert.equal(resolution.provider, "explicit_repo_build");
    assert.equal(resolution.binaryPath, debugBinary);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("workspace contrib Bombadil build is preferred over vendored binary", () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-bombadil-workspace-"));
  const packageRoot = path.join(tempDir, "softwareco", "owned", "test-capabilities");
  const vendoredBinary = path.join(packageRoot, "external", "bombadil");
  const contribBinary = path.join(
    tempDir,
    "softwareco",
    "contrib",
    "bombadil",
    "target",
    "release",
    "bombadil",
  );

  writeExecutable(vendoredBinary);
  writeExecutable(contribBinary);

  try {
    const resolution = resolveBombadilBinaryResolution({
      TEST_CAPABILITIES_PACKAGE_ROOT: packageRoot,
    });

    assert.equal(resolution.provider, "workspace_contrib_build");
    assert.equal(resolution.binaryPath, contribBinary);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("workspace contrib Bombadil checkout without a build falls back to vendored binary with guidance", () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-bombadil-fallback-"));
  const packageRoot = path.join(tempDir, "softwareco", "owned", "test-capabilities");
  const vendoredBinary = path.join(packageRoot, "external", "bombadil");
  const contribRepo = path.join(tempDir, "softwareco", "contrib", "bombadil");

  mkdirSync(contribRepo, { recursive: true });
  writeExecutable(vendoredBinary);

  try {
    const resolution = resolveBombadilBinaryResolution({
      TEST_CAPABILITIES_PACKAGE_ROOT: packageRoot,
    });

    assert.equal(resolution.provider, "vendored");
    assert.equal(resolution.binaryPath, vendoredBinary);
    assert.equal(
      resolution.resolutionNotes.some((note) =>
        note.includes("Workspace contrib Bombadil checkout"),
      ),
      true,
    );
    assert.equal(
      resolution.resolutionNotes.some((note) => note.includes("trunk")),
      true,
    );
    assert.equal(
      resolution.resolutionNotes.some((note) => note.includes("no longer requires esbuild")),
      true,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("runBombadil forwards Bombadil 0.5 web options fail-closed", async (t) => {
  freezeBudgets(t);
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-bombadil-options-"));
  const fakeBinary = path.join(tempDir, "bombadil");
  writeExecutable(
    fakeBinary,
    "#!/bin/sh\necho 'starting test' >&2\necho \"args: $*\" >&2\nexit 0\n",
  );

  try {
    const result = await runBombadil({
      origin: "https://example.com",
      durationMs: 50,
      env: {
        TEST_CAPABILITIES_BOMBADIL_BIN: fakeBinary,
      },
      options: {
        outputPath: path.join(tempDir, "trace-output"),
        headers: {
          Authorization: "Bearer test-token",
          "X-Test-Capabilities": "bombadil-0.5",
        },
        width: 1280,
        height: 720,
        deviceScaleFactor: 1,
        instrumentJavaScript: ["files"],
        chromeGrantPermissions: ["local-network-access"],
        noSandbox: true,
      },
    });

    assert.equal(result.status, "completed");
    assert.deepEqual(result.command.slice(1), [
      "test",
      "--output-path",
      path.join(tempDir, "trace-output"),
      "--header",
      "Authorization=Bearer test-token",
      "--header",
      "X-Test-Capabilities=bombadil-0.5",
      "--width",
      "1280",
      "--height",
      "720",
      "--device-scale-factor",
      "1",
      "--instrument-javascript",
      "files",
      "--chrome-grant-permissions",
      "local-network-access",
      "--exit-on-violation",
      "--headless",
      "--no-sandbox",
      "https://example.com",
    ]);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("runBombadil supports Bombadil 0.5 trace reproduction without exit-on-violation", async (t) => {
  freezeBudgets(t);
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-bombadil-reproduce-"));
  const fakeBinary = path.join(tempDir, "bombadil");
  const traceFile = path.join(tempDir, "trace.jsonl");
  writeExecutable(fakeBinary, "#!/bin/sh\necho 'starting test' >&2\nexit 0\n");
  writeFileSync(traceFile, "{}\n", "utf8");

  try {
    const result = await runBombadil({
      origin: "https://example.com",
      durationMs: 50,
      env: {
        TEST_CAPABILITIES_BOMBADIL_BIN: fakeBinary,
      },
      options: {
        reproduceTracePath: traceFile,
      },
    });

    assert.equal(result.status, "completed");
    assert.deepEqual(result.command.slice(1), [
      "test",
      "--reproduce",
      traceFile,
      "--headless",
      "https://example.com",
    ]);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

// Both terminal fakes exit immediately. Under the frozen clock the value is only passed on.
const terminalFakeBudgetMs = 10_000;

test("runBombadilTerminalTest runs bombadil terminal test with a bounded target command", async (t) => {
  freezeBudgets(t);
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-bombadil-terminal-"));
  const fakeBinary = path.join(tempDir, "bombadil");
  writeExecutable(
    fakeBinary,
    "#!/bin/sh\necho 'terminal test started' >&2\necho \"args: $*\" >&2\nexit 0\n",
  );

  try {
    const result = await runBombadilTerminalTest({
      target: {
        command: "node",
        args: ["--version"],
      },
      durationMs: terminalFakeBudgetMs,
      env: {
        TEST_CAPABILITIES_BOMBADIL_BIN: fakeBinary,
      },
    });

    assert.equal(result.status, "completed");
    assert.equal(result.timedOut, false);
    assert.equal(result.exitCode, 0);
    assert.equal(result.ranEvidence, true);
    assert.match(result.stderr, /^args: terminal test -- node --version$/m);
    assert.deepEqual(result.command.slice(1), ["terminal", "test", "--", "node", "--version"]);
    assert.deepEqual(result.targetCommand, ["node", "--version"]);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("runBombadilTerminalTest rejects no-op binaries that exit successfully without terminal evidence", async (t) => {
  freezeBudgets(t);
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-bombadil-terminal-noop-"));
  const noopBinary = path.join(tempDir, "bombadil");
  writeExecutable(noopBinary, "#!/bin/sh\nexit 0\n");

  try {
    const result = await runBombadilTerminalTest({
      target: { command: "node", args: ["--version"] },
      durationMs: terminalFakeBudgetMs,
      env: {
        TEST_CAPABILITIES_BOMBADIL_BIN: noopBinary,
      },
    });

    assert.equal(result.status, "runtime_error");
    assert.equal(result.timedOut, false);
    assert.equal(result.ranEvidence, false);
    assert.equal(result.binaryProvider, "explicit_bin");
    assert.equal(result.exitCode, 0);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("runBombadil rejects no-op binaries that exit successfully without Bombadil evidence", async (t) => {
  freezeBudgets(t);
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-bombadil-noop-"));
  const noopBinary = path.join(tempDir, "bombadil");
  writeExecutable(noopBinary, "#!/bin/sh\nexit 0\n");

  try {
    const result = await runBombadil({
      origin: "https://example.com",
      durationMs: 50,
      env: {
        TEST_CAPABILITIES_BOMBADIL_BIN: noopBinary,
      },
    });

    assert.equal(result.status, "runtime_error");
    assert.equal(result.binaryProvider, "explicit_bin");
    assert.equal(result.exitCode, 0);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("runBombadil surfaces missing-build guidance when TEST_CAPABILITIES_BOMBADIL_REPO points at an unbuilt checkout", async (t) => {
  freezeBudgets(t);
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "test-capabilities-bombadil-run-"));
  const repoRoot = path.join(tempDir, "bombadil");
  mkdirSync(repoRoot, { recursive: true });
  // A silent stand-in for the vendored binary: the real one would reach the network, and
  // under suite load its output could race the budget into budget_exhausted (AK #3413).
  const packageRoot = path.join(tempDir, "package");
  writeExecutable(path.join(packageRoot, "external", "bombadil"), "#!/bin/sh\nexit 1\n");

  try {
    const result = await runBombadil({
      origin: "https://example.com",
      durationMs: 10_000,
      env: {
        TEST_CAPABILITIES_BOMBADIL_REPO: repoRoot,
        TEST_CAPABILITIES_PACKAGE_ROOT: packageRoot,
      },
    });

    assert.equal(result.status, "runtime_error");
    assert.equal(result.binaryProvider, "vendored");
    assert.equal(result.stderr.includes("Build Bombadil first"), true);
    assert.equal(result.stderr.includes("trunk"), true);
    assert.equal(result.stderr.includes("no longer requires esbuild"), true);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
