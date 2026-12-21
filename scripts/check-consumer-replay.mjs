import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Packed-consumer smoke: every run is a child process on the product's real budgets (AK11338).
// The fake must answer --version within 3000 ms and finish the replay within the configured
// duration. A replay gets no startup allowance and never passes the duration to the binary, so
// the duration is only the watchdog. No assertion waits for a budget to expire.
export function checkConsumerReplay({ binPath, tempDir, externalToolEnv }) {
  const origin = "http://127.0.0.1:5182";
  const config = {
    version: "2.0",
    name: "Replay",
    receipts: { dir: "./receipts", ephemeral: true },
    targets: { web: origin },
    mutation: { allowOrigins: [origin] },
    agents: {
      web: {
        enabled: true,
        type: "bombadil",
        duration: "30s",
        bombadil: { reproduceTrace: "input", outputPath: "out" },
      },
    },
  };
  for (const [surface, mode, exit, bytes] of [
    ["json", "sampleA", 2, 12881],
    ["api", "sampleB", 0, 32210],
    ["human", "sampleA", 2, 12881],
    ["capture", "sampleB", 0, 32210],
    ["unknown", "silent", 0, 0],
  ]) {
    const cwd = mkdtempSync(path.join(tempDir, "replay-"));
    const fake = path.join(cwd, "fake.mjs");
    copyFileSync(new URL("../tests/helpers/modern-bombadil.mjs", import.meta.url), fake);
    chmodSync(fake, 0o700);
    writeFileSync(path.join(cwd, "input"), "input");
    writeFileSync(path.join(cwd, "config.yaml"), JSON.stringify(config));
    const opts = {
      cwd,
      encoding: "utf8",
      env: {
        ...externalToolEnv,
        TEST_CAPABILITIES_BOMBADIL_BIN: fake,
        FAKE_CASE: mode,
        FAKE_EXIT: String(exit),
      },
    };
    const run =
      surface === "api"
        ? spawnSync(
            process.execPath,
            [
              "--input-type=module",
              "-e",
              `import {createTestCapabilities} from 'test-capabilities'; console.log(JSON.stringify({result:await createTestCapabilities(${JSON.stringify(config)}).run()}))`,
            ],
            opts,
          )
        : spawnSync(
            binPath,
            [
              "test",
              "--config",
              "config.yaml",
              ...(surface === "human" ? [] : ["--json"]),
              ...(surface === "capture" ? ["--capture"] : []),
            ],
            opts,
          );
    assert.equal(run.status, surface === "api" ? 0 : 1, run.stderr);
    if (surface === "human")
      assert.match(run.stdout, /12881 replay trace bytes.*unverified.*do not retry/i);
    else if (surface === "capture") {
      const { runId, sha256 } = JSON.parse(run.stderr);
      writeFileSync(path.join(cwd, "saved"), run.stdout);
      const historical = spawnSync(
        binPath,
        ["explain", "saved", "--run-id", runId, "--sha256", sha256, "--json"],
        opts,
      );
      assert.equal(historical.status, 0, historical.stderr);
      const report = JSON.parse(historical.stdout);
      assert.equal(report.scope, "historical_only");
      assert.equal(report.authorization, "not_granted");
      assert.equal(report.saved.observed.steps[0].replayBytes, bytes);
      assert.match(report.uncertainty.join(" "), /32210 replay trace bytes.*unverified/);
    } else {
      const { result } = JSON.parse(run.stdout);
      assert.equal(result.passed, false);
      assert.equal(result.mutations[0].outcome, bytes ? "applied" : "unknown");
      const step = result.outcomes[0];
      assert.equal(step.class, bytes ? "unverified_replay" : "empty");
      assert.equal(step.basis, "no_evidence");
      assert.equal(step.payload.bytes, bytes);
      assert.equal(step.payload.empty, !bytes);
    }
    const calls = readFileSync(`${fake}.calls`, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(calls.filter((args) => args.includes("--reproduce")).length, 1);
    assert.equal(calls.filter((args) => args[0] === "trace").length, 0);
  }
}
