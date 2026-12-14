import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import process from "node:process";
import {
  checkboxOrigin,
  checkboxSpecSha256,
  runCheckboxProbe,
} from "../dist/core/bombadil-runtime.js";

const digest = (data) => createHash("sha256").update(data).digest("hex");
const fileDigest = (file) => digest(readFileSync(file));
assert.equal(process.cwd(), "/proof");
assert.deepEqual(Object.keys(networkInterfaces()), ["lo"]);
assert.equal(process.env.TEST_CAPABILITIES_BOMBADIL_BIN, "/proof/bombadil");
const binary = fileDigest("/proof/bombadil");
assert.equal(binary, "5a776ff47bf7408dda3878abd13b8e7757bdf05ec3a7249fcb95b9764181023f");
const original = readFileSync("examples/bombadil-rich/site/index.html", "utf8");
assert.equal(digest(original), "4c6f149ed4286ecb7414ccb63e1187fe894eaedd04b2172528c58e0ec6c48bf2");
const assignment = `confirmOutput.textContent = \`Ready: \${confirmBox.checked}\`;`;
assert.equal(original.split(assignment).length, 2);
const broken = original.replace(assignment, 'confirmOutput.textContent = "Ready: false";');
let page = broken;
let requests = 0;
const server = createServer((req, res) => {
  if (
    req.method !== "GET" ||
    req.url !== "/" ||
    req.headers.host !== new URL(checkboxOrigin).host
  ) {
    res.writeHead(404).end();
    return;
  }
  requests++;
  res
    .writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
    .end(page);
});
await new Promise((resolve, reject) =>
  server.once("error", reject).listen(8123, "127.0.0.1", resolve),
);
const records = [];
async function probe(phase, target, replay) {
  page = target;
  requests = 0;
  const dir = `/proof/${phase}`;
  mkdirSync(dir);
  const output = `${dir}/out.bin`;
  const input = replay ? "/proof/fault/out.bin" : undefined;
  if (input) assert.equal(fileDigest(input), records[0].traceSha256);
  const env = { ...process.env, HOME: dir, TMPDIR: dir };
  const run = await runCheckboxProbe(env, output, input);
  if (input) assert.equal(fileDigest(input), records[0].traceSha256);
  const fault = page === broken;
  assert.equal(
    run.status,
    fault ? "violation" : "completed",
    `${phase}: ${run.status} (${run.diagnostic})`,
  );
  assert.equal(run.exitCode, fault ? 2 : 0);
  assert.equal(run.diagnostic, undefined);
  assert.equal(run.usedDefaultSpecification, false);
  assert.equal(run.dialect, "0.8.1");
  assert.equal(run.binaryProvider, "explicit_bin");
  assert.deepEqual(run.command, [
    process.env.TEST_CAPABILITIES_BOMBADIL_BIN,
    "browser",
    "test",
    "--output-path",
    output,
    ...(input ? ["--reproduce", input] : ["--time-limit", "1s", "--exit-on-violation"]),
    "--headless",
    checkboxOrigin,
    "/proof/examples/bombadil-rich/checkbox.ts",
  ]);
  assert.ok(requests > 0);

  assert.equal(run.tracePath, output);
  assert.ok(run.checkbox && run.traceSummary);
  const { states, actions, violations } = run.traceSummary;
  assert.equal(violations, Number(fault));
  assert.equal(run.checkbox.violation, fault ? "checkboxMatchesReady" : null);
  assert.deepEqual(run.checkbox.firstToggle, [true, `Ready: ${!fault}`]);
  assert.ok(run.checkbox.checkedStates >= 1);
  assert.equal(states, actions + 1);
  assert.ok(actions >= 1);
  if (fault || input) assert.equal(actions, 1);
  const { traceSha256 } = run.checkbox;
  assert.equal(fileDigest(output), traceSha256);
  assert.ok(!records.some((prior) => prior.traceSha256 === traceSha256));
  records.push({
    phase,
    targetSha256: digest(page),
    inputSha256: input && records[0].traceSha256,
    requests,
    exit: run.exitCode,
    bytes: run.traceBytes,
    ...run.traceSummary,
    ...run.checkbox,
  });
}
try {
  await probe("fault", broken, false);
  await probe("faultReplay", broken, true);
  await probe("restoredReplay", original, true);
  await probe("fresh", original, false);
  console.log(
    JSON.stringify({ binary, spec: checkboxSpecSha256, origin: checkboxOrigin, records }),
  );
} finally {
  server.close();
}
