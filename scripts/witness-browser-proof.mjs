// Run only via witness-browser-proof.sh. No DevTools socket, reused target or persisted trace.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import * as fs from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { canonicalDigest, canonicalJson } from "test-capabilities";
import { cli } from "./guide-contract.mjs";
import { observeOpen } from "./node_modules/test-capabilities/examples/demo/witness.mjs";

assert.equal(process.cwd(), "/proof");
assert.equal(process.env.WITNESS_SANDBOX, "disposable");
const sha = (text) => createHash("sha256").update(text).digest("hex");
const revision = process.argv[2];
const viewport = { width: 800, height: 600, deviceScaleFactor: 1, mobile: false };
const delay = 100;
const recipe = JSON.stringify({ reset: "new process, profile and document", viewport, delay });
const open = '<button aria-label="Open">Open</button>';
const html = `<!doctype html><style>button {width:100px;height:40px}</style>
${open}<button aria-label="Cancel">Cancel</button>
<p data-witness="Panel" hidden>PRIVATE</p><p data-witness="Hint">Extra</p>
<script>
document.querySelector('button').onclick = () => {
  document.querySelectorAll('p').forEach(p => {p.hidden = !p.hidden});
  throw Error('PRIVATE');
};
</script>`;

// One request at a time. Count exception events independently; retain no event payloads.
function transport(child) {
  let pending;
  let serial = 0;
  let buffer = "";
  let exceptions = 0;
  let sessionId;
  child.stdio[4].setEncoding("utf8").on("data", (part) => {
    buffer += part;
    const messages = buffer.split("\0");
    buffer = messages.pop();
    for (const raw of messages) {
      const message = JSON.parse(raw);
      if (message.method === "Runtime.exceptionThrown" && message.sessionId === sessionId)
        exceptions++;
      if (!message.id) continue;
      assert.equal(message.id, serial);
      assert.ok(!message.error && !message.result.exceptionDetails, "CDP fixture failed");
      pending(message.result);
    }
  });
  function call(method, params = {}) {
    return new Promise((resolve) => {
      pending = resolve;
      child.stdio[3].write(`${JSON.stringify({ id: ++serial, sessionId, method, params })}\0`);
    });
  }
  return {
    call,
    attach: (id) => {
      sessionId = id;
    },
    exceptions: () => exceptions,
    async evaluateHandle(expression) {
      const {
        result: { objectId },
      } = await call("Runtime.evaluate", { expression });
      assert.ok(objectId);
      return {
        async evaluate(fn) {
          const { result } = await call("Runtime.callFunctionOn", {
            objectId,
            returnByValue: true,
            functionDeclaration: `function(){return (${fn})(this)}`,
          });
          return result.value;
        },
        dispose: () => call("Runtime.releaseObject", { objectId }),
      };
    },
  };
}

async function collect(kind) {
  const profile = fs.mkdtempSync("/proof/profile-");
  const child = spawn(
    "/usr/lib/chromium/chromium",
    [
      "--no-sandbox",
      "--headless",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--disable-background-networking",
      "--no-first-run",
      "--remote-debugging-pipe",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  const exited = once(child, "exit");
  const page = transport(child);
  const { call } = page;
  try {
    const { product } = await call("Browser.getVersion");
    const { targetId } = await call("Target.createTarget", { url: "about:blank" });
    page.attach((await call("Target.attachToTarget", { targetId, flatten: true })).sessionId);
    await call("Runtime.enable");
    await call("Emulation.setDeviceMetricsOverride", viewport);
    const evaluate = async (expression) =>
      (await call("Runtime.evaluate", { expression, returnByValue: true })).result.value;
    const fixture =
      {
        ambiguous: html + open,
        absent: html.replace(open, ""),
        duplicate: `${html}<p data-witness="Hint">Second</p>`,
        missing: `${html}<script>Element.prototype.checkVisibility = undefined;</script>`,
      }[kind] ?? html;
    const { frameTree } = await call("Page.getFrameTree");
    await call("Page.setDocumentContent", { frameId: frameTree.frame.id, html: fixture });
    const boxes = () =>
      evaluate(`Array.from(document.querySelectorAll('p'),
      p => p.offsetHeight > 0 && !p.hidden ? 'visible' : 'hidden')`);
    const before = await boxes();
    let input = false;
    const declared = {
      revision,
      artifactSha256: sha(fixture),
      preconditionsSha256: sha(recipe),
      resetId: randomUUID(),
      browserVersion: product.split("/")[1],
      origin: { kind: "fresh" },
    };
    const result = await observeOpen(page, declared, async () => {
      assert.equal(input, false);
      assert.ok(kind === "matched" || kind === "wrong");
      input = true;
      for (const type of ["mousePressed", "mouseReleased"]) {
        await call("Input.dispatchMouseEvent", {
          type,
          button: "left",
          clickCount: 1,
          x: kind === "wrong" ? 140 : 40,
          y: 25,
        });
      }
      await wait(delay);
    });
    const { sample, scope } = JSON.parse(result.bytes);
    assert.deepEqual(scope.declared, declared);
    assert.equal(scope.button, sha("Open"));
    assert.deepEqual(scope.anchors, ["Panel", "Hint"].map(sha));
    assert.doesNotMatch(result.bytes, /PRIVATE|Open|Panel|Hint|profile-/);
    assert.equal(result.pins.sha256, sha(result.bytes));
    assert.equal(sample.errors.afterClick, page.exceptions());
    assert.equal(sample.errors.afterClick, Number(kind === "matched"));
    assert.equal(input, kind === "matched" || kind === "wrong");
    if (input) {
      assert.deepEqual(sample.before.effects, before);
      assert.deepEqual(sample.after.effects, await boxes());
      assert.equal(sample.action, kind === "matched" ? "delivered" : "mismatch");
    } else assert.equal(sample.action, "not_observed");
    return result;
  } finally {
    child.stdio[3].end();
    await exited;
  }
}

function reader(cwd, args, expected = 0) {
  const result = spawnSync(
    process.execPath,
    ["/proof/node_modules/.bin/test-capabilities", ...args],
    {
      cwd,
      encoding: "utf8",
      timeout: 5000,
      env: { HOME: cwd, PATH: cwd, TMPDIR: cwd },
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, expected, result.stderr);
  return result.stdout + result.stderr;
}
function roundTrip(kind, { bytes, pins }) {
  const cwd = fs.mkdtempSync("/proof/offline-");
  const put = (file, data) => fs.writeFileSync(`${cwd}/${file}`, data, { flag: "wx", mode: 0o600 });
  put("sample.json", bytes);
  const human = reader(cwd, cli.witnessInspect.split(" "));
  assert.match(human, /internally_consistent; pins=not_checked/);
  const verify = cli.witnessVerify
    .replace("ID", pins.runId)
    .replace("HASH", pins.sha256)
    .split(" ");
  const report = JSON.parse(reader(cwd, verify));
  assert.deepEqual(report.witness, JSON.parse(bytes));
  assert.equal(report.pins, "matched_supplied");
  assert.equal(report.behavioralProof, "not_established");
  if (kind === "matched") {
    assert.deepEqual(report.missing, []);
    assert.match(human, /requested .* hidden -> .* visible/);
    assert.match(human, /companion .* visible -> .* hidden/);
    assert.match(human, /"afterClick":1/);
  } else {
    assert.equal(report.reach, "not_established");
    const reason = {
      wrong: "click_mismatch",
      ambiguous: "button_ambiguous",
      absent: "button_absent",
      duplicate: "before_effect_1_ambiguous",
      missing: "button_unavailable",
    }[kind];
    assert.ok(report.missing.includes(reason));
    assert.ok(human.includes(reason));
  }
  assert.deepEqual(fs.readdirSync(cwd), ["sample.json"]);
  console.log(
    kind,
    report.witness.scope.declared.browserVersion,
    report.witness.sample.action,
    report.missing,
  );
  return { cwd, put, verify, ...report.witness };
}

// Deliberate independent resets, not retries. Close browsers before any reader runs.
const kinds = ["matched", "matched", "wrong", "ambiguous", "missing", "absent", "duplicate"];
const collected = [];
for (const kind of kinds) collected.push(await collect(kind));
const [a, b] = collected.map((result, i) => roundTrip(kinds[i], result));
assert.notEqual(a.scope.runId, b.scope.runId);
assert.notEqual(a.scope.declared.resetId, b.scope.declared.resetId);
assert.equal(a.scope.declared.preconditionsSha256, b.scope.declared.preconditionsSha256);
assert.equal(a.scope.declared.artifactSha256, b.scope.declared.artifactSha256);
const refuse = (args, code) => assert.equal(JSON.parse(reader(a.cwd, args, 1)).error.code, code);
refuse(b.verify, "witness_identity");
const { contentDigest, ...body } = JSON.parse(collected[0].bytes);
body.sample = b.sample;
a.put("swap", canonicalJson({ ...body, contentDigest: canonicalDigest(body) }));
a.put("edit", collected[0].bytes.replace('"afterClick":1', '"afterClick":0'));
a.put("future", collected[0].bytes.replace("witness.v1", "witness.v2"));
a.put("bad", "{");
a.put("large", "0".repeat(16385));
fs.symlinkSync("sample.json", `${a.cwd}/link`);
for (const [file, reason] of Object.entries({
  swap: "integrity",
  edit: "integrity",
  future: "schema",
  bad: "invalid",
  large: "file",
  link: "file",
  "../sample.json": "file",
}))
  refuse(["witness", "inspect", file, "--json"], `witness_${reason}`);
console.log(
  "Installed witness proof passed: independent resets, direct DOM and CDP exception parity, offline refusals",
);
