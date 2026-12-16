import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { checkGuidePackage } from "../scripts/check-consumer-guides.mjs";
import { checkCatalog, checkGuides } from "../scripts/check-guides.mjs";
import { guides } from "../scripts/guide-contract.mjs";
import { importRuntimeModule } from "./helpers/runtime-dist.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const { discoverCapabilities } = await importRuntimeModule("index.js");

test("onboarding and agent instructions match the closed command inventory and current capabilities", () => {
  checkGuides(read);
  checkCatalog(discoverCapabilities());
});

// Change just one fact. In particular leaving the good example beside a bad one must not pass.
for (const [file, from, to] of [
  ["README.md", `--expect-plan="\${digest:?}"`, `--trust-plan="\${digest:?}"`],
  ["README.md", "--against left.json", "--candidate left.json"],
  ["README.md", "Silence cannot show a reveal.", "Silence proves a reveal."],
  ["README.md", "doctor --for contrast", "doctor --for test"],
  ["README.md", " --authorize-disposable-series", ""],
  ["README.md", "Never retry a series.", "Retry a series."],

  ["README.md", "plan --for contrast", "plan"],
  ["README.md", "--before-sha256", "--after-sha256"],
  ["README.md", "Never copy pins from a report.", "Copy pins from a report."],

  ["README.md", "A difference can still be broken.", "A difference proves a fix."],
  ["README.md", "### Explicitly unsupported for now", "### Supported"],
  [
    "README.md",
    "bash ./scripts/capability-drill.sh --surf-mode shim",
    "bash ./scripts/capability-drill.sh --surf-mode real",
  ],
  ["README.md", "agents: {page: {type: surf}}", "agents: {page: {type: bombadil}}"],
  ["README.md", "recommend 2.20.0+", "recommend 2.19.0+"],
  ["README.md", "bombadil 0.8.1", "bombadil 0.8.2"],
  ["README.md", "does **not** establish", "does establish"],
  ["README.md", "Inspect it.", "Inspect it. Add `--force`."],
  ["README.md", "loopback-only traffic.", "external traffic."],
  ["docs/api/examples.md", "type: bombadil", "type: api-fuzzer"],
  ["docs/api/examples.md", "Legacy 0.5.0 replay", "Legacy 0.6.0 replay"],
  ["prompts/web-tester.md", "`--confirm-flow`", "`--confirm-plan`"],
  ["prompts/web-tester.md", "`--a11y-snapshot=required`", "`--a11y-snapshot=fake`"],
  ["src/TEST-CAPABILITIES-AGENTS.md", "`--quick`", "`--supersede-receipt`"],
  [
    "README.md",
    "Neither step proves behavior or grants permission.",
    "A ready plan grants permission.",
  ],
  ["examples/demo/README.md", '"$tc" demo --json', '"$tc" demo --json\n"$tc" predict'],
  ["docs/api/getting-started.md", "demo --json", "demo --json --autonomous"],
  ["docs/api/examples.md", "doctor --target node", "doctor --quick --target node"],
  ["docs/adoption/minimal-cli-smoke-walkthrough.md", '--sha256 "$sha256"', '--sha256 "$digest"'],
  ["src/TEST-CAPABILITIES-AGENTS.md", "Never retry or supersede.", "Always retry or supersede."],
  ["src/TEST-CAPABILITIES-AGENTS.md", "plan --config FILE", "plan --force --config FILE"],
  ["docs/LLM-TESTING-GUIDE.md", "--dry-run --proposal-output", "--proposal-output"],
  ["docs/LLM-TESTING-GUIDE.md", "--run-id ID", "--run-id ID --replay"],
  ["docs/TEST-CAPABILITIES-README.md", "Neither fuzzer verifies", "Either fuzzer verifies"],
  ["prompts/web-tester.md", "earlier acts may already have occurred", "no acts can have occurred"],
  ["prompts/web-tester.md", "web.yaml --json --capture", "web.yaml --json --self-heal"],
  ["prompts/web-tester.md", "are unsupported.", "are supported."],
  [
    "prompts/web-tester.md",
    "web.yaml --json --capture",
    "web.yaml --json --capture; echo unexpected",
  ],
]) {
  test(`${file} rejects drift: ${to}`, () => {
    assert.ok(Object.hasOwn(guides, file));
    const original = read(file);
    assert.ok(original.includes(from), `stale control: ${from}`);
    assert.throws(
      () => checkGuides((name) => (name === file ? original.replace(from, to) : read(name))),
      (error) => error.message.includes(file),
    );
  });
}

test("a visible flag is not necessarily handled; mutations and dialects cannot drift behind unchanged help", () => {
  const catalog = discoverCapabilities();
  for (const change of [
    ({ routes }) => {
      routes.find((r) => r.command === "test").flags.find((f) => f.name === "--self-heal").support =
        "supported";
    },
    ({ routes }) => {
      routes.find((r) => r.command === "test").flags.find((f) => f.name === "--capture").behavior =
        "refused";
    },
    ({ routes }) => {
      routes.find((r) => r.action === "flow").effect.effect = "read_only";
    },
    ({ sensors }) => {
      sensors.find((s) => s.name === "bombadil").dialects["0.9.0"] = "untested";
    },
  ]) {
    const copy = structuredClone(catalog);
    change(copy);
    assert.throws(() => checkCatalog(copy), assert.AssertionError);
  }
});

test("a source file, tarball listing or mismatched guide cannot stand in for an installed example", () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "guide-package-")));
  try {
    const listed = ["package.json", "README.md"];
    writeFileSync(path.join(root, "package.json"), read("package.json"));
    assert.throws(
      () => checkGuidePackage(root, ["package.json"]),
      /missing from tarball: README.md/,
    );
    assert.throws(() => checkGuidePackage(root, listed), { code: "ENOENT" });
    writeFileSync(path.join(root, "README.md"), "Stale version");
    assert.throws(() => checkGuidePackage(root, listed), /installed guide differs/);
    for (const checkout of [
      "src/TEST-CAPABILITIES-AGENTS.md",
      "prompts/web-tester.md",
      "docs/LLM-TESTING-GUIDE.md",
    ]) {
      assert.throws(
        () => checkGuidePackage(root, [...listed, checkout]),
        (error) => error.actual === checkout,
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
