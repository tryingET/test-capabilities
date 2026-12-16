// Data and checks only. The closed collector neither reads fixture files nor accepts code.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export const cases = {
  correction: ["broken", "reveal"],
  suppression: ["broken", "silent"],
  incidental: ["reveal", "reveal"],
  self: ["broken", "broken"],
  disagreement: ["broken", "sensitive"],
  missing: ["broken", "disabled"],
};
export const recipe = {
  reset: "new loopback namespace, tmpfs profile, Chromium and top-level about:blank per slot",
  viewport: { width: 800, height: 600, deviceScaleFactor: 1, mobile: false },
  start: ["hidden", "visible"],
  target: "Open",
  anchors: ["Panel", "Hint"],
  mouse: { x: 40, y: 25, button: "left", clickCount: 1, modifiers: 0 },
  waitMs: 100,
  noise:
    "Random button ID ending in round number; timing and IDs recorded, not compared. No masking, tolerance or voting.",
};
export const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

// A real reproducible root commit object for each one-file fixture, not the package
// checkout HEAD. No .git access. The proof reconstructs all three objects with Git.
function oid(kind, bytes) {
  return createHash("sha1")
    .update(`${kind} ${Buffer.byteLength(bytes)}\0`)
    .update(bytes)
    .digest();
}
function revision(html) {
  const tree = oid("tree", Buffer.concat([Buffer.from("100644 index.html\0"), oid("blob", html)]));
  const who = "Fixture <fixture@example.invalid> 1 +0000";
  return oid(
    "commit",
    `tree ${tree.toString("hex")}\nauthor ${who}\ncommitter ${who}\n\nFixture\n`,
  ).toString("hex");
}
export function fixture(kind) {
  const body = {
    broken: 'throw Error("DISPOSABLE");',
    reveal: "panel.hidden = false;",
    silent: "return;",
    sensitive: 'panel.hidden = !button.id.endsWith("2");',
    disabled: "return;",
  }[kind];
  const document = `<html><head><style>button{width:100px;height:40px}</style></head><body><button aria-label="Open"${kind === "disabled" ? ' disabled=""' : ""}>Open</button><p data-witness="Panel" hidden="">Requested</p><p data-witness="Hint">Companion</p><script>
const button = document.querySelector("button");
const panel = document.querySelector("p");
button.onclick = () => { ${body} };
</script></body></html>`;
  const html = `<!doctype html>${document}`;
  return { document, html, revision: revision(html), artifactSha256: sha(html) };
}

// Separate target-phase sensors: no use of witness snapshots, listeners or checkVisibility.
// This second definition of visibility is deliberately specific to the fixed, unstyled boxes.
export function instrument(id) {
  const control = document.querySelector('button[aria-label="Open"]');
  control.id = id;
  const events = [];
  for (const type of ["mousedown", "mouseup", "click"]) {
    control.addEventListener(type, (e) => {
      events.push(
        e.isTrusted &&
          e.target === control &&
          e.button === 0 &&
          e.detail === 1 &&
          !e.altKey &&
          !e.shiftKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          e.clientX === 40 &&
          e.clientY === 25
          ? type
          : "unexpected",
      );
    });
  }
  const box = (el) =>
    el.offsetHeight > 0 && el.offsetWidth > 0 && !el.hidden ? "visible" : "hidden";
  window.direct = () => ({
    pageId: control.id,
    unique:
      document.querySelectorAll("button").length === 1 &&
      document.getElementById(id) === control &&
      document.querySelectorAll("[data-witness]").length === 2 &&
      document.elementFromPoint(40, 25) === control,
    events,
    frame: {
      button: box(control),
      enabled: !control.disabled,
      width: innerWidth,
      height: innerHeight,
      effects: ["Panel", "Hint"].map((key) =>
        box(document.querySelector(`[data-witness="${key}"]`)),
      ),
    },
  });
}
export function checkStart(direct, enabled) {
  assert.deepEqual(direct, {
    unique: true,
    events: [],
    exceptions: 0,
    frame: { button: "visible", enabled, effects: recipe.start, width: 800, height: 600 },
  });
}
export function reconcile({ bytes, pins }, declared, before, after, dispatched) {
  const { scope, sample } = JSON.parse(bytes);
  assert.equal(sha(bytes), pins.sha256);
  assert.equal(scope.runId, pins.runId);
  assert.deepEqual(scope.declared, declared);
  assert.equal(scope.declared.origin.kind, "fresh");
  assert.equal(scope.button, sha(recipe.target));
  assert.deepEqual(scope.anchors, recipe.anchors.map(sha));
  assert.deepEqual(sample.before, before.frame);
  assert.equal(after.unique, true);
  assert.deepEqual(sample.after, after.frame);
  assert.deepEqual(sample.errors, {
    beforeClick: 0,
    afterClick: after.exceptions,
    rejectionsBefore: 0,
    rejectionsAfter: 0,
  });
  assert.equal(dispatched, before.frame.enabled);
  assert.deepEqual(after.events, dispatched ? ["mousedown", "mouseup", "click"] : []);
  assert.equal(sample.action, dispatched ? "delivered" : "not_observed");
  return sample.action;
}
