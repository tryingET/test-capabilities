import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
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
}
