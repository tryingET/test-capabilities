import assert from "node:assert/strict";
import {
  checkoutShell,
  cli,
  externalSuites,
  guides,
  quickSuite,
  references,
  refusedOptions,
  sketch,
  webSuite,
} from "./guide-contract.mjs";

// Deliberately limited Markdown dialect. Never pass any match (even YAML) to a runner.
function examples(file, text, expected) {
  const shell = [];
  const yaml = [];
  const plain = text.replace(/^ *```(\w*)\n([\s\S]*?)^ *```$/gm, (_, kind, body) => {
    if (kind === "bash") {
      shell.push(
        ...body
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith("#")),
      );
    } else if (kind === "yaml") yaml.push(body);
    else
      assert.ok(
        (file === "docs/api/examples.md" && kind === "typescript") ||
          (file === "docs/api/getting-started.md" && kind === "text") ||
          (expected === sketch && ["", "typescript", "json"].includes(kind)),
        `${file}: unexpected ${kind} block`,
      );
    return "";
  });
  assert.doesNotMatch(plain, /```|~~~/, `${file}: unrecognized fence`);
  assert.deepEqual(shell, expected.shell ?? [], `${file}: shell commands`);
  const inline = [...plain.replace(/\n> /g, " ").matchAll(/`([^`]+)`/g)].map(([, code]) =>
    code.replace(/\s+/g, " "),
  );
  assert.deepEqual(
    inline.filter((s) => s.includes(" ")),
    expected.inline,
    `${file}: inline commands`,
  );
  const standalone =
    /^(?:-\S+|cli|surf|test|test-capabilities|demo|doctor|init|plan|explain|predict|visualize|report|assert|compare|replay|heal|inspect|capabilities)$/;
  assert.deepEqual(
    inline.filter((s) => standalone.test(s)),
    references[file]?.split(" ") ?? [],
    `${file}: switches and command references`,
  );
  if (file === "docs/api/examples.md") {
    assert.deepEqual(
      yaml,
      [quickSuite, ...externalSuites],
      `${file}: CLI, web and legacy replay shapes`,
    );
  } else
    assert.deepEqual(yaml, file === "README.md" ? [webSuite] : [], `${file}: unexpected fixture`);
}

export function checkGuides(read) {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.version, "0.5.0", "revisit local vs registry version labels");
  assert.equal(pkg.engines.node, ">=22");
  for (const [file, expected] of Object.entries(guides)) {
    const text = read(file);
    const [guide, reference] = file === "README.md" ? text.split("### Implemented today") : [text];
    if (file === "README.md") {
      assert.ok(reference, `${file}: capability table`);
      const scripts = [...reference.matchAll(/^```bash\n([\s\S]*?)^```$/gm)]
        .flatMap(([, body]) => body.split("\n"))
        .map((line) => line.replace(/(?:^|\s+)# .*/, "").trim())
        .filter(Boolean);
      assert.deepEqual(scripts, checkoutShell, `${file}: checkout recipes`);
      assert.match(reference, /`quantum` command \| Parked/);
      assert.match(
        reference,
        /`terminal-fuzzer` orchestrator agent \| Implemented \| Experimental/,
      );
      assert.match(
        reference,
        /^### Explicitly unsupported for now$/m,
        `${file}: unsupported section`,
      );
      assert.match(reference, /CLI commands: `predict`, `visualize`, `report`/);
      assert.match(
        reference,
        /`test` flags: `--autonomous`, `--self-heal`, `--predict`, `--fail-threshold`, `--upload-artifacts`, `--report`/,
      );
      assert.match(reference, /surf actions: `assert`, `compare`, `replay`/);
      assert.doesNotMatch(reference, /^\s*npm run capability:drill(?! -- --surf-mode shim)/m);
    }
    examples(file, guide, expected);
    const normalized = guide.replace(/\n> /g, " ").replace(/\s+/g, " ");
    for (const clause of expected.require)
      assert.ok(normalized.includes(clause), `${file}: missing ${clause}`);
    for (const [, name] of text.matchAll(/^npm run (?:--silent )?([\w:-]+)/gm)) {
      assert.ok(Object.hasOwn(pkg.scripts, name), `${file}: missing script ${name}`);
    }
  }
}

// Check the catalog of the very build under test, not the CLI help renderer. Refused
// compatibility flags are registered too; a bare name match would get them wrong.
export function checkCatalog({ routes, sensors }) {
  const route = (command, action = null) =>
    routes.find((r) => r.command === command && r.action === action);
  const sensor = (name) => sensors.find((s) => s.name === name);
  for (const example of Object.values(cli)) {
    const [command, ...args] = example.split(" ");
    const r = route(command, command === "surf" ? args[0] : null);
    assert.equal(r?.support, "supported", example);
    for (const token of args.filter((arg) => arg.startsWith("--"))) {
      checkFlag(r, token.split("=")[0]);
    }
  }
  function checkFlag(r, name, behavior = "handled") {
    const flag = r.flags.find((f) => f.name === name);
    assert.equal(flag?.support, behavior === "handled" ? "supported" : "unsupported", name);
    assert.equal(flag.behavior, behavior, name);
  }
  for (const option of refusedOptions) checkFlag(route("test"), option.split(" ")[0], "refused");
  checkFlag(route("test"), "--retain-last");
  checkFlag(route("surf", "explore"), "--config", "ignored");
  checkFlag(route("surf", "explore"), "--file", "refused");
  checkFlag(route("surf", "explore"), "--a11y-snapshot");
  for (const action of ["apply", "flow"]) {
    checkFlag(route("surf", action), "--submit");
    checkFlag(route("surf", action), action === "apply" ? "--confirm-plan" : "--confirm-flow");
  }
  for (const action of ["plan", "apply", "flow"]) {
    const r = route("surf", action);
    assert.equal(r?.support, "supported");
    assert.equal(r.effect.effect, action === "plan" ? "read_only" : "mutating");
  }
  for (const action of ["assert", "compare", "replay"])
    assert.equal(route("surf", action)?.support, "unsupported");
  for (const command of ["predict", "visualize", "report"])
    assert.equal(route(command)?.support, "unsupported");
  assert.equal(route("quantum")?.support, "parked");
  assert.equal(sensor("cli-tester")?.support, "supported");
  assert.equal(sensor("api-fuzzer")?.support, "unsupported");
  assert.equal(sensor("surf")?.support, "supported");
  assert.match(
    sensor("surf").prerequisites,
    /recommend 2\.20\.0\+; require wait.ready and extract/,
  );
  for (const name of ["bombadil", "terminal-fuzzer"]) {
    const row = sensor(name);
    assert.equal(row.support, name === "bombadil" ? "supported" : "experimental");
    assert.equal(row.effect.effect, "mutating");
    assert.deepEqual(Object.keys(row.dialects).sort(), ["0.5.0", "0.8.1"]);
  }
}
