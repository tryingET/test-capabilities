import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export function checkConsumerDiscovery({
  binPath,
  tempDir,
  nodeOnlyBin,
  packedFiles,
  run,
  runFailure,
}) {
  // Do not let the source checkout, a developer profile or external tools answer for the tarball.
  const emptyHome = mkdtempSync(path.join(tempDir, "discovery-"));
  const isolated = {
    cwd: emptyHome,
    env: {
      HOME: emptyHome,
      PATH: nodeOnlyBin,
      TMPDIR: tempDir,
      NODE_DISABLE_COMPILE_CACHE: "1",
      FORCE_COLOR: "0",
    },
  };
  const discovery = run(binPath, ["capabilities", "--json"], isolated);
  assert.equal(discovery.stderr, "");
  const catalog = JSON.parse(discovery.stdout);
  assert.equal(catalog.schemaVersion, "testcapabilities.capabilities.v1");
  assert.ok(packedFiles.includes(`schemas/${catalog.schemaVersion}.schema.json`));
  assert.deepEqual(catalog.assessment, {
    configured: "not_checked",
    operational: "not_checked",
    proven: "not_checked",
  });
  const library = run(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import { discoverCapabilities } from "test-capabilities"; console.log(JSON.stringify(discoverCapabilities(), null, 2));',
    ],
    isolated,
  );
  assert.equal(discovery.stdout, library.stdout);
  assert.match(
    run(binPath, ["test", "--help"], isolated).stdout,
    /--autonomous\s+\[unsupported compatibility\]/,
  );
  assert.equal(
    catalog.sensors.find((row) => row.name === "terminal-fuzzer").support,
    "experimental",
  );
  assert.equal(catalog.sensors.find((row) => row.name === "api-fuzzer").support, "unsupported");
  assert.equal(catalog.routes.find((row) => row.command === "quantum").support, "parked");
  for (const command of ["predict", "visualize", "report"]) {
    assert.equal(catalog.routes.find((row) => row.command === command).kind, "compatibility");
    runFailure(binPath, [command], /\[unsupported_command\]/, isolated);
  }
  for (const flag of ["--autonomous", "--self-heal"]) {
    const refusal = runFailure(binPath, ["test", flag, "--json"], /unsupported_option/, isolated);
    assert.equal(JSON.parse(refusal.stdout).error.code, "unsupported_option");
  }
  assert.deepEqual(readdirSync(emptyHome), []);

  const project = mkdtempSync(path.join(tempDir, "inspect-"));
  const local = { ...isolated, cwd: project };
  writeFileSync(
    path.join(project, "package.json"),
    '{"bin":"./tool","scripts":{"dev":"private-marker"}}',
  );
  const inspection = run(binPath, ["inspect", ".", "--json"], local);
  assert.equal(inspection.stderr, "");
  assert.doesNotMatch(inspection.stdout, /private-marker/);
  const hints = JSON.parse(inspection.stdout);
  assert.equal(hints.schemaVersion, "testcapabilities.inspect.v1");
  assert.ok(packedFiles.includes(`schemas/${hints.schemaVersion}.schema.json`));
  assert.equal(hints.status, "ambiguous");
  assert.equal(hints.executableCandidates[0].evidence, "./package.json#bin");
  assert.equal(hints.authorization, "not_granted");
  assert.equal(hints.targetEvidence, "not_checked");
  assert.match(run(binPath, ["inspect", "--help"], local).stdout, /Effect: read_only/);
  assert.equal(
    run(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        'import { inspectProject } from "test-capabilities"; console.log(JSON.stringify(inspectProject(), null, 2));',
      ],
      local,
    ).stdout,
    inspection.stdout,
  );
  runFailure(binPath, ["inspect", "..", "--json"], /inspect_root_invalid/, local);
  const ambiguous = JSON.parse(run(binPath, ["plan", ".", "--json"], local).stdout);
  assert.ok(ambiguous.stopReasons.includes("project_ambiguous"));
  assert.equal(ambiguous.candidate, null);
  assert.deepEqual(readdirSync(project), ["package.json"]);

  // Use the installed package, with only the Node shim on PATH. The preflight must
  // neither run the target nor rely on optional tools in the developer environment.
  const config = path.join(tempDir, "consumer-smoke.yaml");
  const doctor = ["doctor", "--for", "test", "--config", config, "--json"];
  const ready = JSON.parse(run(binPath, [...doctor, "--target", "node"], isolated).stdout);
  assert.equal(ready.preflight.schemaVersion, "testcapabilities.doctor-test.v1");
  assert.ok(packedFiles.includes(`schemas/${ready.preflight.schemaVersion}.schema.json`));
  assert.equal(ready.preflight.status, "ready");
  assert.equal(ready.preflight.authorization, "not_granted");
  assert.equal(ready.preflight.targetEvidence, "not_checked");
  const blocked = runFailure(
    binPath,
    [...doctor, "--target", "./absent"],
    /cli_not_executable/,
    isolated,
  );
  assert.equal(blocked.status, 1);
  assert.equal(JSON.parse(blocked.stdout).preflight.status, "blocked");
  assert.deepEqual(readdirSync(emptyHome), []);

  // Use a private copy for drift. Compare with a separately invoked, controlled
  // --help observation of this same installed CLI, not an exit code or preflight.
  const planned = path.join(tempDir, "planned.yaml");
  writeFileSync(planned, readFileSync(config));
  const getPlan = () =>
    JSON.parse(run(binPath, ["plan", "--config", planned, "--json"], isolated).stdout);
  const plan = getPlan();
  assert.equal(plan.schemaVersion, "testcapabilities.plan.v1");
  assert.ok(packedFiles.includes(`schemas/${plan.schemaVersion}.schema.json`));
  assert.equal(plan.status, "ready");
  assert.equal(plan.targetEvidence, "not_checked");
  assert.equal(plan.authorization, "not_granted");
  assert.deepEqual(plan.stopReasons, ["authorization_required"]);
  const { argv } = plan.candidate;
  assert.deepEqual(argv, ["test", `--config=${planned}`, argv[2], "--json"]);
  assert.match(argv[2], /^--expect-plan=[0-9a-f]{64}$/);
  assert.deepEqual(readdirSync(emptyHome), []);
  const actual = JSON.parse(run(binPath, argv, isolated).stdout);
  assert.ok(actual.runId);
  assert.deepEqual(actual.effect, plan.testEffect);
  assert.equal(actual.summary.determination.value, "verified");
  assert.deepEqual(
    Object.values(actual.effectiveConfig.agents).map((a) => a.type),
    plan.agents.map((a) => a.type),
  );
  assert.equal(actual.input.expectPlan, argv[2].split("=")[1]);

  // One new authorized local --help probe, then only offline reads of its redacted result.
  const capture = run(binPath, [...argv, "--capture"], isolated);
  const saved = JSON.parse(capture.stdout);
  const pins = JSON.parse(capture.stderr);
  assert.notEqual(saved.runId, actual.runId);
  assert.deepEqual(pins, {
    runId: saved.runId,
    sha256: createHash("sha256").update(capture.stdout).digest("hex"),
  });
  assert.doesNotMatch(capture.stdout + capture.stderr, /Consumer CLI Smoke|planned\.yaml/);
  assert.equal(saved.schemaVersion, "testcapabilities.saved-result.v1");
  assert.ok(packedFiles.includes(`schemas/${saved.schemaVersion}.schema.json`));
  const file = path.join(tempDir, "consumer.saved.json");
  writeFileSync(file, capture.stdout, { mode: 0o600, flag: "wx" });
  const explain = ["explain", file, "--json", "--sha256", pins.sha256, "--run-id"];
  const report = JSON.parse(run(binPath, [...explain, pins.runId], isolated).stdout);
  assert.equal(report.schemaVersion, "testcapabilities.explain.v1");
  assert.ok(packedFiles.includes(`schemas/${report.schemaVersion}.schema.json`));
  assert.deepEqual(report.saved, saved);
  assert.equal(report.saved.determination.value, "verified");
  assert.deepEqual(report.saved.observed.steps, [
    { source: "cli", class: "success", basis: "evidence" },
  ]);
  assert.equal(report.scope, "historical_only");
  assert.equal(report.authorization, "not_granted");
  runFailure(binPath, [...explain, randomUUID()], /saved_result_identity/, isolated);
  writeFileSync(file, capture.stdout.slice(0, -1));
  runFailure(binPath, [...explain, pins.runId], /saved_result_invalid/, isolated);

  writeFileSync(
    planned,
    readFileSync(config, "utf8").replace("Consumer CLI Smoke", "Changed suite"),
  );
  runFailure(binPath, argv, /plan_mismatch/, isolated);
  writeFileSync(
    planned,
    "version: '2.0'\nname: missing\ntargets: {cli: './absent'}\nagents: {cli: {type: cli-tester}}\n",
  );
  const missing = getPlan();
  assert.ok(missing.stopReasons.includes("cli_not_executable"));
  assert.equal(missing.candidate, null);

  // Repeat the full retention matrix through the installed executable. No source
  // runtime roots, inherited profiles, project files or ledger from other checks.
  const controls = new URL("../tests/last_result_contract.test.mjs", import.meta.url).pathname;
  run(process.execPath, ["--test", controls], {
    ...isolated,
    env: { ...isolated.env, AX_PACKED_BIN: binPath },
  });
  assert.deepEqual(readdirSync(emptyHome), []);
}
