import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { startFakeCdp, treeFromCapture } from "./helpers/fake-cdp.mjs";
import { importRuntimeModule } from "./helpers/runtime-dist.mjs";

/**
 * The a11y channel's CDP transport (AK #5915): the loopback rule, the owned-tab binding, the
 * recursive out-of-process frame read, and the check reader that finally gives the evaluator's
 * `visible`/`text`/`attr` expectations something to read. Everything runs against a fake DevTools
 * endpoint replaying recorded Chromium trees; the method log proves the producer only reads.
 */

const cdp = await importRuntimeModule("core/a11y-cdp.js");
const { openA11yLiveView } = await importRuntimeModule("core/a11y-snapshot-observer.js");
const { CdpConnection } = await importRuntimeModule("core/a11y-cdp.js");
const { evaluateA11yAssertion } = await importRuntimeModule("core/a11y-snapshot.js");
const { executeCliOperation } = await importRuntimeModule("index.js");

const capture = (name) =>
  JSON.parse(
    readFileSync(new URL(`./fixtures/captures/cdp-ax/${name}.json`, import.meta.url), "utf8"),
  );
const LOCAL = capture("local-oopif");
const LOCAL_URL = LOCAL.url;

/** Methods that act on a page or evaluate arbitrary script; the channel must never send one. */
const WRITING =
  /^(Page\.navigate|Page\.reload|Input\.|Runtime\.evaluate|DOM\.set|DOM\.remove|Target\.createTarget|Target\.closeTarget|Emulation\.)/;

test("only a loopback http endpoint is accepted, before any request is made", () => {
  assert.equal(cdp.resolveCdpEndpoint({}), "http://127.0.0.1:9222");
  assert.equal(
    cdp.resolveCdpEndpoint({ TEST_CAPABILITIES_CDP_ENDPOINT: "http://localhost:9333" }),
    "http://localhost:9333",
  );
  for (const bad of [
    "http://10.0.0.5:9222",
    "https://127.0.0.1:9222",
    "not a url",
    "ws://127.0.0.1:9222",
  ]) {
    assert.throws(
      () => cdp.resolveCdpEndpoint({ TEST_CAPABILITIES_CDP_ENDPOINT: bad }),
      (error) => error.code === "cdp_endpoint_refused",
      bad,
    );
  }
});

test("the binding is exactly one page target at the gated href, never a pick", () => {
  const page = (id, url) => ({
    id,
    type: "page",
    url,
    title: "",
    webSocketDebuggerUrl: `ws://x/${id}`,
  });
  assert.equal(cdp.bindOwnedTarget([page("A", LOCAL_URL)], LOCAL_URL).id, "A");
  for (const targets of [
    [],
    [page("A", LOCAL_URL), page("B", LOCAL_URL)],
    [page("A", "https://other/")],
  ]) {
    assert.throws(
      () => cdp.bindOwnedTarget(targets, LOCAL_URL),
      (error) => error.code === "tab_bind_ambiguous",
    );
  }
});

test("an endpoint that is not listening, or not Chromium, is a typed refusal", async (t) => {
  await assert.rejects(
    cdp.probeCdpBrowser("http://127.0.0.1:9"),
    (error) => error.code === "cdp_endpoint_unreachable",
  );
  const notChromium = await startFakeCdp({ versionStatus: 404 });
  t.after(() => notChromium.close());
  await assert.rejects(
    cdp.probeCdpBrowser(notChromium.url),
    (error) => error.code === "cdp_endpoint_not_chromium",
  );
});

test("frames attach recursively as flattened sessions, and every session is detached", async (t) => {
  const tree = treeFromCapture(LOCAL);
  // a second, nested out-of-process frame under the first
  tree.frames[0].frames = [
    {
      url: "https://nested.example/",
      nodes: [
        { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["2"] },
        {
          nodeId: "2",
          parentId: "1",
          role: { value: "link" },
          name: { value: "Deep" },
          backendDOMNodeId: 900,
        },
      ],
    },
  ];
  const fake = await startFakeCdp({ pages: { P1: { url: LOCAL_URL, tree } } });
  t.after(() => fake.close());

  const live = await openA11yLiveView(LOCAL_URL, { TEST_CAPABILITIES_CDP_ENDPOINT: fake.url });
  assert.match(live.snapshot, /button "Play" \[e2\]/);
  assert.match(live.snapshot, /frame "https:\/\/nested.example\/"\n {2}link "Deep" \[e3\]/);
  await live.close();

  assert.equal(fake.methods.filter((m) => m.startsWith("Accessibility.getFullAXTree")).length, 3);
  assert.equal(fake.methods.filter((m) => m.startsWith("Target.detachFromTarget")).length, 2);
  assert.equal(
    fake.methods.filter((m) => m.startsWith("Target.setAutoAttach")).at(-1),
    "Target.setAutoAttach",
  );
  assert.deepEqual(
    fake.methods.filter((m) => WRITING.test(m)),
    [],
    "the channel only reads",
  );
});

test("a page whose tree has no iframe is read with one command: no frame discovery, no attach", async (t) => {
  // That the read also waits for nothing is proven on a frozen clock, in the frame wait test below.
  const releases = capture("releases");
  const fake = await startFakeCdp({
    pages: { P1: { url: releases.url, tree: treeFromCapture(releases) } },
  });
  t.after(() => fake.close());
  const live = await openA11yLiveView(releases.url, { TEST_CAPABILITIES_CDP_ENDPOINT: fake.url });
  const beforeClose = [...fake.methods];
  await live.close();
  assert.ok(live.view.refs.e1, "the tree was read");
  assert.deepEqual(
    beforeClose,
    ["Accessibility.getFullAXTree"],
    "one read, no frame discovery, no attach",
  );

  // a page with an iframe node still waits for, and reads, its out-of-process frames
  const withFrames = await startFakeCdp({
    pages: { P1: { url: LOCAL_URL, tree: treeFromCapture(LOCAL) } },
  });
  t.after(() => withFrames.close());
  const framed = await openA11yLiveView(LOCAL_URL, {
    TEST_CAPABILITIES_CDP_ENDPOINT: withFrames.url,
  });
  await framed.close();
  assert.match(framed.snapshot, /button "Play"/);
});

test("frames are read once every one has attached; a late one is waited for, a missing one named", async (t) => {
  // Over a real socket and the real clock: this proves what is read and what is reported. How
  // long the read waits is proven on a frozen clock, in the next test.
  const open = async (tree) => {
    const fake = await startFakeCdp({ pages: { P1: { url: LOCAL_URL, tree } } });
    t.after(() => fake.close());
    const started = performance.now();
    const live = await openA11yLiveView(LOCAL_URL, { TEST_CAPABILITIES_CDP_ENDPOINT: fake.url });
    const elapsed = performance.now() - started;
    await live.close();
    return { live, elapsed, fake };
  };

  const prompt = await open(treeFromCapture(LOCAL));
  assert.match(prompt.live.snapshot, /button "Play"/);

  const late = treeFromCapture(LOCAL);
  late.frames[0].lateMs = 300;
  const waited = await open(late);
  assert.match(waited.live.snapshot, /button "Play"/, "a frame that attaches late is still read");
  assert.ok(waited.elapsed >= 300, `read took ${Math.round(waited.elapsed)} ms`);

  const missing = treeFromCapture(LOCAL);
  missing.frames[0].neverAttach = true;
  const named = await open(missing);
  assert.match(
    named.live.snapshot,
    /frame "http:\/\/localhost:18766\/player.html"\n {2}\(unreadable: .*did not attach within 2000 ms/,
  );
});

/** readAxForest over a hand-written connection: page frame P, one out-of-process frame C. */
function forestConnection(pageNodes, { attachOnAutoAttach = false } = {}) {
  const player = treeFromCapture(LOCAL).frames[0];
  const child = { targetId: "C", parentFrameId: "P", type: "iframe", url: player.url };
  const sent = [];
  const connection = {
    attached: [],
    sent,
    attach: () => connection.attached.push({ ...child, sessionId: "player" }),
    async send(method, _params, sessionId) {
      sent.push(sessionId ? `${method}@${sessionId}` : method);
      switch (method) {
        case "Accessibility.getFullAXTree":
          return { nodes: sessionId ? player.nodes : pageNodes };
        case "Page.getFrameTree": {
          const frame = sessionId ? { id: "C", url: player.url } : { id: "P", url: LOCAL_URL };
          return { frameTree: { frame } };
        }
        case "Target.setAutoAttach":
          // Chromium announces the frames that exist before this answers.
          if (!sessionId && attachOnAutoAttach) connection.attach();
          return {};
        case "Target.getTargets":
          return { targetInfos: [child] };
        default:
          assert.fail(`unexpected ${method}`);
      }
    },
  };
  return connection;
}

test("the frame wait: none without an iframe or with every frame attached, to the attach for a late frame, to the deadline for a missing one", async (t) => {
  // The connection answers without a socket, so between two timers only microtasks run. The clock
  // is frozen and moved by hand: the host's speed cannot change the result.
  // The product's FRAME_POLL_MS and FRAME_WAIT_MS (src/core/a11y-cdp.ts, not exported). The
  // socket test above ties the 2000 to the product's message.
  const POLL_MS = 25;
  const WAIT_MS = 2000;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  // setImmediate stays real: it runs after every microtask that is queued now.
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const step = async () => {
    t.mock.timers.tick(1);
    await flush();
  };
  const start = async (connection) => {
    const read = { settled: false, startedAt: Date.now() };
    read.result = cdp.readAxForest(connection).finally(() => {
      read.settled = true;
    });
    await flush();
    return read;
  };
  /** Steps the clock until the read settles; fails, instead of hanging, past `maxSteps`. */
  const stepsUntilSettled = async (read, maxSteps) => {
    let steps = 0;
    while (!read.settled) {
      assert.ok(steps < maxSteps, `the read is still pending after ${maxSteps} ms`);
      await step();
      steps += 1;
    }
    return steps;
  };
  const polls = (connection) => connection.sent.filter((m) => m === "Target.getTargets").length;
  const playRead = (forest) => forest[1].nodes.some((node) => node.name?.value === "Play");

  // No iframe node: one command, and no timer has to fire.
  const plain = forestConnection(treeFromCapture(capture("releases")).nodes);
  const plainRead = await start(plain);
  assert.equal(plainRead.settled, true, "a page without an iframe is read without waiting");
  assert.deepEqual(plain.sent, ["Accessibility.getFullAXTree"]);
  assert.equal((await plainRead.result).forest.length, 1);

  // Every frame attached before setAutoAttach answered: no timer has to fire.
  const prompt = forestConnection(treeFromCapture(LOCAL).nodes, { attachOnAutoAttach: true });
  const promptRead = await start(prompt);
  assert.equal(promptRead.settled, true, "attached frames are read without waiting");
  const promptForest = (await promptRead.result).forest;
  assert.equal(promptForest.length, 2);
  assert.ok(playRead(promptForest));
  assert.equal(polls(prompt), 1, "one discovery, no poll");

  // A frame that attaches after 300 ms: the read polls until then, and ends at the next poll.
  const late = forestConnection(treeFromCapture(LOCAL).nodes);
  const lateRead = await start(late);
  assert.equal(lateRead.settled, false, "an unattached frame is waited for");
  for (let ms = 0; ms < 300; ms += 1) await step();
  assert.equal(lateRead.settled, false, "still waiting after 300 ms");
  assert.equal(polls(late), 1 + 300 / POLL_MS, "one discovery at once, then one per poll");
  late.attach();
  await stepsUntilSettled(lateRead, POLL_MS);
  const lateForest = (await lateRead.result).forest;
  assert.equal(lateForest.length, 2);
  assert.ok(playRead(lateForest), "the late frame is read");
  assert.deepEqual(
    lateForest.filter((entry) => entry.error),
    [],
  );

  // A frame that never attaches: the read gives up at the deadline, and names the frame.
  const missing = forestConnection(treeFromCapture(LOCAL).nodes);
  const missingRead = await start(missing);
  for (let ms = 0; ms < WAIT_MS - 1; ms += 1) await step();
  assert.equal(missingRead.settled, false, "pending one millisecond short of the frame wait");
  await stepsUntilSettled(missingRead, 1);
  assert.equal(Date.now() - missingRead.startedAt, WAIT_MS, "the wait ends at its limit");
  const missingForest = (await missingRead.result).forest;
  assert.equal(missingForest.length, 2);
  assert.match(missingForest[1].error, /did not attach within 2000 ms/);
});

for (const during of ["Page.getFrameTree", "Target.getTargets"]) {
  test(`a frame attaching during ${during} discovery is read exactly once`, async () => {
    const page = treeFromCapture(LOCAL);
    const player = page.frames[0];
    const child = { targetId: "C", parentFrameId: "P", type: "iframe", url: player.url };
    const attached = [];
    const reads = [];
    let discovering = false;
    let polls = 0;
    const connection = {
      attached,
      async send(method, _params, sessionId) {
        // Deliver the notification after the reader checked for new sessions but before
        // the discovery response. No timer or scheduler luck is needed to hit the race.
        if (discovering && method === during && !attached.length) {
          attached.push({ ...child, sessionId: "player" });
        }
        switch (method) {
          case "Target.setAutoAttach":
            discovering = true;
            return {};
          case "Accessibility.getFullAXTree":
            reads.push(sessionId);
            return { nodes: sessionId ? player.nodes : page.nodes };
          case "Page.getFrameTree": {
            const frame = sessionId ? { id: "C", url: player.url } : { id: "P", url: LOCAL_URL };
            return { frameTree: { frame } };
          }
          case "Target.getTargets":
            assert.ok(++polls <= 3, "discovery must settle");
            return { targetInfos: [child] };
          default:
            assert.fail(`unexpected ${method}`);
        }
      },
    };
    const { forest, sessions } = await cdp.readAxForest(connection);
    assert.equal(attached.length, 1);
    assert.deepEqual(reads, [undefined, "player"]);
    assert.equal(forest.length, 2);
    assert.equal(sessions[forest[1].frame], "player");
    assert.ok(forest[1].nodes.some((node) => node.name?.value === "Play"));
  });
}

test("the check reader gives the evaluator real visible/text/attr readings, in-frame too", async (t) => {
  const tree = treeFromCapture(LOCAL);
  const playNode = tree.frames[0].nodes.find((node) => node.name?.value === "Play");
  const fake = await startFakeCdp({
    pages: { P1: { url: LOCAL_URL, tree } },
    reads: { [playNode.backendDOMNodeId]: { visible: true, text: "Play", attrs: { id: "play" } } },
  });
  t.after(() => fake.close());
  const live = await openA11yLiveView(LOCAL_URL, { TEST_CAPABILITIES_CDP_ENDPOINT: fake.url });
  t.after(() => live.close());

  const passed = await evaluateA11yAssertion(
    {
      kind: "a11y-role",
      role: "button",
      name: "Play",
      expect: { visible: true, text: "Play", attr: { id: "play" } },
    },
    live.view,
    live.reader,
  );
  assert.equal(passed.status, "passed", JSON.stringify(passed));
  assert.equal(passed.ref, "e2");
  assert.ok(passed.evidence.some((line) => line.startsWith("visible e2 -> ")));

  const failed = await evaluateA11yAssertion(
    { kind: "a11y-role", role: "button", name: "Play", expect: { text: "Pause" } },
    live.view,
    live.reader,
  );
  assert.equal(failed.status, "failed");
  assert.match(failed.reason, /text is "Play"/);

  // the read ran on the frame's own session, and released what it resolved
  assert.ok(fake.methods.some((m) => m.startsWith("Runtime.callFunctionOn@S")));
  assert.equal(
    fake.methods.filter((m) => m.startsWith("DOM.resolveNode")).length,
    fake.methods.filter((m) => m.startsWith("Runtime.releaseObject")).length,
  );
  assert.deepEqual(
    fake.methods.filter((m) => WRITING.test(m)),
    [],
  );
});

test("doctor reports the a11y channel's endpoint: pass with Chromium, warn without, never required", async (t) => {
  const fake = await startFakeCdp({ browser: "Chrome/153.0.8010.47" });
  t.after(() => fake.close());
  const previous = process.env.TEST_CAPABILITIES_CDP_ENDPOINT;
  t.after(() => {
    if (previous === undefined) delete process.env.TEST_CAPABILITIES_CDP_ENDPOINT;
    else process.env.TEST_CAPABILITIES_CDP_ENDPOINT = previous;
  });
  const checkWith = async (endpoint) => {
    process.env.TEST_CAPABILITIES_CDP_ENDPOINT = endpoint;
    const result = await executeCliOperation({ command: "doctor" }, {});
    return result.checks.find((check) => check.id === "external.a11y_channel");
  };

  const up = await checkWith(fake.url);
  assert.equal(up.status, "pass");
  assert.equal(up.required, false);
  assert.equal(up.data.browser, "Chrome/153.0.8010.47");

  const down = await checkWith("http://127.0.0.1:9");
  assert.equal(down.status, "warn");
  assert.equal(down.required, false, "the channel is optional, never a doctor failure");
  assert.match(down.detail, /No DevTools endpoint answered/);

  const refused = await checkWith("http://10.0.0.5:9222");
  assert.equal(refused.status, "warn");
  assert.match(refused.detail, /refuses before any request is made/);
});

test("an endpoint that answers, but not like Chromium, is refused with what it answered", async (t) => {
  const cases = [
    [
      { versionBody: "<html>not json</html>" },
      (u) => cdp.probeCdpBrowser(u),
      /did not answer JSON/,
    ],
    [
      { versionBody: JSON.stringify({ Product: "x" }) },
      (u) => cdp.probeCdpBrowser(u),
      /without a 'Browser' string/,
    ],
    [
      { listBody: JSON.stringify({ not: "a list" }) },
      (u) => cdp.listCdpTargets(u),
      /not a target list/,
    ],
  ];
  for (const [options, call, message] of cases) {
    const fake = await startFakeCdp(options);
    t.after(() => fake.close());
    await assert.rejects(
      call(fake.url),
      (error) => error.code === "cdp_endpoint_not_chromium" && message.test(error.message),
    );
  }
});

test("a frame whose tree errors is named unreadable, noise on the socket is ignored", async (t) => {
  const tree = treeFromCapture(LOCAL);
  tree.frames[0] = { url: "https://ads.example/slot", error: "Frame detached" };
  const fake = await startFakeCdp({ pages: { P1: { url: LOCAL_URL, tree } }, noise: true });
  t.after(() => fake.close());
  const live = await openA11yLiveView(LOCAL_URL, { TEST_CAPABILITIES_CDP_ENDPOINT: fake.url });
  t.after(() => live.close());
  assert.match(
    live.snapshot,
    /frame "https:\/\/ads.example\/slot"\n {2}\(unreadable: Frame detached\)/,
  );
  // a ref without an element handle cannot be read, and says so rather than guessing
  await assert.rejects(live.reader.text("e99"), (error) => error.code === "a11y_check_unavailable");
});

test("a command on a closed connection fails at once instead of waiting out its timeout", async (t) => {
  const fake = await startFakeCdp({
    pages: { P1: { url: LOCAL_URL, tree: treeFromCapture(LOCAL) } },
  });
  t.after(() => fake.close());
  const [target] = await cdp.listCdpTargets(fake.url);
  const connection = await cdp.CdpConnection.open(target.webSocketDebuggerUrl);
  const armed = t.mock.method(globalThis, "setTimeout"); // a spy: timers still run
  connection.close();
  const before = armed.mock.callCount();
  const sent = connection.send("Accessibility.getFullAXTree");
  // Counted in the same synchronous turn as the send, so the count is exact.
  const armedBySend = armed.mock.callCount() - before;
  const outcome = sent.then(
    () => "answered",
    (error) => error.message,
  );
  assert.equal(armedBySend, 0, "no command timeout was armed, so nothing is waited out");
  assert.match(await outcome, /socket is not open/);
});

test("a same-process iframe's controls are in the snapshot, read with its own frame id", async (t) => {
  // Chromium's page tree leaves same-process frames out (measured live 2026-09-27)
  const tree = {
    nodes: [
      { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["2", "3"] },
      {
        nodeId: "2",
        parentId: "1",
        role: { value: "heading" },
        name: { value: "outer" },
        backendDOMNodeId: 5,
      },
      { nodeId: "3", parentId: "1", role: { value: "Iframe" }, backendDOMNodeId: 6 },
    ],
    sameProcess: [
      {
        url: "https://same.test/inner",
        owner: { backendNodeId: 6, box: [0, 0, 100, 100] },
        nodes: [
          { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["2"] },
          {
            nodeId: "2",
            parentId: "1",
            role: { value: "button" },
            name: { value: "Inner" },
            backendDOMNodeId: 7,
          },
        ],
      },
    ],
  };
  const fake = await startFakeCdp({ pages: { P1: { url: LOCAL_URL, tree } } });
  t.after(() => fake.close());
  const live = await openA11yLiveView(LOCAL_URL, { TEST_CAPABILITIES_CDP_ENDPOINT: fake.url });
  await live.close();
  assert.match(live.snapshot, /frame "https:\/\/same\.test\/inner"\n {2}button "Inner" \[e2\]/);
});

test("detached frames are forgotten; an unreadable frame tree or same-process frame is named", async (t) => {
  const tree = treeFromCapture(LOCAL);
  tree.frames[0].frameTreeError = "Frame detached";
  tree.sameProcess = [
    {
      url: "https://same.test/broken",
      owner: { backendNodeId: 6, box: [0, 0, 1, 1] },
      error: "No frame",
    },
  ];
  const fake = await startFakeCdp({ pages: { P1: { url: LOCAL_URL, tree } } });
  t.after(() => fake.close());
  const [target] = await cdp.listCdpTargets(fake.url);
  const connection = await cdp.CdpConnection.open(target.webSocketDebuggerUrl);
  t.after(() => connection.close());
  const { forest, sessions } = await cdp.readAxForest(connection);
  // the out-of-process frame is still read though its frame tree is not; the broken same-process one is named
  assert.ok(forest.some((entry) => entry.url.includes("player") && entry.nodes.length > 0));
  assert.ok(
    forest.some((entry) => entry.url === "https://same.test/broken" && entry.error === "No frame"),
  );
  assert.equal(connection.attached.length, 1);
  await cdp.releaseForest(connection, sessions);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(connection.attached.length, 0, "the detach event took the frame off the list");
});

test("a socket that does not open in time is closed, so a late handshake leaves nothing behind", async (t) => {
  // a WebSocket that never opens and records whether it was told to close
  const closed = [];
  const Original = globalThis.WebSocket;
  globalThis.WebSocket = class {
    constructor(url) {
      this.url = url;
    }
    addEventListener() {}
    close() {
      closed.push(this.url);
    }
  };
  t.after(() => {
    globalThis.WebSocket = Original;
  });
  await assert.rejects(CdpConnection.open("ws://127.0.0.1:9/devtools/page/P1"), {
    message: /did not open/,
  });
  assert.deepEqual(closed, ["ws://127.0.0.1:9/devtools/page/P1"]);
});
