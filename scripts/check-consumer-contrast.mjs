import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mixed, specimen } from "../tests/helpers/contrast-fixture.mjs";
import { deny } from "../tests/helpers/deny-effects.mjs";
import { cli } from "./guide-contract.mjs";

// Only substitute pins from the independent synthetic fixture builder. Exercise the
// actual installed shim as well as the checkout. Never read or evaluate shell text.
export function checkConsumerContrast({ binPath, tempDir, run, runFailure, isolated }) {
  const cwd = mkdtempSync(path.join(tempDir, "contrast-"));
  const opts = { cwd, env: { ...isolated.env, NODE_OPTIONS: `--import=${deny}` } };
  const checkout = fileURLToPath(new URL("../bin/test-capabilities", import.meta.url));
  const files = new Map();
  function put(file, item) {
    writeFileSync(path.join(cwd, file), item.bytes, { flag: "wx", mode: 0o600 });
    files.set(file, item.bytes);
    return item;
  }
  const left = put("left.json", specimen(1, "A"));
  const right = put("right.json", specimen(2, "B", mixed));
  const repeat = put("reset.json", specimen(3, "A"));
  const split = put("split.json", specimen(4, "A", mixed));
  const pins = {
    LEFT_ID: left.runId,
    LEFT_HASH: left.sha256,
    RIGHT_ID: right.runId,
    RIGHT_HASH: right.sha256,
  };
  const argv = cli.contrast.split(" ").map((token) => pins[token] ?? token);
  function parity(args, code) {
    const invoke = (bin) => {
      const { status, stdout, stderr } = code
        ? runFailure(bin, args, new RegExp(code), opts)
        : run(bin, args, opts);
      assert.equal(status, code ? 1 : 0);
      assert.equal(stderr, "");
      return stdout;
    };
    const installed = invoke(binPath);
    assert.equal(installed, invoke(checkout));
    return installed;
  }
  for (const [file, item, outcome] of [
    ["right.json", right, "DIFFERENT"],
    ["reset.json", repeat, "NO_DIFFERENCE_SEEN"],
    ["split.json", split, "UNSTABLE"],
    ["left.json", left, "INCOMPARABLE"],
  ]) {
    const args = argv.map((token) => {
      if (token === "right.json") return file;
      if (token === right.runId) return item.runId;
      return token === right.sha256 ? item.sha256 : token;
    });
    const report = JSON.parse(parity(args));
    assert.equal(report.schemaVersion, "testcapabilities.contrast.v1");
    assert.equal(report.outcome, outcome);
    assert.equal(report.evidence.before[0].fileSha256, left.sha256);
    assert.equal(report.evidence.after[0].fileSha256, item.sha256);
    const text = parity(args.filter((t) => t !== "--json"));
    assert.ok(text.startsWith(`${outcome} |`));
    if (outcome === "DIFFERENT") {
      assert.match(text, /requested changed: .*hidden -> visible/);
      assert.match(text, /companion_1 changed: .*visible -> hidden/);
      assert.match(text, /\/sample\/errors\/afterClick/);
    }
  }
  for (const [args, code] of [
    [[...argv, "--execute"], "contrast_usage"],
    [argv.map((t) => (t === left.sha256 ? right.sha256 : t)), "witness_identity"],
    [argv.map((t) => (t === "right.json" ? "missing" : t)), "witness_file"],
  ]) {
    const { error } = JSON.parse(parity(args, code));
    assert.equal(error.code, code);
    assert.equal(error.details.authorization, "not_granted");
    assert.equal(error.details.evidence, null);
  }
  assert.deepEqual(readdirSync(cwd).sort(), [...files.keys()].sort());
  for (const [file, bytes] of files)
    assert.equal(readFileSync(path.join(cwd, file), "utf8"), bytes);
  console.log(
    "packed contrast: documented argv, four outcomes, JSON + text parity, refusals, effects denied: ok",
  );
}
