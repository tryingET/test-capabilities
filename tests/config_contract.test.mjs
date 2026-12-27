import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { importRuntimeModule } from "./helpers/runtime-dist.mjs";

const { TestCapabilitiesConfigSchema, TestCapabilitiesOrchestrator } =
  await importRuntimeModule("index.js");
const { inspectConfig, loadConfig, readConfigYaml } = await importRuntimeModule(
  "core/operations/config-load-core.js",
);
const { loadYaml } = await importRuntimeModule("core/yaml.js");

test("config schema accepts bounded propagation topology overrides", () => {
  const parsed = TestCapabilitiesConfigSchema.parse({
    version: "2.0",
    name: "Topology Override",
    targets: { cli: process.execPath },
    agents: {
      cli: {
        enabled: true,
        type: "cli-tester",
        intensity: "normal",
      },
    },
    intelligence: {
      correlation: true,
      propagation_topology: {
        include_defaults: false,
        edges: [{ upstream: "web", downstream: "api" }],
      },
    },
  });

  assert.equal(parsed.intelligence?.propagationTopology?.includeDefaults, false);
  assert.deepEqual(parsed.intelligence?.propagationTopology?.edges, [
    { upstream: "web", downstream: "api" },
  ]);
});

test("config schema rejects self-referential propagation topology edges", () => {
  assert.throws(
    () =>
      TestCapabilitiesConfigSchema.parse({
        version: "2.0",
        name: "Invalid Topology",
        targets: { cli: process.execPath },
        agents: {
          cli: {
            enabled: true,
            type: "cli-tester",
          },
        },
        intelligence: {
          correlation: true,
          propagationTopology: {
            includeDefaults: false,
            edges: [{ upstream: "api", downstream: "api" }],
          },
        },
      }),
    /distinct upstream and downstream components/,
  );
});

test("canonical YAML config parses through the fail-closed schema", async () => {
  const raw = loadYaml(readFileSync(new URL("../test-capabilities.yaml", import.meta.url), "utf8"));
  const parsed = TestCapabilitiesConfigSchema.parse(raw);

  assert.equal(parsed.version, "2.0");
  assert.equal(parsed.intelligence?.selfHealing, false);
  assert.equal(parsed.intelligence?.prediction, false);
  assert.equal(parsed.intelligence?.correlation, true);
  assert.equal(parsed.quantum?.collapseStrategy, "significance");
  assert.equal(parsed.quantum?.maxDepth, 20);
  assert.equal(parsed.chaos?.enabled, false);

  const result = await new TestCapabilitiesOrchestrator({
    ...parsed,
    targets: { cli: process.execPath },
    agents: {
      cli: {
        enabled: true,
        type: "cli-tester",
        intensity: "normal",
      },
    },
    quantum: {
      ...(parsed.quantum ?? {}),
      enabled: false,
    },
  }).run();

  assert.equal(result.passed, true);
  assert.equal(result.coverage.overall > 0, true);
  assert.equal(result.coverage.status, "partial");
});

function surfConfig(agent) {
  return {
    version: "2.0",
    name: "Ready Selector",
    targets: { web: "https://example.com/" },
    agents: { web: agent },
  };
}

test("agents.<name>.readySelector parses on a surf agent, under either spelling (AK #5568)", () => {
  const camel = TestCapabilitiesConfigSchema.parse(
    surfConfig({ type: "surf", readySelector: "#play" }),
  );
  assert.equal(camel.agents.web.readySelector, "#play");

  const snake = TestCapabilitiesConfigSchema.parse(
    surfConfig({ type: "surf", ready_selector: "#play" }),
  );
  assert.equal(snake.agents.web.readySelector, "#play");
  assert.equal("ready_selector" in snake.agents.web, false);

  // absent stays absent: a config written before the key parses to the shape it always had
  const plain = TestCapabilitiesConfigSchema.parse(surfConfig({ type: "surf" }));
  assert.equal("readySelector" in plain.agents.web, false);
});

test("agents.<name>.readySelector refuses an empty selector and any non-surf agent", () => {
  assert.throws(
    () => TestCapabilitiesConfigSchema.parse(surfConfig({ type: "surf", readySelector: "" })),
    /readySelector/,
  );
  for (const type of ["bombadil", "cli-tester", "terminal-fuzzer"]) {
    assert.throws(
      () => TestCapabilitiesConfigSchema.parse(surfConfig({ type, readySelector: "#play" })),
      /readySelector is read only by 'surf' agents/,
      type,
    );
  }
});

test("agents.<name>.frameHint parses beside a readySelector, under either spelling (AK #5885)", () => {
  const camel = TestCapabilitiesConfigSchema.parse(
    surfConfig({ type: "surf", readySelector: "#play", frameHint: "urlPrefix=https://embed/" }),
  );
  assert.equal(camel.agents.web.frameHint, "urlPrefix=https://embed/");

  const snake = TestCapabilitiesConfigSchema.parse(
    surfConfig({ type: "surf", ready_selector: "#play", frame_hint: "selector=iframe#player" }),
  );
  assert.equal(snake.agents.web.frameHint, "selector=iframe#player");
  assert.equal("frame_hint" in snake.agents.web, false);
});

test("agents.<name>.frameHint refuses without a readySelector, off surf, and in a shape it cannot read", () => {
  assert.throws(
    () =>
      TestCapabilitiesConfigSchema.parse(
        surfConfig({ type: "surf", frameHint: "urlPrefix=https://embed/" }),
      ),
    /frameHint needs readySelector/,
  );
  assert.throws(
    () =>
      TestCapabilitiesConfigSchema.parse(
        surfConfig({ type: "bombadil", readySelector: "#p", frameHint: "urlPrefix=https://e/" }),
      ),
    /frameHint is read only by 'surf' agents/,
  );
  for (const shape of ["https://embed/", "url=https://embed/", "selector=", ""]) {
    assert.throws(
      () =>
        TestCapabilitiesConfigSchema.parse(
          surfConfig({ type: "surf", readySelector: "#play", frameHint: shape }),
        ),
      /frameHint must be 'urlPrefix=<prefix>' or 'selector=<css>'/,
      shape,
    );
  }
});

test("agents.<name>.frameProbe: surf only, with a readySelector, under either spelling (AK #5569)", () => {
  const parsed = TestCapabilitiesConfigSchema.parse(
    surfConfig({ type: "surf", ready_selector: "#play", frame_probe: true }),
  );
  assert.equal(parsed.agents.web.frameProbe, true);
  assert.throws(
    () => TestCapabilitiesConfigSchema.parse(surfConfig({ type: "surf", frameProbe: true })),
    /frameProbe needs readySelector/,
  );
  assert.throws(
    () =>
      TestCapabilitiesConfigSchema.parse(
        surfConfig({ type: "bombadil", readySelector: "#p", frameProbe: true }),
      ),
    /frameProbe is read only by 'surf' agents/,
  );
});

/** `count` mappings that merge 15 keys each; js-yaml charges 15 + 1 per merge, so 16 are 256. */
const merging = (count) =>
  [
    "base: &base",
    ...Array.from({ length: 15 }, (_, i) => `  k${i}: ${i}`),
    ...Array.from({ length: count }, (_, i) => `m${i}:\n  <<: *base`),
  ].join("\n");

test("AK11451: a config whose YAML merges expand past 256 keys is refused by line, and one at 256 is read", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tc-yaml-merge-"));
  try {
    const over = path.join(dir, "over.yaml");
    writeFileSync(over, merging(17), "utf8");
    assert.throws(() => loadConfig(over), {
      code: "config_invalid",
      message: /^Invalid YAML in .*over\.yaml at line \d+, column \d+; .*limit of 256 merged keys/,
    });
    const inspected = inspectConfig(over);
    assert.equal(inspected.shape.valid, false);
    assert.match(inspected.shape.detail, /Invalid YAML.*256 merged keys/);

    const at = path.join(dir, "at.yaml");
    writeFileSync(at, merging(16), "utf8");
    assert.equal(readConfigYaml(at).raw.m15.k14, 14);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("AK11451: a config that is not YAML or cannot be read is config_invalid and its text is not repeated", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tc-yaml-broken-"));
  try {
    const broken = path.join(dir, "broken.yaml");
    writeFileSync(broken, "token: canary-7f3a\nx: [1\n", "utf8");
    for (const [file, message] of [
      [
        broken,
        /^Invalid YAML in .*broken\.yaml at line \d+, column \d+; close every \[ \], \{ \} and quote/,
      ],
      [dir, /^Cannot read .*check the file and its permissions$/],
    ]) {
      assert.throws(() => loadConfig(file), { code: "config_invalid", message });
      assert.match(inspectConfig(file).shape.detail, message);
    }
    assert.throws(
      () => loadConfig(broken),
      (error) => !JSON.stringify([error.message, error.details]).includes("canary-7f3a"),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("AK11451: surf without --config runs on defaults where no default file exists, and refuses a named file that is missing", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tc-surf-default-"));
  const cli = path.join(import.meta.dirname, "..", "bin", "test-capabilities");
  const refusal = (...extra) => {
    const args = ["surf", "plan", "--url", "http://127.0.0.1:9/", "--field", "selector:#a=b"];
    const run = spawnSync(process.execPath, [cli, ...args, "--out", "p.json", "--json", ...extra], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, TEST_CAPABILITIES_SURF_BIN: path.join(dir, "no-surf") },
    });
    return JSON.parse(run.stdout).error;
  };
  try {
    assert.match(refusal().message, /no executable surf CLI/, "past the config, stopped by Surf");
    assert.equal(refusal("--config", "test-capabilities.yaml").code, "config_not_found");
    writeFileSync(path.join(dir, "test-capabilities.yaml"), "mutation: [", "utf8");
    assert.equal(refusal().code, "config_invalid", "a default file that exists is read");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("AK11966: only yaml.ts imports js-yaml, so no load misses the merge tag and its cap", () => {
  const src = path.join(import.meta.dirname, "..", "src");
  const importers = readdirSync(src, { recursive: true })
    .filter((name) => name.endsWith(".ts"))
    .filter((name) => /["']js-yaml["'/]/.test(readFileSync(path.join(src, name), "utf8")));
  assert.deepEqual(importers, [path.join("core", "yaml.ts")]);
});

test("AK11966: merges, empty files and the one-document rule stay as they were before js-yaml 5", () => {
  const merged = loadYaml("a: &a { x: 1, y: 1 }\nb: &b { y: 2, z: 2 }\nc:\n  x: 9\n  <<: [*a, *b]");
  assert.deepEqual(merged.c, { x: 9, y: 1, z: 2 });
  for (const empty of ["", "# only a comment\n"]) assert.equal(loadYaml(empty), undefined);
  assert.throws(() => loadYaml("a: 1\n---\nb: 2"), /expected a single document/);
});

test("AK11966: a date is text, 0b11 and +0x1F stay numbers, further lines need indentation", () => {
  assert.deepEqual(loadYaml("on: push\nday: 2026-12-27\nbits: 0b11\nhex: +0x1F"), {
    on: "push",
    day: "2026-12-27",
    bits: 3,
    hex: 31,
  });
  const dir = mkdtempSync(path.join(os.tmpdir(), "tc-yaml-indent-"));
  try {
    const file = path.join(dir, "suite.yaml");
    for (const [text, line] of [
      ["targets: {\n  cli: node\n}\n", 3],
      ['title: "one\ntwo"\n', 2],
      ["steps: [\nx\n ]\n", 2],
    ]) {
      writeFileSync(file, text, "utf8");
      assert.throws(() => readConfigYaml(file), {
        code: "config_invalid",
        message: new RegExp(`at line ${line}, column 1; close every .* and indent each`),
      });
    }
    writeFileSync(file, "targets: {\n  cli: node\n }\n", "utf8");
    assert.deepEqual(readConfigYaml(file).raw, { targets: { cli: "node" } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
