import { randomUUID } from "node:crypto";
import { z } from "zod";
import { canonicalDigest, canonicalJson } from "./canonical-json.js";
import {
  type BrowserWitness,
  byteLimit,
  consistent,
  digest,
  limits,
  provenance,
  refusal,
  sampleSchema,
  WITNESS_SCHEMA_VERSION,
} from "./witness.js";

// A closed expression evaluated by the caller in ONE controlled document. Never discover
// tabs or dispatch input. A handle keeps listeners private and the returned data small.
const observe = `({button, anchors, scopeDigest}) => {
  if (window !== top || location.href !== "about:blank" || document.readyState !== "complete")
    throw new Error("Expected a loaded disposable top-level about:blank fixture");
  const start = performance.now();
  const elapsed = () => Math.floor(performance.now() - start);
  function unique(selector, attr, token) {
    const matches = document.querySelectorAll(selector);
    if (matches.length > 256) throw new Error("Fixture outside witness bounds");
    let found = null;
    for (const element of matches) {
      if (element.getAttribute(attr) !== token) continue;
      if (found) return "ambiguous";
      found = element;
    }
    return found || "absent";
  }
  function state(node) {
    if (typeof node === "string") return node;
    if (typeof node.checkVisibility !== "function") return "unavailable";
    const rect = node.getBoundingClientRect();
    const shown = node.checkVisibility({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true});
    return shown && rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 &&
      rect.left < innerWidth && rect.top < innerHeight ? "visible" : "hidden";
  }
  const find = () => unique("button[aria-label]", "aria-label", button);
  function snapshot(node) {
    return {button:state(node), enabled:typeof node === "string" ? null : !node.matches(":disabled"),
      effects:anchors.map(key => state(unique("[data-witness]", "data-witness", key))),
      width:innerWidth, height:innerHeight};
  }
  const intended = find();
  const before = snapshot(intended);
  const errors = "onerror" in window && "onunhandledrejection" in window ?
    {beforeClick:0, afterClick:0, rejectionsBefore:0, rejectionsAfter:0} : null;
  const ready = !!errors && before.button === "visible" && before.enabled &&
    before.effects.every(value => value === "visible" || value === "hidden");
  let action = "not_observed", clickMs = null;
  const click = event => {
    if (clickMs !== null) { action = "multiple"; return; }
    clickMs = elapsed();
    action = "mismatch";
    if (ready && event.isTrusted && event.button === 0 && event.detail === 1 && event.pointerType === "mouse" &&
        !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
        event.composedPath().includes(intended) && intended === find() &&
        JSON.stringify(snapshot(intended)) === JSON.stringify(before)) action = "delivered";
  };
  function exception(event) {
    if (!errors || event.target !== window || !event.isTrusted) return;
    if (event.type === "error") errors[clickMs === null ? "beforeClick" : "afterClick"]++;
    else errors[clickMs === null ? "rejectionsBefore" : "rejectionsAfter"]++;
  }
  const controller = new AbortController();
  const options = {capture:true, signal:controller.signal};
  const expiry = setTimeout(() => controller.abort(), 30000);
  window.addEventListener("click", click, options);
  window.addEventListener("error", exception, options);
  window.addEventListener("unhandledrejection", exception, options);
  return {ready, finish() {
    if (controller.signal.aborted) throw new Error("Witness closed");
    controller.abort();
    clearTimeout(expiry);
    return JSON.stringify({scopeDigest, before, after:snapshot(find()), action, errors, clickMs, elapsedMs:elapsed()});
  }};
}`;

const token = z.string().regex(/^[A-Za-z][A-Za-z0-9 _-]{0,62}[A-Za-z0-9]$|^[A-Za-z]$/);
const request = z
  .object({
    declared: provenance,
    button: token,
    requested: token,
    companions: z.array(token).max(4),
  })
  .strict();
export type BrowserWitnessRequest = z.infer<typeof request>;

/** No I/O. Use only public fixture labels. Caller owns isolation, authorization and any action. */
export function beginBrowserWitness(input: BrowserWitnessRequest) {
  const result = request.safeParse(input);
  if (!result.success) throw refusal("witness_scope", "Invalid public fixture scope.", true);
  const { declared, button, requested, companions } = result.data;
  const anchors = [requested, ...companions];
  if (new Set(anchors).size !== anchors.length)
    throw refusal("witness_scope", "Distinct effects required.", true);
  const scope: BrowserWitness["scope"] = {
    runId: randomUUID(),
    startedAt: new Date().toISOString(),
    declared,
    stimulus: "one trusted primary mouse click, detail 1, no modifiers",
    identity: "button[aria-label] exact UTF-8 SHA-256",
    button: digest(button),
    effects: "data-witness exact UTF-8 SHA-256; requested first, then companions",
    anchors: anchors.map(digest),
    sensors: "chromium-light-dom-box.v1+click-capture.v1+window-exceptions.v1",
  };
  const params = JSON.stringify({ button, anchors, scopeDigest: canonicalDigest(scope) });
  let closed = false;
  return {
    expression: `(${observe})(${params})`,
    finish(sampleText: string) {
      const invalid = () =>
        refusal("witness_sample", "Expired, invalid or detached sample; effects unknown.", true);
      if (closed) throw invalid();
      closed = true;
      if (typeof sampleText !== "string" || Buffer.byteLength(sampleText) > byteLimit)
        throw invalid();
      let value: unknown;
      try {
        value = JSON.parse(sampleText);
      } catch {
        throw invalid();
      }
      const sample = sampleSchema.safeParse(value);
      if (!sample.success || JSON.stringify(value) !== sampleText) throw invalid();
      const body = {
        schemaVersion: WITNESS_SCHEMA_VERSION,
        scope,
        sample: sample.data,
        finishedAt: new Date().toISOString(),
        limits,
      } as const;
      const doc = { ...body, contentDigest: canonicalDigest(body) };
      if (!consistent(doc)) throw invalid();
      const bytes = canonicalJson(doc);
      return { bytes, pins: { runId: scope.runId, sha256: digest(bytes) } };
    },
  };
}
