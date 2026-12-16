import { createHash } from "node:crypto";

// Synthetic public wire controls, not collected observations. No producer, browser or suite.
// This encoder is only for the plain ASCII keys, literals and small integers below.
export const sha = (text) => createHash("sha256").update(text).digest("hex");
const canonical = (obj) =>
  JSON.stringify(obj, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
const digest = (obj) => `sha256:${sha(canonical(obj))}`;
const id = (n) => `12345678-1000-4000-8000-${String(n).padStart(12, "0")}`;

export function specimen(n, build, edit = () => {}) {
  const frame = () => ({
    button: "visible",
    enabled: true,
    effects: ["hidden", "visible"],
    width: 1000,
    height: 800,
  });
  const scope = {
    runId: id(n),
    startedAt: "2026-01-02T00:00:00.000Z",
    declared: {
      revision: sha(`source-${build}`).slice(0, 40),
      artifactSha256: sha(`bundle-${build}`),
      preconditionsSha256: sha("clean coupon form, fixed wait and viewport"),
      resetId: id(n + 1000),
      browserVersion: "146.2.0.5",
      origin: { kind: "fresh" },
    },
    stimulus: "one trusted primary mouse click, detail 1, no modifiers",
    identity: "button[aria-label] exact UTF-8 SHA-256",
    button: sha("Redeem 18"),
    effects: "data-witness exact UTF-8 SHA-256; requested first, then companions",
    anchors: [sha("Discount 18"), sha("Subtotal 18")],
    sensors: "chromium-light-dom-box.v1+click-capture.v1+window-exceptions.v1",
  };
  const sample = {
    before: frame(),
    after: frame(),
    action: "delivered",
    clickMs: 10,
    elapsedMs: 60,
    errors: { beforeClick: 0, afterClick: 1, rejectionsBefore: 0, rejectionsAfter: 0 },
  };
  const doc = {
    schemaVersion: "testcapabilities.witness.v1",
    scope,
    sample,
    finishedAt: "2026-01-02T00:00:00.100Z",
    limits:
      "Historical claims only. No authenticity, current state, causality, behavioral proof or permission. Light DOM box visibility, not pixels or occlusion. Window exceptions only within the sample; silence is not success. No other effects checked.",
  };
  edit(doc);
  sample.scopeDigest = digest(scope);
  const bytes = canonical({ ...doc, contentDigest: digest(doc) });
  return { bytes, runId: scope.runId, resetId: scope.declared.resetId, sha256: sha(bytes) };
}
export function mixed({ sample }) {
  sample.after.effects = ["visible", "hidden"];
  sample.errors.afterClick = 0;
}
