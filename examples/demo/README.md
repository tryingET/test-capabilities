---
summary: "Packaged zero-external-dependency demo for the CLI smoke + observation diagnostics use case."
read_when:
  - "You want the fastest functional proof that test-capabilities works after install"
  - "You are validating the packaged demo fixture"
type: "guide"
---

# Built-in demo: CLI smoke + observation diagnostics

This fixture is the polished first public use case for `test-capabilities`.
It proves the package can run a real CLI command through the fail-closed `cli-tester` orchestrator path and emit `observation.v1` diagnostic evidence without a surf CLI, Bombadil, network access, or a target application.

## Command

Use [the package README](../../README.md) to select `tc` from this local build or its tarball,
not an assumed registry version. With permission to execute this packaged fixture:

```bash
"$tc" demo --json
```

For your own target follow the README's separate `init`, `doctor --for test`, `plan`,
authorized `test` and offline `explain` steps. A target override alone could leave other agents
enabled. Do not retry an uncertain act.

## What this demo proves

- the installed CLI can load the built runtime
- the shipped `examples/demo/cli-demo.mjs` fixture resolves and runs with `--help`
- the orchestrator records a passing `observation.v1` smoke signal
- the JSON envelope is stable enough for agents and CI smoke probes

The surf CLI and Bombadil-compatible runtimes remain optional until you need browser/property exploration.
