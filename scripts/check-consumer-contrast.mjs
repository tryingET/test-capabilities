import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mixed, sha, specimen } from "../tests/helpers/contrast-fixture.mjs";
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
  const substitute = (command) => command.split(" ").map((token) => pins[token] ?? token);
  const argv = substitute(cli.contrast);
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
  function preflight(args, reason) {
    const r = JSON.parse(parity(args, reason));
    const status = reason ? "blocked" : "ready";
    assert.equal(r.schemaVersion, "testcapabilities.contrast-readiness.v1");
    assert.equal(r.command, args[0]);
    assert.equal(r.status, status);
    assert.equal(r.authorization, "not_granted");
    assert.equal(r.effect, "read_only");
    assert.equal(r.comparison, "not_performed");
    assert.equal(r.blockers[0]?.code, reason);
    assert.match(r.nextStep.instruction, /never retry/);
    const text = parity(
      args.filter((t) => t !== "--json"),
      reason,
    );
    assert.ok(text.startsWith(`${r.command} | contrast ${status} | prerequisites only, no result`));
    return r;
  }
  preflight(substitute(cli.contrastInspect), "independent_pins_required");
  assert.deepEqual(substitute(cli.contrastPlan), ["plan", "--for", ...argv]);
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
    const reports = ["plan", "doctor"].map((mode) =>
      preflight([mode, "--for", ...args], outcome === "INCOMPARABLE" ? "duplicate_run" : undefined),
    );
    const report = JSON.parse(parity(args));
    for (const prerequisite of reports) assert.deepEqual(prerequisite.checks, report.checks);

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
    for (const mode of ["doctor", "plan"]) {
      assert.equal(preflight([mode, "--for", ...args], code).evidence, null);
    }
    const { error } = JSON.parse(parity(args, code));

    assert.equal(error.code, code);
    assert.equal(error.details.authorization, "not_granted");
    assert.equal(error.details.evidence, null);
  }
  function refusalText(args, code) {
    const invoke = (bin) => {
      const human = args.filter((arg) => arg !== "--json");
      const { status, stderr, stdout } = runFailure(bin, human, new RegExp(code), opts);
      assert.equal(status, 1);
      assert.equal(stdout, "");
      assert.match(stderr, /read_only.*never retry/);
      return stderr;
    };
    assert.equal(invoke(binPath), invoke(checkout));
  }
  const checks = {
    schemaVersion: "testcapabilities.challenge-spec.v1",
    before: [{ runId: left.runId, sha256: left.sha256 }],
    candidate: [{ runId: right.runId, sha256: right.sha256 }],
    button: sha("Redeem 18"),
    anchors: [sha("Discount 18"), sha("Subtotal 18")],
    assertions: ["page_loaded", "no_exceptions", "requested_reveal"],
  };
  put("checks.json", { bytes: JSON.stringify(checks) });
  put("bad.json", { bytes: JSON.stringify({ ...checks, execute: true }) });
  const challenge = substitute(cli.challenge);
  const result = JSON.parse(parity(challenge));
  assert.equal(result.schemaVersion, "testcapabilities.challenge.v1");
  assert.equal(result.specSha256, sha(files.get("checks.json")));
  assert.equal(result.counts.distinguishes, 2);
  assert.equal(result.counts.ineffective, 1);
  assert.equal(result.counts.selected, 3);
  const text = parity(challenge.slice(0, -1));
  assert.match(text, /requested_reveal .*fail_to_pass, distinguishes/);
  assert.match(text, /companion_1_visible \(diagnostic\).*pass_to_fail, distinguishes/);
  assert.match(text, /page_loaded .*both_pass, ineffective/);
  for (const [args, code] of [
    [[...challenge, "--execute"], "challenge_usage"],
    [["challenge", "bad.json", ...challenge.slice(2)], "challenge_spec"],
    [["challenge", "absent.json", ...challenge.slice(2)], "challenge_file"],
  ]) {
    refusalText(args, code);
    const { error } = JSON.parse(parity(args, code));
    assert.equal(error.code, code);
    assert.equal(error.details.authorization, "not_granted");
    assert.equal(error.details.evidence, null);
  }
  assert.deepEqual(readdirSync(cwd).sort(), [...files.keys()].sort());
  for (const [file, bytes] of files)
    assert.equal(readFileSync(path.join(cwd, file), "utf8"), bytes);
  // Mutate only this disposable synthetic fixture, after both readers checked
  // the original bytes. Keep the run ID; only the full-file pin can catch this.
  const changed = specimen(2, "B");
  assert.equal(changed.runId, right.runId);
  assert.notEqual(changed.sha256, right.sha256);
  const fixture = path.join(cwd, "right.json");
  writeFileSync(fixture, changed.bytes);
  for (const mode of ["plan", "doctor"]) {
    assert.equal(preflight([mode, "--for", ...argv], "witness_identity").evidence, null);
  }
  assert.equal(JSON.parse(parity(argv, "witness_identity")).error.details.side, "after");
  refusalText(challenge, "witness_identity");
  const failure = JSON.parse(parity(challenge, "witness_identity"));
  assert.equal(failure.error.details.side, "candidate");
  console.log("packed challenge: README command, both formats, mixed regression, refusals: ok");
  assert.equal(readFileSync(fixture, "utf8"), changed.bytes);
  console.log(
    "packed contrast: doctor + plan preflight, documented argv, four outcomes, JSON + text parity, refusals, effects denied: ok",
  );
}
