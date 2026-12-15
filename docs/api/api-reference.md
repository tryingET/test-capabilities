---
summary: "Entry index for the programmatic TEST-CAPABILITIES API surface."
read_when:
  - "You need the top-level API exports and doc map"
  - "You are looking for the right API subdocument to read next"
type: "reference"
---

# API Reference

> Checkout reference for this build, not published npm 0.4.0. See the [README](../../README.md) for the packed consumer path and local-only examples.

The package exports a broader **library surface** than the currently supported fail-closed CLI wrapper. This document focuses on the exported TypeScript API.

---

## Installation

Inside this repo, build locally with:

```bash
npm ci
npm run build
```

For consumer validation, use the packed artifact / tarball flow exercised by `npm run consumer:smoke` rather than assuming a public registry install.

---

## Core exports

```typescript
import {
  // Runtime helpers
  CAPABILITY_MATRIX,
  CLI_OPERATION_REGISTRY,
  CLI_ROUTE_MANIFEST,
  ROOT_CAUSE_FAILURE_CLASSES,
  assertSupportedCliCommand,
  createTestCapabilities,
  discoverCapabilities,
  inspectProject,
  planTest,
  SurfSession,
  executeCliOperation,
  executeDemoOperation,
  executeInitOperation,
  validateCapabilityContract,

  // Orchestrator
  TestCapabilitiesOrchestrator,

  // Self-healing
  SelfHealingEngine,
  TestFileHealer,

  // Prediction (parked, D1: exported, tested, produces no target evidence)
  PredictionEngine,
  GradientBoostingPredictor,
  PredictionCollector,

  // Quantum (parked, D1: exported, tested, produces no target evidence)
  QuantumSimulator,
  QuantumTestRunner,

  // Types
  TestCapabilitiesConfig,
  TestResult,
  Finding,
  Observation,
  Prediction,
  QuantumResult,
  RootCauseFailureClass,
  VERSION,
} from 'test-capabilities';
```

---

## Quick reference

| What you want | Use this |
|---------------|----------|
| Dispatch a registered operation (not a static verb) | `executeCliOperation(route, input)` |
| Inspect the shipped CLI/kernel surface | `CLI_OPERATION_REGISTRY` / `CLI_ROUTE_MANIFEST` |
| Run zero-external-dependency diagnostics | `executeCliOperation({ command: 'doctor' }, {})` |
| Generate a minimal starting config | `executeCliOperation({ command: 'init' }, { output: 'test-capabilities.yaml' })` or `executeInitOperation({ output })` |
| Run built-in zero-external-dependency functional demo | `executeCliOperation({ command: 'demo' }, {})` or `executeDemoOperation({})` |
| Run the supported orchestrator path | `createTestCapabilities(config).run()` |
| Run the primary CLI suite with machine-readable output | `test-capabilities test --config <file> --json` / `executeCliOperation({ command: 'test' }, { config, json: true })` |
| Inspect bounded root-cause class vocabulary | `ROOT_CAUSE_FAILURE_CLASSES` / `RootCauseFailureClass` |
| Validate a config against the capability contract | `validateCapabilityContract(config)` |
| Browser control from the library | `Session` and `SurfSession` for an owned tab; see [api-surf.md](api-surf.md) |
| Suggest a selector change | `new SelfHealingEngine().heal(ctx)` |
| Predict failures as a library API (parked) | `new PredictionEngine().analyze(metrics)` |
| Run quantum simulation (parked) | `new QuantumTestRunner().run(url)` |

---

## Detailed API docs

- **[Browser surface](api-surf.md)** - `Session`, `SurfSession`, `surf explore`, form plan/apply and file flow
- **[Self-Healing](api-healing.md)** - Selector proposals, applicability checks and conditional writes
- **[Prediction](api-prediction.md)** - Prediction library APIs (parked)
- **[Quantum](api-quantum.md)** - Parallel universe simulation (parked)
- **[Types](types.md)** - Full type definitions

---

## `executeCliOperation(route, input)`

Start outside the registry. Read only a permitted local directory and the CLI-only example
from the README. Static discovery does not probe tools or execute targets.

```typescript
import { discoverCapabilities, inspectProject, planTest } from 'test-capabilities';
const catalog = discoverCapabilities();
const hints = inspectProject('.');
const plan = await planTest({ config: 'cli.yaml' });
```

With separate permission for tool probes, check the exact config using
`executeCliOperation({ command: 'doctor' }, { for: 'test', config: 'cli.yaml' })`.
Require ready preflight. A plan with a candidate still needs independent authorization.
For planned runs use the CLI's literal candidate and keep `--expect-plan`. See
[planning](cli.md#static-test-planning). A web plan can't probe a page.

The following is an alternative, **direct** library execution after authorization, not a plan
check. Choose one execution path only. This returns a sensitive full envelope.

```typescript
import { executeCliOperation } from 'test-capabilities';

const output = await executeCliOperation(
  { command: 'test' },
  {
    config: 'cli.yaml',
  },
);

console.log(output.operationId); // 'test'
console.log(output.runId, output.effect, output.summary.determination);
```

A URL `target` replaces only `targets.web` for enabled Surf, Bombadil or effective quantum
(simulation only). Other nonempty overrides replace `targets.cli`. `quick` disables quantum
and prediction, not other agents or mutations. CLI-only handling of `--capture`, `--retain-last`,
independent pins and offline `explain` is separate from this envelope. Preserve artifacts and
locks; never retry or supersede an uncertain act.

### Zero-external-dependency doctor, init, and demo

```typescript
const doctor = await executeCliOperation(
  { command: 'doctor' },
  { config: './test-capabilities.yaml', target: 'node' },
);
const init = await executeCliOperation(
  { command: 'init' },
  { output: 'test-capabilities.local.yaml', target: 'node' },
);
const demo = await executeCliOperation({ command: 'demo' }, {});

console.log(doctor.status); // 'pass' when required package/runtime checks pass
console.log(doctor.summary.optionalWarnings); // includes optional receipt store warnings
console.log(init.written); // true when the config was written
console.log(demo.summary.health); // 'pass' when the built-in CLI fixture succeeds
```

`doctor` is the recommended first diagnostic path for public consumers because it does not require the surf CLI or Bombadil-compatible external tools. It validates package/runtime basics, package version metadata, config shape, and optional CLI target executability without running the target. `init` is the starting-config path: it writes a minimal valid `cli-tester` config and refuses overwrites unless `force` is set. `demo` is the first functional path: it runs the shipped `examples/demo/cli-demo.mjs` fixture through the same `cli-tester` orchestrator path used for real CLI targets. For the primary suite path, `test-capabilities test --json` prints the full `TestOperationResultEnvelope` returned by `executeCliOperation({ command: 'test' }, input)`.

`executeTestOperation(input)` and `executeCliOperation({ command: 'test' }, input)` each resolve a fresh request. The envelope's `input`, `effectiveConfig` and `effect` describe that invocation and are frozen in memory. Edit your own input or the file before the next call; an earlier effect query, `doctor` result or receipt cannot authorize it. A supplied run must be unused and match the current test effect, policy, ledger and receipt store or execution refuses with `config_invalid` before any agent runs. Give each invocation its own run, including concurrent calls.

---

## `createTestCapabilities(config)`

Create an orchestrator instance from an in-memory config, not a file reference. Construct another instance to change the suite. Each `run()` binds its own run and rechecks prerequisites. (`createNexus`, `NexusOrchestrator`, `NexusConfig` and the default export were removed in 0.4.0; use `createTestCapabilities`, `TestCapabilitiesOrchestrator` and `TestCapabilitiesConfig`.)

```typescript
import { createTestCapabilities } from 'test-capabilities';

const suite = createTestCapabilities({
  version: '2.0',
  name: 'CLI Smoke',
  targets: {
    cli: 'node',
  },
  agents: {
    cli: {
      enabled: true,
      type: 'cli-tester',
      intensity: 'normal',
    },
  },
  intelligence: {
    selfHealing: false,
    prediction: false,
    correlation: true,
    collective: false,
  },
  quantum: {
    enabled: false,
  },
  chaos: {
    enabled: false,
  },
});

const result = await suite.run();
```

### Important runtime note

The orchestrator is fail-closed.
For the current supported orchestrator path, you must configure:
- at least one enabled supported agent
- currently that means `bombadil`, `surf`, and/or `cli-tester`
- `targets.cli` when `cli-tester` is enabled; experimental `terminal-fuzzer` needs literal `terminal.command` or `targets.cli`
- `targets.web` when `bombadil` or `surf` is enabled or `quantum.enabled` is true
- a resolvable surf CLI when the supported Surf agent is enabled: `TEST_CAPABILITIES_SURF_BIN`, `surf` on `PATH`, or `~/.local/bin/surf` (nicobailon/surf-cli with `wait.ready`/`extract`; the retired `surf-go` env vars fail closed)
- a Bombadil binary through `TEST_CAPABILITIES_BOMBADIL_BIN`, a built source checkout referenced by `TEST_CAPABILITIES_BOMBADIL_REPO`, repo-local `external/bombadil`, or `bombadil` on `PATH` when the supported Bombadil agent is enabled

---

Both Bombadil fuzzers require separate mutation authorization, isolation and durable receipts; allowlist browser origins. Neither verifies a suite alone. See [versioned commands and limits](config.md#agents).

## Result shape

```typescript
interface TestResult {
  passed: boolean; // determination.value === "verified"
  determination: Determination;
  outcomes: ResultOutcome[];
  mutations?: MutationReceiptEnvelopeCopy[];
  duration: number;
  findings: Finding[];
  coverage: CoverageReport;
  observations?: Observation[];
  predictions?: Prediction[];
  quantumInsights?: QuantumInsights;
}
```

Read `determination` and classified outcomes with coverage gaps. A receipt records an act, not target success. See [exit codes](errors.md#exit-codes).

When correlation is enabled, `observations` can include diagnostic `root_cause` and `propagation` entries. These are evidence-bounded and non-authoritative: root-cause observations expose the selected bounded class as `semantics.failureClass`, and propagation observations expose the bounded heuristic link as `semantics.propagationLink`.

```typescript
import { ROOT_CAUSE_FAILURE_CLASSES } from 'test-capabilities';
import type { RootCauseFailureClass } from 'test-capabilities';

const knownClass: RootCauseFailureClass = 'command_resolution';
console.log(ROOT_CAUSE_FAILURE_CLASSES.includes(knownClass)); // true
```

---

## Version

```typescript
import { VERSION } from 'test-capabilities';
console.log(VERSION); // '0.4.0'
```
