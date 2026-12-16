import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { createFakeSurf } from "../tests/helpers/fake-surf.mjs";
import { checkConsumerContrast } from "./check-consumer-contrast.mjs";
import { checkGuides } from "./check-guides.mjs";
import { cli, quickSuite, webSuite } from "./guide-contract.mjs";

// Read what the user receives, not an identically named file in the source tree. Also
// check the inverse: the agent instructions themselves are explicitly checkout-only.
export function checkGuidePackage(root, packedFiles) {
  const packed = new Set(packedFiles);
  const source = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const installed = (file) => {
    assert.ok(packed.has(file), `missing from tarball: ${file}`);
    const location = path.join(root, file);
    assert.equal(realpathSync(location), location, `not a self-contained file: ${file}`);
    return readFileSync(location, "utf8");
  };
  for (const file of packed) {
    assert.doesNotMatch(file, /^(?:src|docs|prompts|flows|external|scripts)\//);
  }
  const pkg = JSON.parse(installed("package.json"));
  assert.equal(pkg.name, "test-capabilities");
  assert.equal(pkg.version, JSON.parse(source("package.json")).version);
  checkGuides((file) => {
    if (file === "package.json") return installed(file);
    if (file === "README.md" || file === "examples/demo/README.md") {
      const text = installed(file);
      assert.equal(text, source(file), `${file}: installed guide differs from this revision`);
      for (const [, href] of text.matchAll(/\]\(([^)]+)\)/g)) {
        const target = path.posix.join(path.posix.dirname(file), href.split("#")[0]);
        assert.ok(installed(target), `${file}: link unavailable offline: ${href}`);
      }
      return text;
    }
    assert.ok(!packed.has(file) && !existsSync(path.join(root, file)), `checkout only: ${file}`);
    return source(file);
  });
  for (const file of [
    "bin/test-capabilities",
    "test-capabilities.yaml",
    "examples/demo/witness.mjs",
    "examples/demo/pairs.mjs",
    "examples/demo/pair-fixtures.mjs",
    "examples/demo/pair-pipe.mjs",
    "schemas/testcapabilities.pairs.v1.schema.json",

    "schemas/testcapabilities.challenge.v1.schema.json",
    "schemas/testcapabilities.challenge-spec.v1.schema.json",
    "schemas/testcapabilities.contrast.v1.schema.json",
    "schemas/testcapabilities.contrast-readiness.v1.schema.json",
    "schemas/testcapabilities.witness.v1.schema.json",
    "schemas/testcapabilities.witness-report.v1.schema.json",
    "examples/demo/cli-demo.mjs",
    "examples/demo/test-capabilities.yaml",
  ]) {
    assert.equal(installed(file), source(file), `${file}: installed fixture drift`);
  }
}

export function checkSmoke(result) {
  const [step] = result.result.observations;
  assert.equal(step.protocol, "observation.v1");
  assert.equal(step.kind, "smoke");
  assert.equal(step.status, "passed");
  assert.equal(step.outcome.source, "cli");
  assert.equal(step.outcome.basis, "evidence");
  assert.deepEqual(result.summary.coverage.unmeasuredDimensions, ["userFlows", "apiEndpoints"]);
  assert.equal(result.summary.determination.value, "verified");
}

// No shell, Markdown, generated candidate or user input as code. Substitute only
// independently checked pins and require the complete candidate to match before dispatch.
export function checkGuideCommands({ binPath, tempDir, run, runFailure, isolated }) {
  const cwd = mkdtempSync(path.join(tempDir, "guide-"));
  const clean = { ...isolated, cwd };
  const read = (file) => readFileSync(path.join(cwd, file), "utf8");
  const write = (file, bytes) =>
    writeFileSync(path.join(cwd, file), bytes, { flag: "wx", mode: 0o600 });
  const execute = (args, options = clean) => run(binPath, args.split(" "), options);
  const json = (args, options) => JSON.parse(execute(args, options).stdout);
  const refuse = (args, code, options = clean) => {
    const result = runFailure(binPath, args.split(" "), new RegExp(code), options);
    assert.equal(result.status, 1, args);
    return JSON.parse(result.stdout);
  };
  function captureAndExplain(args, options, source, explain) {
    const result = execute(args, options);
    const { runId, sha256 } = JSON.parse(result.stderr);
    assert.match(runId, /^[0-9a-f-]{36}$/);
    assert.equal(sha256, createHash("sha256").update(result.stdout).digest("hex"));
    write(`${source}.json`, result.stdout);
    const report = json(explain.replace("ID", runId).replace("HASH", sha256));
    assert.equal(report.scope, "historical_only");
    assert.equal(report.authorization, "not_granted");
    const { saved } = report;
    assert.deepEqual(saved, JSON.parse(result.stdout));
    assert.equal(saved.runId, runId);
    assert.equal(saved.determination.value, "verified");
    assert.ok(
      saved.observed.steps.some(
        (s) => s.source === source && s.basis === "evidence" && s.class === "success",
      ),
    );
    assert.equal(saved.observed.effectUnresolved, false);
    return saved;
  }

  checkConsumerContrast({ binPath, tempDir, run, runFailure, isolated });
  const noProject = json(cli.project);
  assert.equal(noProject.candidate, null);
  assert.equal(noProject.status, "blocked");
  assert.match(execute(cli.preview).stdout, /cli: 'node'/);
  assert.deepEqual(readdirSync(cwd), []);
  execute(cli.init);
  assert.match(read("cli.yaml"), /type: cli-tester/);
  const blocked = refuse(cli.blocked, "cli_not_executable");
  assert.equal(blocked.preflight.status, "blocked");
  assert.equal(blocked.preflight.authorization, "not_granted");
  assert.equal(blocked.preflight.targetEvidence, "not_checked");
  const { preflight } = json(cli.preflight);
  assert.equal(preflight.status, "ready");
  assert.equal(preflight.authorization, "not_granted");
  const plan = json(cli.plan);
  assert.equal(plan.status, "ready");
  assert.deepEqual(plan.stopReasons, ["authorization_required"]);
  const { argv } = plan.candidate;
  assert.deepEqual(argv, ["test", "--config=cli.yaml", argv[2], "--json"]);
  assert.match(argv[2], /^--expect-plan=[0-9a-f]{64}$/);
  const capture = cli.capture.replace("DIGEST", argv[2].split("=")[1]);
  assert.deepEqual(capture.split(" "), [...argv, "--capture"]);
  const saved = captureAndExplain(capture, clean, "cli", cli.explain);
  assert.equal(plan.testEffect.effect, "read_only");
  assert.equal(saved.effect, plan.testEffect.effect);

  // Distinct fixture cases: no uncertain work is retried or superseded.
  write("test-capabilities.yaml", quickSuite);
  assert.match(execute(cli.quick).stdout, /Coverage gaps: userFlows, apiEndpoints/);
  const quick = json(`${cli.quick} --json`);
  assert.equal(quick.input.quick, true);
  checkSmoke(quick);
  for (const [file, suite, code] of [
    [
      "prediction.yaml",
      quickSuite.replace("prediction: false", "prediction: true"),
      "unsupported_intelligence",
    ],
    ["api.yaml", quickSuite.replace("cli-tester", "api-fuzzer"), "unsupported_agent_type"],
  ]) {
    write(file, suite);
    assert.equal(refuse(`test --config ${file} --json`, code).error.code, code);
  }

  mkdirSync(path.join(cwd, "tests"));
  const original = "test('login', async () => { await page.locator('#old-login').click(); });\n";
  write("tests/login.spec.ts", original);
  execute(cli.heal);
  assert.equal(read("tests/login.spec.ts"), original);
  execute(cli.propose);
  const verification = JSON.parse(read("verification.json"));
  assert.equal(verification.artifact_kind, "test-capabilities.heal.verification");
  assert.equal(verification.verification.proposalCount, 1);
  assert.equal(verification.mutation.mode, "dry_run");
  assert.equal(verification.mutation.applied_count, 0);
  assert.equal(verification.mutation.external_checkpoint_required_for_apply, true);
  assert.equal(read("tests/login.spec.ts"), original);

  write("web.yaml", webSuite);
  assert.equal(refuse(cli.webDoctor, "surf_missing").preflight.status, "blocked");
  const fixture = createFakeSurf({ helpHeader: "surf v2.20.0" });
  const web = { cwd, env: { ...clean.env, TEST_CAPABILITIES_SURF_BIN: fixture.path } };
  try {
    for (const action of ["assert", "compare", "replay"]) {
      const result = refuse(`surf ${action} --json`, "unsupported_surf_action", web);
      assert.equal(result.error.code, "unsupported_surf_action");
      assert.deepEqual(result.error.details.values, [action]);
    }
    assert.equal(
      refuse(`${cli.explore} --file nope`, "unsupported_option", web).error.code,
      "unsupported_option",
    );
    const webPlan = json(cli.webPlan, web);
    assert.equal(webPlan.status, "unknown");
    assert.ok(webPlan.stopReasons.includes("web_unprobed"));
    assert.equal(webPlan.candidate, null);
    assert.deepEqual(fixture.calls(), []);
    assert.equal(json(cli.webDoctor, web).preflight.status, "ready");
    assert.deepEqual(
      fixture.calls().map(([op]) => op),
      ["--help-full", "doctor"],
    );
    const surf = captureAndExplain(cli.webCapture, web, "surf", cli.webExplain);
    assert.notEqual(surf.runId, saved.runId);
    assert.deepEqual(
      fixture.calls().filter(([op]) => op === "tab.new"),
      [["tab.new", "http://127.0.0.1:4173/"]],
    );
    assert.ok(fixture.calls().some(([op]) => op === "tab.close"));
    const before = fixture.calls().length;
    const explore = json(cli.explore, web);
    assert.equal(explore.operationId, "surf.explore");
    assert.equal(explore.effect.effect, "read_only");
    assert.deepEqual(explore.mutations, []);
    assert.deepEqual(explore.result.args, ["tab.new", "http://127.0.0.1:4173/"]);
    assert.deepEqual(
      fixture
        .calls()
        .slice(before)
        .map(([op]) => op),
      ["--help-full", "tab.new", "wait.ready", "js", "js", "tab.close"],
    );
  } finally {
    fixture.cleanup();
  }
  console.log(
    "packed guides: CLI blocked/ready, capture + offline pins, quick, refusals, dry-run, fake Surf only: ok",
  );
}
