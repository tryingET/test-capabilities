import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { freezeBudgets } from "./helpers/frozen-budgets.mjs";
import { legacyScript, legacyTrace, writeTrace } from "./helpers/legacy-bombadil.mjs";
import { importRuntimeModule } from "./helpers/runtime-dist.mjs";

const { BombadilAgent, CliTesterAgent, SurfAgent, TerminalFuzzerAgent } = await importRuntimeModule(
  "core/operations/test/agents.js",
);
const { createRunContext } = await importRuntimeModule("core/run-context.js");

/**
 * A run the fuzzing agents may act under: a receipt store of its own (so one test never
 * inherits another's interlock) and the operator's origin declaration (review A13).
 */
function agentContext(allowOrigins = ["https://example.com"]) {
  return createRunContext({
    operationId: "test",
    effect: { effect: "mutating", scope: "target", reason: "agent contract test" },
    env: {
      ...process.env,
      TEST_CAPABILITIES_RECEIPTS_DIR: tempDir("receipts"),
      TEST_CAPABILITIES_RECEIPTS_EPHEMERAL: "1",
    },
    config: { mutation: { allowOrigins } },
  });
}

function tempDir(label) {
  return mkdtempSync(path.join(os.tmpdir(), `test-capabilities-agents-${label}-`));
}

function writeExecutable(filePath, script) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(
    filePath,
    path.basename(filePath) === "bombadil" ? legacyScript(script) : script,
    "utf8",
  );
  chmodSync(filePath, 0o755);
}

/** Runs `body` with the Bombadil resolution env pinned to `binaryPath`. */
async function withBombadilBinary(binaryPath, body) {
  const previous = {
    bin: process.env.TEST_CAPABILITIES_BOMBADIL_BIN,
    repo: process.env.TEST_CAPABILITIES_BOMBADIL_REPO,
  };
  process.env.TEST_CAPABILITIES_BOMBADIL_BIN = binaryPath;
  delete process.env.TEST_CAPABILITIES_BOMBADIL_REPO;
  try {
    return await body();
  } finally {
    if (previous.bin === undefined) {
      delete process.env.TEST_CAPABILITIES_BOMBADIL_BIN;
    } else {
      process.env.TEST_CAPABILITIES_BOMBADIL_BIN = previous.bin;
    }
    if (previous.repo !== undefined) {
      process.env.TEST_CAPABILITIES_BOMBADIL_REPO = previous.repo;
    }
  }
}

test("every agent refuses a missing target with a critical finding and no credited coverage", async () => {
  const cases = [
    { agent: new BombadilAgent("bombadil", 50, undefined), id: "bombadil-missing-web-target" },
    { agent: new SurfAgent("surf"), id: "surf-missing-web-target" },
    { agent: new CliTesterAgent("cli-tester", 50), id: "cli-tester-missing-cli-target" },
    {
      agent: new TerminalFuzzerAgent("terminal-fuzzer", 50, undefined),
      id: "terminal-fuzzer-missing-cli-target",
    },
  ];

  for (const { agent, id } of cases) {
    const result = await agent.execute({}, agentContext());
    assert.equal(result.findings.length, 1, id);
    assert.equal(result.findings[0].id, id);
    assert.equal(result.findings[0].severity, "critical");
    assert.equal(result.findings[0].type, "bug");
    assert.equal(result.findings[0].evidence.length > 0, true);
    if (agent instanceof BombadilAgent || agent instanceof TerminalFuzzerAgent) {
      assert.deepEqual(result.coverage, {});
    } else {
      assert.deepEqual(
        result.coverage,
        agent instanceof SurfAgent ? { userFlows: 0 } : { edgeCases: 0 },
      );
    }
  }
});

test("cli-tester reports a successful --help run as edge-case coverage", async () => {
  const dir = tempDir("cli-ok");
  const target = path.join(dir, "ok-cli.sh");
  writeExecutable(target, "#!/bin/sh\necho 'usage: ok-cli [options]'\nexit 0\n");

  try {
    const result = await new CliTesterAgent("cli-tester", 5_000).execute(
      { cli: target },
      agentContext(),
    );
    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.coverage, { edgeCases: 100 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cli-tester fails closed on a non-zero --help exit and renders the stderr channel", async () => {
  const dir = tempDir("cli-fail");
  const target = path.join(dir, "broken-cli.sh");
  writeExecutable(target, "#!/bin/sh\necho 'boom on stderr' >&2\nexit 3\n");

  try {
    const result = await new CliTesterAgent("cli-tester", 5_000).execute(
      { cli: target },
      agentContext(),
    );
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].id, "cli-tester-help-failed");
    assert.equal(result.findings[0].description.includes("--help"), true);
    // outcome/basis lead, the diagnostics channel is still rendered verbatim at the end
    assert.equal(result.findings[0].evidence[0], "outcome:error:exit_3");
    assert.equal(result.findings[0].outcome.basis, "fault");
    assert.equal(result.findings[0].evidence.at(-1), "boom on stderr");
    assert.deepEqual(result.coverage, { edgeCases: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cli-tester kills a hanging --help run at the timeout and names the budget", async () => {
  const dir = tempDir("cli-timeout");
  const target = path.join(dir, "hang-cli.sh");
  writeExecutable(target, "#!/bin/sh\nsleep 30\n");

  try {
    const result = await new CliTesterAgent("cli-tester", 120).execute(
      { cli: target },
      agentContext(),
    );
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].id, "cli-tester-help-failed");
    // The outcome and basis lines lead the evidence since S4; the budget line stays last.
    assert.equal(result.findings[0].evidence[0], "outcome:timeout:timeout");
    assert.equal(result.findings[0].outcome.basis, "fault");
    assert.match(result.findings[0].evidence.at(-1), /^timed out after 120ms/);
    assert.deepEqual(result.coverage, { edgeCases: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cli-tester reports a command that cannot be spawned as a spawn failure, not a target fault", async () => {
  const result = await new CliTesterAgent("cli-tester", 5_000).execute(
    { cli: "definitely-missing-test-capabilities-binary" },
    agentContext(),
  );

  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].id, "cli-tester-spawn-failed");
  assert.equal(
    result.findings[0].description.includes("definitely-missing-test-capabilities-binary --help"),
    true,
  );
  assert.equal(result.findings[0].evidence.length, 1);
  assert.deepEqual(result.coverage, { edgeCases: 0 });
});

test("cli-tester refuses an unparseable target command line", async () => {
  const result = await new CliTesterAgent("cli-tester", 5_000).execute(
    { cli: `node "--version` },
    agentContext(),
  );

  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].id, "cli-tester-spawn-failed");
  assert.match(result.findings[0].evidence[0], /Unterminated quote/);
});

// The tests below run a fake Bombadil in this process. Their helper budgets run on a frozen clock:
// a slow host can delay the fake for any length of time without turning its answer into a
// timeout, and only the budget test expires a budget, by exactly its length (AK11249).
test("bombadil forwards its 0.5 options and reports a completed bounded run", async (t) => {
  freezeBudgets(t);
  const dir = tempDir("bombadil-ok");
  const binary = path.join(dir, "bombadil");
  const argvLog = path.join(dir, "argv.log");
  const trace = path.join(dir, "trace.jsonl");
  writeExecutable(
    binary,
    `#!/bin/sh\necho "$@" > ${JSON.stringify(argvLog)}\n${writeTrace(legacyTrace(), JSON.stringify(trace))}\necho "using default specification" >&2\necho "storing trace in ${trace}" >&2\nexit 0\n`,
  );

  try {
    const result = await withBombadilBinary(binary, () =>
      new BombadilAgent("bombadil", 2_000, {
        command: "test",
        outputPath: trace,
        headers: { Authorization: "Bearer t" },
        width: 1280,
        height: 720,
        deviceScaleFactor: 1,
        instrumentJavaScript: ["files"],
        chromeGrantPermissions: ["local-network-access"],
        headless: true,
        noSandbox: true,
      }).execute({ web: "https://example.com" }, agentContext()),
    );

    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.coverage, {});
    assert.equal(result.outcomes[0].basis, "evidence");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bombadil renders a property violation with the trace and specification evidence", async (t) => {
  freezeBudgets(t);
  const dir = tempDir("bombadil-violation");
  const binary = path.join(dir, "bombadil");
  const trace = path.join(dir, "trace.jsonl");
  writeExecutable(
    binary,
    `#!/bin/sh\n${writeTrace(legacyTrace({ violation: true }), JSON.stringify(trace))}\necho "using default specification" >&2\necho "storing trace in ${trace}" >&2\necho "property violation found" >&2\nexit 2\n`,
  );

  try {
    const result = await withBombadilBinary(binary, () =>
      new BombadilAgent("bombadil", 2_000, undefined).execute(
        { web: "https://example.com" },
        agentContext(),
      ),
    );

    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].id, "bombadil-property-violation");
    assert.equal(result.findings[0].severity, "high");
    assert.equal(
      result.findings[0].evidence.some((line) => line === `trace: ${trace}`),
      true,
    );
    assert.equal(
      result.findings[0].evidence.some((line) => line === "specification: default"),
      true,
    );
    assert.deepEqual(result.coverage, {});
    assert.equal(result.outcomes[0].basis, "fault");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bombadil refuses a stale trace file as evidence for this run", async (t) => {
  freezeBudgets(t);
  const dir = tempDir("bombadil-stale");
  const binary = path.join(dir, "bombadil");
  const trace = path.join(dir, "old-trace.jsonl");
  writeFileSync(trace, "{}\n", "utf8");
  // A trace an earlier run left behind, older than this run's start.
  const stale = new Date(Date.now() - 60_000);
  utimesSync(trace, stale, stale);
  writeExecutable(
    binary,
    `#!/bin/sh\necho "storing trace in ${trace}" >&2\necho "boom" >&2\nexit 3\n`,
  );

  try {
    const result = await withBombadilBinary(binary, () =>
      new BombadilAgent("bombadil", 2_000, undefined).execute(
        { web: "https://example.com" },
        agentContext(),
      ),
    );

    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].id, "bombadil-runtime-failed");
    assert.deepEqual(result.coverage, {});
    assert.equal(result.outcomes[0].basis, "fault");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a bombadil run that leaves no trace and no output is in doubt, not a plain failure", async (t) => {
  freezeBudgets(t);
  const dir = tempDir("bombadil-noop");
  const binary = path.join(dir, "bombadil");
  writeExecutable(binary, "#!/bin/sh\nexit 0\n");
  const receipts = tempDir("bombadil-noop-receipts");
  const context = () =>
    createRunContext({
      operationId: "test",
      effect: { effect: "mutating", scope: "target", reason: "agent contract test" },
      env: {
        ...process.env,
        TEST_CAPABILITIES_RECEIPTS_DIR: receipts,
        TEST_CAPABILITIES_RECEIPTS_EPHEMERAL: "1",
      },
      config: { mutation: { allowOrigins: ["https://example.com"] } },
    });

  try {
    // The process started, so "nothing happened" is not something the framework knows: the
    // receipt settles `unknown` and the finding says so instead of blaming the runtime.
    const result = await withBombadilBinary(binary, () =>
      new BombadilAgent("bombadil", 2_000, undefined).execute(
        { web: "https://example.com" },
        context(),
      ),
    );

    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].id, "bombadil-outcome-unknown");
    assert.equal(result.findings[0].severity, "critical");
    assert.deepEqual(result.coverage, {});
    assert.equal(result.outcomes[0].basis, "no_evidence");

    // and the in-doubt receipt blocks the next identical run until it is superseded
    const rerun = await withBombadilBinary(binary, () =>
      new BombadilAgent("bombadil", 2_000, undefined).execute(
        { web: "https://example.com" },
        context(),
      ),
    );
    assert.equal(rerun.findings[0].id, "bombadil-mutation-replay-refused");
    assert.match(rerun.findings[0].evidence[0], /--supersede-receipt /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(receipts, { recursive: true, force: true });
  }
});

test("bombadil records an exhausted budget as indeterminate instead of a violation", async (t) => {
  const clock = freezeBudgets(t);
  const dir = tempDir("bombadil-budget");
  const binary = path.join(dir, "bombadil");
  writeExecutable(binary, "#!/bin/sh\necho 'starting test' >&2\n: > \"$0.started\"\nsleep 600\n");

  try {
    const run = withBombadilBinary(binary, () =>
      new BombadilAgent("bombadil", 150, undefined).execute(
        { web: "https://example.com" },
        agentContext(),
      ),
    );
    // The fake wrote its marker after its output and now stalls: expire exactly its budget.
    await clock.until(() => existsSync(`${binary}.started`), run);
    await clock.expire(run, 150);
    const result = await run;

    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.coverage, {});
    assert.equal(result.outcomes[0].basis, "indeterminate");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("terminal-fuzzer runs its own command and reports its subject without claiming target evidence", async (t) => {
  freezeBudgets(t);
  const dir = tempDir("terminal-ok");
  const binary = path.join(dir, "bombadil");
  writeExecutable(binary, "#!/bin/sh\necho 'terminal test started' >&2\nexit 0\n");

  try {
    const result = await withBombadilBinary(binary, () =>
      new TerminalFuzzerAgent("terminal-fuzzer", 2_000, {
        command: "node",
        args: ["--version"],
      }).execute({}, agentContext()),
    );

    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.coverage, {});
    assert.equal(result.outcomes[0].basis, "no_evidence");
    assert.equal(result.observationSubject, "node");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("terminal-fuzzer reports a non-zero terminal exit as a runtime failure it cannot attribute", async (t) => {
  freezeBudgets(t);
  const dir = tempDir("terminal-nonzero");
  const binary = path.join(dir, "bombadil");
  writeExecutable(binary, "#!/bin/sh\necho 'terminal property check failed' >&2\nexit 4\n");

  try {
    const result = await withBombadilBinary(binary, () =>
      new TerminalFuzzerAgent("terminal-fuzzer", 2_000, undefined).execute(
        { cli: "node" },
        agentContext(),
      ),
    );

    // The terminal runner writes no trace and passes no --exit-on-violation, so nothing
    // distinguishes a property violation from a crash; the finding never claims one.
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].id, "terminal-fuzzer-runtime-failed");
    assert.equal(result.findings[0].severity, "critical");
    assert.match(result.findings[0].recommendation, /not attributed to a property violation/);
    assert.equal(result.observationSubject, "node");
    assert.deepEqual(result.coverage, {});
    assert.equal(result.outcomes[0].basis, "fault");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("surf agent turns a runtime failure into one finding that names the resolution path", async () => {
  const home = tempDir("surf-home");
  const previous = {
    home: process.env.HOME,
    bin: process.env.TEST_CAPABILITIES_SURF_BIN,
    path: process.env.PATH,
  };
  process.env.HOME = home;
  process.env.TEST_CAPABILITIES_SURF_BIN = "";
  process.env.PATH = path.dirname(process.execPath);

  try {
    const result = await new SurfAgent("surf").execute(
      { web: "https://example.com" },
      agentContext(),
    );
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].id, "surf-runtime-failed");
    assert.equal(result.findings[0].severity, "critical");
    assert.match(result.findings[0].recommendation, /TEST_CAPABILITIES_SURF_BIN/);
    assert.deepEqual(result.coverage, { userFlows: 0 });
  } finally {
    if (previous.home === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previous.home;
    }
    if (previous.bin === undefined) {
      delete process.env.TEST_CAPABILITIES_SURF_BIN;
    } else {
      process.env.TEST_CAPABILITIES_SURF_BIN = previous.bin;
    }
    process.env.PATH = previous.path;
    rmSync(home, { recursive: true, force: true });
  }
});

const { describeCliOutcome, describeLedgerRefusal, describeSurfRefusal, AGENT_EFFECTS } =
  await importRuntimeModule("core/operations/test/agent-findings.js");
const { classifyResult } = await importRuntimeModule("core/result-classification.js");
const { FrameworkError } = await importRuntimeModule("core/runtime-contract.js");

test("every agent type declares a class, and only the fuzzers may change a target", () => {
  assert.deepEqual(Object.keys(AGENT_EFFECTS).sort(), [
    "api-fuzzer",
    "bombadil",
    "cli-tester",
    "surf",
    "terminal-fuzzer",
  ]);
  for (const [type, declaration] of Object.entries(AGENT_EFFECTS)) {
    assert.equal(["read_only", "mutating"].includes(declaration.effect), true, type);
    assert.equal(declaration.reason.length > 0, true, type);
  }
  assert.equal(AGENT_EFFECTS["cli-tester"].effect, "read_only");
  assert.match(AGENT_EFFECTS["cli-tester"].reason, /assumed read-only, not verified/);
  assert.equal(AGENT_EFFECTS.surf.scope, "browser_session");
  assert.equal(AGENT_EFFECTS.bombadil.scope, "target");
  assert.equal(AGENT_EFFECTS["terminal-fuzzer"].scope, "target");
});

test("each ledger refusal renders as its own finding, never as a target fault", () => {
  const cases = [
    ["mutation_origin_not_allowed", "origin-not-allowed", /mutation\.allowOrigins/],
    ["mutation_replay_refused", "mutation-replay-refused", /still in doubt/],
    ["mutation_receipts_ephemeral", "receipts-ephemeral", /does not survive this run/],
    ["mutation_outcome_unknown", "outcome-unknown", /reported no outcome/],
    ["unclassified_error", "runtime-failed", /could not complete/],
  ];
  for (const [code, id, description] of cases) {
    const shape = describeLedgerRefusal(
      "web",
      "https://example.com",
      new FrameworkError(code, "refused"),
    );
    assert.equal(shape.id, id, code);
    assert.equal(shape.severity, "critical", code);
    assert.match(shape.description, description, code);
    assert.equal(shape.recommendation.length > 0, true, code);
  }
  assert.equal(
    describeLedgerRefusal("cli", "node", new Error("plain")).id,
    "runtime-failed",
    "an error with no registered code is still a runtime failure, never a violation",
  );
});

test("the surf and cli describers keep the basis axis out of the target's blame", () => {
  const surfNoEvidence = describeSurfRefusal(
    "https://example.com",
    classifyResult({ source: "surf", exitCode: 0, stdout: "", stderr: "" }),
  );
  assert.equal(surfNoEvidence.id, "no-evidence");
  assert.match(surfNoEvidence.recommendation, /absence of evidence, not a fault/);

  const surfUnclassifiable = describeSurfRefusal(
    "https://example.com",
    // a reply that claims success and carries an error is self-contradictory
    classifyResult({
      source: "surf",
      exitCode: 0,
      stdout: '{"success":true,"error":"boom"}',
      stderr: "",
    }),
  );
  assert.equal(surfUnclassifiable.id, "unclassifiable");

  const surfIndeterminate = describeSurfRefusal(
    "https://example.com",
    classifyResult({
      source: "surf",
      exitCode: null,
      stdout: "",
      stderr: "",
      timedOut: true,
      effect: "mutating",
    }),
  );
  assert.equal(surfIndeterminate.id, "outcome-unknown");
  assert.match(surfIndeterminate.recommendation, /Inspect the page by hand/);
  assert.equal(describeSurfRefusal("https://example.com", undefined).id, "runtime-failed");

  const cliContradiction = describeCliOutcome(
    "tool",
    "tool --help",
    // a declared JSON payload that does not parse: the declaration and the bytes disagree
    classifyResult(
      { source: "cli", exitCode: 0, stdout: "not json", stderr: "" },
      { payload: "json", declaredBy: "config:agents.cli.expect" },
    ),
    "agents.cli.expect",
  );
  assert.equal(cliContradiction.id, "unclassifiable");

  const cliIndeterminate = describeCliOutcome(
    "tool",
    "tool --help",
    classifyResult({
      source: "cli",
      exitCode: null,
      stdout: "",
      stderr: "",
      timedOut: true,
      effect: "mutating",
    }),
    "agents.cli.expect",
  );
  assert.equal(cliIndeterminate.id, "outcome-unknown");
});

test("a terminal fuzzer whose binary cannot be executed reports a definite failure", async () => {
  const receipts = tempDir("terminal-spawn-receipts");
  const result = await withBombadilBinary(path.join(tempDir("terminal-spawn"), "missing"), () =>
    new TerminalFuzzerAgent("terminal-fuzzer", 500, undefined).execute(
      { cli: "node" },
      createRunContext({
        operationId: "test",
        effect: { effect: "mutating", scope: "target", reason: "agent contract test" },
        env: {
          ...process.env,
          TEST_CAPABILITIES_RECEIPTS_DIR: receipts,
          TEST_CAPABILITIES_RECEIPTS_EPHEMERAL: "1",
        },
        config: { mutation: { allowOrigins: [] } },
      }),
    ),
  );

  // the process never started, so nothing happened: a `failed` receipt, not a locked key
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].id, "terminal-fuzzer-runtime-failed");
  assert.equal(result.observationSubject, "node");
  assert.match(result.findings[0].evidence[0], /could not be executed/);
  rmSync(receipts, { recursive: true, force: true });
});
