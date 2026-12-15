import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { importRuntimeModule, runtimeEnv } from "./helpers/runtime-dist.mjs";

const {
  CAPABILITIES_SCHEMA_VERSION,
  CAPABILITY_MATRIX,
  CLI_OPERATION_REGISTRY,
  CLI_ROUTE_MANIFEST,
  createCliParser,
  discoverCapabilities,
  executeCliOperation,
  validateCapabilityContract,
} = await importRuntimeModule("index.js");
const { declareCli } = await importRuntimeModule("core/cli-parser.js");
const guards = await importRuntimeModule("core/operations/support.js");
const { AGENT_EFFECTS } = await importRuntimeModule("core/operations/test/agent-findings.js");
const cli = fileURLToPath(new URL("../bin/test-capabilities", import.meta.url));
const catalog = discoverCapabilities();
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const schema = JSON.parse(read("schemas/testcapabilities.capabilities.v1.schema.json"));
const passport = new Map(
  JSON.parse(read("governance/capability-passport.json")).capabilities.map((item) => [
    item.id,
    item.support_state,
  ]),
);
const route = (id) => catalog.routes.find((item) => item.operationId === id);
const sensor = (name) => catalog.sensors.find((item) => item.name === name);
const option = (id, name) => route(id).flags.find((item) => item.name === name);

function run(args, expected = 0, cwd, preload) {
  const child = spawnSync(
    process.execPath,
    [...(preload ? ["--import", preload] : []), cli, ...args],
    {
      cwd,
      encoding: "utf8",
      timeout: 15000,
      env: runtimeEnv(
        cwd ? { HOME: cwd, PATH: cwd, TMPDIR: cwd, NODE_DISABLE_COMPILE_CACHE: undefined } : {},
      ),
    },
  );
  assert.ifError(child.error);
  assert.equal(
    child.status,
    expected,
    `${args.join(" ")}: ${child.stderr} ${child.stdout.slice(0, 300)}`,
  );
  return child;
}

// Fail even when the caller swallows probe errors. Package code and package.json may load,
// but neither caller config nor any installed testing runtime should be consulted.
const forbidProbes = `data:text/javascript,${encodeURIComponent(`
  import child from "node:child_process";
  import fs from "node:fs";
  import net from "node:net";
  import { syncBuiltinESMExports } from "node:module";
  function deny() { console.error("unexpected probe", new Error().stack); process.exit(85); }
  for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) child[name] = deny;
  net.Socket.prototype.connect = globalThis.fetch = deny;
  for (const api of [fs, fs.promises]) {
    for (const name of ["access", "exists", "open", "readFile", "stat", "lstat"]) {
      for (const key of [name, name + "Sync"]) {
        const original = api[key];
        if (original) api[key] = function (file, ...rest) {
          if (/test-capabilities\\.yaml$|\\/(surf|bombadil)$/.test(String(file))) deny();
          return original.call(this, file, ...rest);
        };
      }
    }
  }
  syncBuiltinESMExports();
`)}`;

test("discovery is byte-stable, tool-free and does not read caller config or mint a run", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "static-discovery-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const discover = (...args) => run(args, 0, cwd, forbidProbes).stdout;
  const first = discover("capabilities", "--json");
  writeFileSync(path.join(cwd, "test-capabilities.yaml"), "not YAML: [private-marker");
  assert.equal(discover("capabilities", "--json"), first);
  assert.deepEqual(JSON.parse(first), catalog);
  assert.deepEqual(catalog.assessment, {
    configured: "not_checked",
    operational: "not_checked",
    proven: "not_checked",
  });
  assert.match(catalog.boundary, /Neither proof nor permission.*never retry automatically/);
  assert.match(discover("--help"), /capabilities --json/);
  const human = discover("capabilities");
  for (const item of catalog.sensors) assert.ok(human.includes(`${item.name} [${item.support}]`));
  assert.match(human, /0\.5\.0: [^\n]+\n +0\.8\.1:/);
  assert.deepEqual(readdirSync(cwd), ["test-capabilities.yaml"]);
});

// Exercise the checked-in schema's specific closed objects, arrays, literals and vocabularies.
function checkShape(node, value, key = "catalog") {
  if (node.$ref) return checkShape(schema.$defs[node.$ref.split("/").at(-1)], value, key);
  if (node.const) return assert.equal(value, node.const, key);
  if (node.enum) return assert.ok(node.enum.includes(value), `${key}: ${value}`);
  const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  assert.ok([node.type].flat().includes(type), key);
  if (node.minLength) assert.ok(value.length >= node.minLength, key);
  if (type === "array")
    for (const [i, v] of value.entries()) checkShape(node.items, v, `${key}[${i}]`);
  if (type !== "object") return;
  assert.equal(node.additionalProperties, false, key);
  for (const name of node.required ?? []) assert.ok(Object.hasOwn(value, name), `${key}.${name}`);
  for (const [name, nested] of Object.entries(value)) {
    assert.ok(Object.hasOwn(node.properties, name), `${key}.${name}`);
    checkShape(node.properties[name], nested, `${key}.${name}`);
  }
}

test("schema, exports, implementation and support posture agree with the entire registry", async () => {
  assert.equal(CAPABILITIES_SCHEMA_VERSION, "testcapabilities.capabilities.v1");
  assert.equal(catalog.schemaVersion, CAPABILITIES_SCHEMA_VERSION);
  checkShape(schema, catalog);
  assert.deepEqual(
    catalog.routes.map((r) => [r.command, r.action, r.implementation, r.operationId]),
    CLI_ROUTE_MANIFEST.map((r) => [r.command, r.action ?? null, r.status, r.operationId ?? null]),
  );
  assert.deepEqual(
    catalog.routes
      .filter((r) => r.kind === "operation")
      .map((r) => r.operationId)
      .sort(),
    Object.keys(CLI_OPERATION_REGISTRY).sort(),
  );
  for (const item of catalog.routes) {
    const { command, action, implementation, operationId } = item;
    assert.equal(
      implementation,
      action ? CAPABILITY_MATRIX.cli.surfActions[action] : CAPABILITY_MATRIX.cli.commands[command],
    );
    assert.equal(item.support, passport.get(action ? `surf-action:${action}` : `cli:${command}`));
    if (!operationId) continue;
    const op = CLI_OPERATION_REGISTRY[operationId];
    assert.deepEqual(op.route, action ? { command, action } : { command });
    assert.equal(item.description, op.description);
    if (typeof op.effect !== "function") assert.deepEqual(item.effect, op.effect);
    else
      assert.equal(item.effect.effect, operationId === "surf.apply" ? "mutating" : "conditional");
  }
  assert.equal(catalog.routes.find((r) => r.command === "capabilities").kind, "static");
  await assert.rejects(executeCliOperation({ command: "capabilities" }, {}), {
    code: "unsupported_command",
  });
});

function label(item) {
  return item.support === "unsupported" ? "[unsupported compatibility]" : `[${item.support}]`;
}

test("every actual command, action and flag has its static support label in generated help", () => {
  const program = declareCli("");
  const doc = read("docs/api/cli-help.generated.md").replace(/\s+/g, " ");
  const root = run(["--help"]).stdout;
  const { command } = createCliParser("test-fixture");
  assert.deepEqual(
    catalog.globalFlags.map((f) => f.syntax),
    program
      .createHelp()
      .visibleOptions(program)
      .map((o) => o.flags),
  );
  for (const flag of catalog.globalFlags) assert.ok(root.includes(flag.syntax));
  assert.deepEqual(
    program.commands.map((p) => p.name()).sort(),
    Object.keys(CAPABILITY_MATRIX.cli.commands).sort(),
  );
  for (const parser of program.commands) {
    const name = parser.name();
    const rows = catalog.routes.filter((r) => r.command === name);
    const parent = rows.find((r) => !r.action);
    const line = root.split("\n").find((line) => line.trimStart().startsWith(`${name} `));
    assert.ok(line.includes(label(parent)), name);
    const help = run([name, "--help"]).stdout.trim().replace(/\s+/g, " ");
    assert.ok(doc.includes(help), name);
    assert.ok(help.includes(command(name).helpInformation().trim().replace(/\s+/g, " ")), name);
    assert.ok(help.includes(label(parent)), name);
    for (const row of rows) {
      if (row.action) assert.ok(help.includes(`${row.action} ${label(row)}`));
      if (row.kind === "operation") {
        assert.ok(help.includes(`Effect: ${row.effect.effect}`), row.operationId);
        assert.ok(help.includes(row.prerequisites), row.operationId);
        assert.ok(help.includes(row.evidenceLimit), row.operationId);
        assert.ok(help.includes(row.nextCheck), row.operationId);
      }
      if (row.kind === "group" || (row.action && row.kind === "compatibility")) continue;
      assert.deepEqual(
        row.flags.map((f) => f.syntax),
        parser.options.map((o) => o.flags),
      );
    }
    for (const option of parser.options) {
      const handled = rows.filter((r) =>
        r.flags.some((f) => f.syntax === option.flags && f.behavior === "handled"),
      );
      const status =
        handled.map((r) => r.action ?? r.support).join("/") || "unsupported compatibility";
      assert.ok(help.includes(`${option.flags} [${status}]`), `${name} ${option.flags} ${status}`);
    }
  }
});

test("test and shared Surf flags match the real guards including ignored explore config", () => {
  const checks = {
    test: guards.assertSupportedTestOptions,
    "surf.explore": guards.assertSupportedSurfExploreOptions,
    "surf.plan": guards.assertSupportedSurfPlanOptions,
    "surf.apply": guards.assertSupportedSurfApplyOptions,
    "surf.flow": guards.assertSupportedSurfFlowOptions,
  };
  for (const [id, check] of Object.entries(checks)) {
    for (const flag of route(id).flags) {
      const key = flag.name.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      const verify = () => check({ [key]: true });
      if (flag.behavior === "refused")
        assert.throws(verify, { code: "unsupported_option" }, `${id} ${key}`);
      else assert.doesNotThrow(verify, `${id} ${key}`);
      assert.equal(flag.support, flag.behavior === "handled" ? "supported" : "unsupported");
    }
  }
  assert.equal(option("surf.explore", "--config").behavior, "ignored");
  const parsed = CLI_OPERATION_REGISTRY["surf.explore"].inputSchema.parse({
    url: "https://local.invalid/",
    config: "ignored",
  });
  assert.ok(!Object.hasOwn(parsed, "config"));
  assert.equal(option("surf.explore", "--file").behavior, "refused");
  assert.equal(option("surf.flow", "--file").behavior, "handled");
  assert.equal(option("surf.apply", "--submit").behavior, "handled");
  assert.equal(route("surf.apply").effect.scope, "target");
  assert.match(route("surf.flow").prerequisites, /allowOrigins.*--confirm-flow/);
  assert.equal(route("surf.plan").effect.effect, "read_only");
  assert.match(route("surf.plan").evidenceLimit, /writes a plan/);
});

test("compatibility commands and actions, autonomous and self-heal refuse; parked simulation is runnable", () => {
  for (const command of ["predict", "visualize", "report"]) {
    const item = catalog.routes.find((r) => r.command === command);
    assert.equal(item.kind, "compatibility");
    assert.equal(item.effect, null);
    assert.ok(item.flags.every((f) => f.behavior === "refused"));
    assert.match(run([command], 1).stderr, /\[unsupported_command\]/);
  }
  for (const action of ["assert", "compare", "replay"]) {
    assert.equal(catalog.routes.find((r) => r.action === action).kind, "compatibility");
    assert.equal(
      JSON.parse(run(["surf", action, "--json"], 1).stdout).error.code,
      "unsupported_surf_action",
    );
  }
  for (const flag of ["--autonomous", "--self-heal"]) {
    assert.equal(option("test", flag).support, "unsupported");
    assert.equal(
      JSON.parse(run(["test", flag, "--json"], 1).stdout).error.code,
      "unsupported_option",
    );
  }
  assert.equal(route("quantum").support, "parked");
  assert.match(route("quantum").evidenceLimit, /no target contact/);
  assert.match(
    run(["quantum", "--target", "https://local.invalid/", "--branches", "1"]).stdout,
    /Universes Simulated: 1/,
  );
});

test("sensor availability is not proof: API refuses, terminal is experimental and both Bombadil dialects are bounded", () => {
  assert.deepEqual(
    catalog.sensors.map((s) => s.name),
    Object.keys(CAPABILITY_MATRIX.orchestrator.agents),
  );
  for (const { name, implementation, support, effect } of catalog.sensors) {
    assert.equal(implementation, CAPABILITY_MATRIX.orchestrator.agents[name]);
    assert.equal(support, passport.get(`agent:${name}`));
    assert.deepEqual(effect, support === "unsupported" ? null : AGENT_EFFECTS[name]);
    const check = () =>
      validateCapabilityContract({
        agents: { example: { type: name } },
        targets: { cli: "node", web: "https://local.invalid/" },
      });
    if (name === "api-fuzzer") assert.throws(check, { code: "unsupported_agent_type" });
    else assert.doesNotThrow(check);
  }
  assert.equal(sensor("api-fuzzer").support, "unsupported");
  assert.equal(sensor("terminal-fuzzer").support, "experimental");
  assert.match(sensor("surf").prerequisites, /surf-cli.*extension/);
  for (const name of ["bombadil", "terminal-fuzzer"]) {
    const item = sensor(name);
    assert.equal(item.effect.effect, "mutating");
    assert.match(item.evidenceLimit, /receipt is not a pass.*No coverage denominator/);
    assert.deepEqual(Object.keys(item.dialects), ["0.5.0", "0.8.1"]);
    assert.match(item.dialects["0.8.1"], /trace --json.*exit 0.*exit 2/);
  }
  assert.match(sensor("bombadil").dialects["0.5.0"], /fresh same-origin trace/);
  assert.match(sensor("terminal-fuzzer").dialects["0.5.0"], /Attempt evidence only/);
  const features = Object.fromEntries(catalog.features.map((f) => [f.name, f.support]));
  assert.equal(features.PredictionEngine, "parked");
  assert.equal(features.quantum, "parked");
  for (const name of ["intelligence.prediction", "intelligence.selfHealing", "chaos"])
    assert.equal(features[name], "unsupported");
});
