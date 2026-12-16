// Linux development fixture only. Not a CLI route, reader, generic runner or replay API.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";

import { fileURLToPath, pathToFileURL } from "node:url";
import {
  cases,
  checkStart,
  fixture,
  instrument,
  recipe,
  reconcile,
  sha,
} from "./pair-fixtures.mjs";
import { sandbox, transport } from "./pair-pipe.mjs";
import { observeOpen } from "./witness.mjs";

const dir = "pairs";
const reader = fileURLToPath(new URL("../../bin/test-capabilities", import.meta.url));
const budgets = { slots: 4, browserMs: 12000, readerMs: 5000 };
const stop =
  "Stop. Preserve the directory, locks and original pins separately. Inspect evidence with the owner; never retry or supersede.";
const limits =
  "Development controls only. Fresh fixture samples, not exploration or replay. Boxes, not pixels; counts cannot exclude suppressed or later errors. Not correctness, equivalence, recovery or a permission grant.";
const syncDir = (path) => {
  const fd = fs.openSync(path, "r");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
};
function put(name, value) {
  const data = typeof value === "string" ? value : JSON.stringify(value);
  fs.writeFileSync(`${dir}/${name}`, data, { mode: 0o600, flag: "wx", flush: true });
  syncDir(dir);
  return sha(data);
}
function human(r) {
  const lines = [
    `${r.schemaVersion} | ${r.scenario ?? "refused"} | ${r.outcome} | ${r.reason}`,
    `Effect: ${r.effect}; authorization: ${r.authorization}; repeats: ${r.repeatability}`,
    r.recipe.noise,
  ];
  for (const e of r.evidence) {
    const { frame, exceptions } = e.after;
    lines.push(
      `${e.slot}.json | ${e.action} | requested ${e.before.frame.effects[0]} -> ${frame.effects[0]} | companion ${e.before.frame.effects[1]} -> ${frame.effects[1]} | exceptions ${exceptions} | ${e.revision}`,
    );
  }
  if (r.contrast)
    lines.push(
      `${dir}/${r.contrast.file}#/dimensions | check all rows; silence alone cannot show a reveal.`,
    );
  return [...lines, r.limits, r.nextStep].join("\n");
}

// Verify the source and ownership of the new page before installing observers or acting.
async function prepare(page, profile, data, id, first) {
  const { call, evaluate } = page;
  const { product } = await call("Browser.getVersion");
  assert.match(product, /^Chrome\/\d+\.\d+\.\d+\.\d+$/);
  if (first) assert.equal(product, `Chrome/${first.browserVersion}`);
  const flags = (await call("Browser.getBrowserCommandLine")).arguments;
  assert.deepEqual(
    flags.filter((f) => f.startsWith("--user-data-dir")),
    [`--user-data-dir=${profile}`],
  );
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  assert.match(targetId, /^[A-F0-9]{32}$/);
  page.attach((await call("Target.attachToTarget", { targetId, flatten: true })).sessionId);
  await call("Runtime.enable");
  await call("Emulation.setDeviceMetricsOverride", recipe.viewport);
  const {
    frameTree: { frame },
  } = await call("Page.getFrameTree");
  assert.equal(frame.id, targetId);
  assert.deepEqual(
    await evaluate(
      "[document.readyState,document.body.innerHTML,name,location.href,history.length,top===window,opener===null]",
    ),
    ["complete", "", "", "about:blank", 1, true, true],
  );
  await call("Page.setDocumentContent", { frameId: frame.id, html: data.html });
  const html = await evaluate("document.documentElement.outerHTML");
  assert.equal(html, data.document);

  await evaluate(`(${instrument})(${JSON.stringify(id)})`);
  return { targetId, browserVersion: product.split("/")[1], domSha256: sha(html) };
}

async function collect(r, slot, kind, pins) {
  const data = fixture(kind);
  const resetId = randomUUID();
  const id = `${randomUUID()}-${slot.at(-1)}`;
  assert.ok(!r.evidence.some((e) => e.resetId === resetId || e.id === id));
  const { args, profile } = sandbox(resetId);
  put(`${slot}.reset`, {
    slot,
    resetId,
    revision: data.revision,
    artifactSha256: data.artifactSha256,
  });
  r.reason = "reset_unconfirmed";
  r.effect = "browser_or_input_possible";
  const child = spawn("/usr/bin/bwrap", args, {
    env: {},
    timeout: budgets.browserMs,
    killSignal: "SIGKILL",
    stdio: ["ignore", "pipe", "ignore", "pipe", "pipe"],
  });
  const closed = new Promise((resolve) => child.once("close", resolve));
  const page = transport(child);
  try {
    const output = createInterface({ input: child.stdout });
    const reset = JSON.parse((await output[Symbol.asyncIterator]().next()).value);
    output.close();
    assert.match(reset.namespace, /^net:\[\d+\]$/);
    assert.notEqual(reset.namespace, fs.readlinkSync("/proc/self/ns/net"));
    assert.deepEqual(reset.interfaces, ["lo"]);
    assert.equal(reset.entries, 0);
    assert.equal(reset.profile, profile);
    const { targetId, browserVersion, domSha256 } = await prepare(
      page,
      profile,
      data,
      id,
      r.evidence[0],
    );

    assert.ok(!r.evidence.some((e) => e.targetId === targetId));
    const direct = async () => {
      const { pageId, ...snapshot } = await page.evaluate("direct()");
      assert.equal(pageId, id);
      return { ...snapshot, exceptions: page.exceptions() };
    };
    const before = await direct();
    checkStart(before, kind !== "disabled");
    const declared = {
      revision: data.revision,
      artifactSha256: data.artifactSha256,
      preconditionsSha256: sha(JSON.stringify(recipe)),
      resetId,
      browserVersion,
      origin: { kind: "fresh" },
    };
    const start = { slot, id, targetId, reset, domSha256, ...declared, before };
    put(`${slot}.start`, start);
    r.reason = "sample_unconfirmed";
    let dispatched = false;
    const observed = await observeOpen(page, declared, async () => {
      assert.ok(!dispatched && before.frame.enabled);
      assert.deepEqual(await direct(), before);
      // A prior result never licenses another action. Even within this pre-authorized
      // sequence stop before dispatch if the earlier inputs have been disturbed.
      for (const pin of pins) {
        const path = `${dir}/${pin.file}`;
        const stat = fs.lstatSync(path);
        assert.ok(stat.isFile() && stat.nlink === 1 && stat.size <= 16384);
        assert.equal(sha(fs.readFileSync(path)), pin.sha256);
      }
      put(`${slot}.intent`, { targetId, resetId, mouse: recipe.mouse });
      dispatched = true;
      for (const type of ["mousePressed", "mouseReleased"])
        await page.call("Input.dispatchMouseEvent", { type, ...recipe.mouse });
      await wait(recipe.waitMs);
    });
    const after = await direct();
    const file = `${slot}.json`;
    put(file, observed.bytes);
    put(`${slot}.direct`, after);
    r.reason = "evidence_conflict";
    const action = reconcile(observed, declared, before, after, dispatched);
    assert.ok(
      !pins.some((p) => p.runId === observed.pins.runId || p.sha256 === observed.pins.sha256),
    );
    const pin = { file, side: slot.slice(0, -1), ...observed.pins };
    const line = `${JSON.stringify(pin)}\n`;
    assert.equal(fs.writeSync(2, line), Buffer.byteLength(line));
    pins.push(pin);
    r.evidence.push({ ...start, after, action, ...observed.pins });
    r.reason = "shutdown_unconfirmed";
  } finally {
    child.stdio[3].end();
    assert.equal(await closed, 0);
  }
}

// The only source of pins here is the still-live producer result, never a file,
// receipt, report, inspection or caller argument. Each check includes every prior slot.
function compare(pins) {
  const args = pins.flatMap(({ file, side, runId, sha256 }) => [
    `--${side}`,
    file,
    `--${side}-run-id`,
    runId,
    `--${side}-sha256`,
    sha256,
  ]);
  const { stdout, status } = spawnSync(process.execPath, [reader, "contrast", ...args, "--json"], {
    cwd: dir,
    env: { NODE_DISABLE_COMPILE_CACHE: "1" },
    encoding: "utf8",
    timeout: budgets.readerMs,
    killSignal: "SIGKILL",
  });
  const file = `contrast-${pins.length}.json`;
  const sha256 = put(file, stdout ?? "");
  assert.equal(status, 0);
  const result = JSON.parse(stdout);
  assert.equal(result.schemaVersion, "testcapabilities.contrast.v1");
  assert.equal(result.pins, "matched_supplied");
  for (const side of ["before", "after"]) {
    const expected = pins.filter((p) => p.side === side);
    const actual = result.evidence[side];
    assert.equal(actual.length, expected.length);
    for (const p of expected)
      assert.ok(actual.some((e) => e.fileSha256 === p.sha256 && e.witness.scope.runId === p.runId));
  }
  return { file, sha256, outcome: result.outcome };
}
async function series(r) {
  const pins = [];
  const [a, b] = cases[r.scenario];
  for (const [slot, kind] of [
    ["before1", a],
    ["after1", b],
    ["before2", a],
    ["after2", b],
  ]) {
    r.reason = "receipt_unconfirmed";
    r.contrast = null;
    await collect(r, slot, kind, pins);
    if (pins.length < 2) continue;
    r.reason = "comparison_unconfirmed";
    const comparison = compare(pins);
    r.contrast = comparison;
    if (comparison.outcome === "INCOMPARABLE") {
      r.reason = "prerequisite_gap";
      break;
    }
    if (comparison.outcome === "UNSTABLE") {
      r.reason = "disagreement";
      r.repeatability = "disagreed";
      break;
    }
    assert.ok(["DIFFERENT", "NO_DIFFERENCE_SEEN"].includes(comparison.outcome));
    assert.ok(r.evidence.every((e) => e.action === "delivered"));
    if (pins.length === budgets.slots) {
      r.reason = "repeated_samples";
      r.repeatability = "agreed_in_sample";
    }
  }
  r.outcome = r.contrast.outcome;
  r.effect = "disposable_series_recorded";
}
async function main(args) {
  const json = args.includes("--json");
  const r = {
    schemaVersion: "testcapabilities.pairs.v1",
    scenario: null,
    outcome: "STOPPED",
    reason: "invocation_refused",
    effect: "none",
    authorization: "not_granted",
    repeatability: "not_established",
    budgets,
    recipe,
    evidence: [],
    contrast: null,
    nextStep: stop,
    limits,
  };
  const [name, consent, format] = args;
  let locked = false;
  if (
    Object.hasOwn(cases, name) &&
    consent === "--authorize-disposable-series" &&
    (args.length === 2 || (args.length === 3 && format === "--json"))
  ) {
    r.scenario = name;
    r.reason = "unsafe_reset";
    try {
      const cwd = fs.statSync(".");
      assert.ok(
        process.platform === "linux" &&
          cwd.uid === process.getuid() &&
          (cwd.mode & 0o777) === 0o700 &&
          cwd.uid !== 0,
      );
      assert.ok(
        fs.readdirSync(".").every((n) => n === "node_modules" && fs.lstatSync(n).isDirectory()),
      );
      fs.mkdirSync(dir, { mode: 0o700 });
      locked = true;
      r.effect = "records_only";
      r.reason = "receipt_unconfirmed";
      syncDir(".");
      put("series.lock", {
        scenario: name,
        budgets,
        recipe,
        order: ["before1", "after1", "before2", "after2"],
        onUncertainty: stop,
      });
      await series(r);
    } catch {
      r.contrast = null;
      r.outcome = "STOPPED";
    }
  }
  if (locked) {
    try {
      put("summary.txt", `${human(r)}\n`);
      put("report.json", r);
    } catch {
      r.reason = "receipt_unconfirmed";
      r.outcome = "STOPPED";
    }
  }
  console.log(json ? JSON.stringify(r) : human(r));
  process.exitCode = r.outcome === "STOPPED" || r.reason !== "repeated_samples" ? 1 : 0;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await main(process.argv.slice(2));
