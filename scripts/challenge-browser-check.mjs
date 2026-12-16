import assert from "node:assert/strict";
import * as fs from "node:fs";

// Expected local observations for the six public Open controls. Neither the
// spec nor the reader gets a scenario name or the collector's verdict.
const expectations = {
  // requested reveal, no exceptions, number of distinguishing assertions
  correction: ["fail_to_pass", "fail_to_pass", 2],
  suppression: ["both_fail", "fail_to_pass", 1],
  incidental: ["both_pass", "both_pass", 0],
  self: ["both_fail", "both_fail", 0],
  disagreement: ["withheld", "withheld", 0],
  missing: ["withheld", "withheld", 0],
};

// After independent reconciliation of every slot and stderr pin. Offline only.
export function checkChallenge({ dir, name, pins, hash, shim, run, contrast }) {
  const inbox = `${dir}/../challenge`;
  fs.mkdirSync(inbox, { mode: 0o700 });
  const save = (file, data) =>
    fs.writeFileSync(`${inbox}/${file}`, data, { mode: 0o600, flag: "wx", flush: true });
  const sidePins = (side) =>
    pins.filter((p) => p.side === side).map(({ runId, sha256 }) => ({ runId, sha256 }));
  const spec = {
    schemaVersion: "testcapabilities.challenge-spec.v1",
    before: sidePins("before"),
    candidate: sidePins("after"),
    button: hash("Open"),
    anchors: [hash("Panel"), hash("Hint")],
    assertions: ["page_loaded", "no_exceptions", "requested_reveal"],
  };
  save("checks.json", JSON.stringify(spec));
  const args = ["challenge", "checks.json"];
  for (const { side, file } of pins) {
    save(file, fs.readFileSync(`${dir}/${file}`));
    args.push(side === "before" ? "--against" : "--candidate", file);
  }
  function read(flags, file) {
    const result = run(shim, [...args, ...flags], inbox);
    save(file, result.stdout);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    return result.stdout;
  }
  const bytes = read(["--json"], "result.json");
  const report = JSON.parse(bytes);
  assert.equal(report.schemaVersion, "testcapabilities.challenge.v1");
  assert.equal(report.effect, "read_only");
  assert.equal(report.authorization, "not_granted");
  assert.equal(report.behavioralProof, "not_established");
  assert.equal(report.scopeMatches, true);
  assert.equal(report.specSha256, hash(JSON.stringify(spec)));
  assert.deepEqual(report.spec, spec);
  assert.deepEqual(report.contrast, contrast);
  assert.equal(report.outcome, contrast.outcome);
  const [reveal, errors, count] = expectations[name];
  const withheld = reveal === "withheld";
  assert.equal(report.counts.selected, 3);
  assert.equal(report.counts.distinguishes, count);
  assert.equal(report.counts.unavailable, withheld ? 3 : 0);
  assert.equal(report.counts.ineffective, withheld ? 0 : 3 - count);
  const unchanged = withheld ? "withheld" : "both_pass";
  const directions = {
    requested_reveal: reveal,
    no_exceptions: errors,
    page_loaded: unchanged,
    companion_1_visible: unchanged,
  };
  const text = read([], "result.txt");
  assert.equal(report.rows.length, 4);
  for (const [id, direction] of Object.entries(directions)) {
    const row = report.rows.find((r) => r.id === id);
    assert.equal(row.direction, direction);
    assert.equal(row.selected, spec.assertions.includes(id));
    const power = withheld
      ? "unavailable"
      : direction === "fail_to_pass"
        ? "distinguishes"
        : "ineffective";
    assert.equal(row.power, power);
    const line = text.split("\n").find((s) => s.startsWith(`${id} (`));
    assert.ok(line.endsWith(`${direction}, ${power}`));
    for (const side of ["before", "candidate"]) {
      const entries = row[side].samples;
      assert.equal(entries.length, spec[side].length);
      for (const { runId, sha256 } of spec[side]) {
        const sample = entries.find((s) => s.runId === runId);
        assert.equal(sample.fileSha256, sha256);
        const { file } = pins.find((p) => p.runId === runId);
        const doc = JSON.parse(fs.readFileSync(`${dir}/${file}`, "utf8"));
        for (const pointer of sample.locators) {
          assert.ok(line.includes(pointer));
          assert.notEqual(
            pointer
              .slice(1)
              .split("/")
              .reduce((o, k) => o[k], doc),
            undefined,
          );
        }
        if (id === "page_loaded") assert.equal(sample.status, "pass");
      }
    }
  }
  const requested = report.rows.find((r) => r.id === "requested_reveal");
  if (name === "suppression") assert.equal(requested.candidate.status, "fail");
  if (withheld) assert.equal(requested.candidate.status, "unavailable");
  console.log(
    `PASS: challenge ${name} | reveal ${reveal}, exceptions ${errors} | ${count}/3 | ${hash(bytes)}`,
  );
}
