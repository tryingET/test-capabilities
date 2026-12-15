---
summary: "Integration patterns for composing TEST-CAPABILITIES into broader workflows."
read_when:
  - "You are designing how TEST-CAPABILITIES fits into a larger testing flow"
  - "You need reusable implementation patterns rather than single examples"
type: "reference"
---

# Integration patterns

Checkout reference, not published npm 0.4.0. Start with the [README](../../README.md). These are separate examples, not a script: run only approved operations on isolated fixtures after exact preflight. Stop on uncertainty. Quantum and prediction are parked, not target tests.

> Supported integration patterns for the current runtime contract.

---

## Pattern: operation-kernel dispatch

```typescript
import { executeCliOperation } from 'test-capabilities';

const output = await executeCliOperation(
  { command: 'test' },
  {
    config: 'cli.yaml', // reviewed CLI-only example from the README
  },
);

console.log(output.summary.determination);
```

Use this when you want the shipped fail-closed command surface from TypeScript without shelling out to the CLI binary.

---

## Pattern: Capability-backed CLI smoke

```typescript
import { createTestCapabilities } from 'test-capabilities';

async function runCliSmoke(command: string) {
  const suite = createTestCapabilities({
    version: '2.0',
    name: 'CLI Smoke',
    targets: { cli: command },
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
    quantum: { enabled: false },
    chaos: { enabled: false },
  });

  return suite.run();
}
```

---

## Pattern: Bombadil property exploration

```typescript
import { createTestCapabilities } from 'test-capabilities';

async function runBombadilExploration() {
  const origin = 'http://127.0.0.1:3000'; // separately approved disposable fixture
  const suite = createTestCapabilities({
    version: '2.0',
    name: 'Bombadil Exploration',
    targets: { web: origin },
    mutation: { allowOrigins: [origin] },
    agents: {
      web: {
        enabled: true,
        type: 'bombadil',
        intensity: 'normal',
        duration: '10s',
      },
    },
    intelligence: {
      selfHealing: false,
      prediction: false,
      correlation: true,
      collective: false,
    },
    quantum: { enabled: false },
    chaos: { enabled: false },
  });

  return suite.run();
}
```

Use this when you want a supported, bounded Bombadil run through the orchestrator instead of calling the binary ad hoc. The runtime resolves `TEST_CAPABILITIES_BOMBADIL_BIN`, then a built source checkout referenced by `TEST_CAPABILITIES_BOMBADIL_REPO`, then repo-local `external/bombadil`, then `bombadil` on `PATH`.
Require durable receipts. See [exact versions and evidence limits](config.md#agents). Neither a successful exit nor an applied receipt proves the target.

---

## Pattern: surf exploration wrapper

```bash
# Syntax fixture only; use the approved loopback example from the README.
test-capabilities surf explore --url https://example.com
```

Use this when you want the TEST-CAPABILITIES command surface but the real work happens inside the surf CLI and its browser extension. The CLI/orchestrator exploration path resolves `TEST_CAPABILITIES_SURF_BIN`, `surf` on `PATH`, or `~/.local/bin/surf`, refuses builds without `wait.ready`/`extract`, and runs in an owned tab gated by typed readiness. The [Session interface](api-surf.md) is exported.

---

## Pattern: selector proposals only

```bash
test-capabilities heal --dir ./tests --dry-run --proposal-output proposals.json --verification-output verification.json
```

Use fresh private paths. Check [applicability and refusal reasons](api-healing.md), not confidence
alone. No automatic apply. Omitting `--dry-run` selects apply; writes require separate permission,
reviewed inputs, an external checkpoint and durable receipts.

---

## Pattern: direct prediction monitoring (parked)

> The prediction engine is available as a library API even though the orchestrator CLI path keeps prediction fail-closed for now.

```typescript
import { PredictionCollector, PredictionEngine } from 'test-capabilities';

async function samplePrediction() {
  const collector = new PredictionCollector();
  const engine = new PredictionEngine();

  const metrics = await collector.collectMetrics('service-a');
  return engine.analyze(metrics);
}
```

---

## Pattern: quantum simulation (parked)

```bash
test-capabilities quantum --target https://staging.example.com --branches 250 --collapse
```

Use this as a separate simulator lane instead of assuming the orchestrator path runs every experimental subsystem.

---

## Pattern: CI contract gate

```yaml
name: TEST-CAPABILITIES Contract Gate

on: [pull_request]

jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
      - run: npm install
      - run: npm run build
      - run: npm test
      - run: npm run consumer:smoke
```

---

## Pattern: fail-closed config review

```yaml
version: '2.0'
name: 'Staging CLI Smoke'

targets:
  cli: 'node'
  web: 'https://staging.example.com'

agents:
  cli:
    enabled: true
    type: cli-tester
    intensity: normal

intelligence:
  self_healing: false
  prediction: false
  correlation: true
  collective: false

quantum:
  enabled: true
  branches: 100
  collapse_strategy: significance
  max_depth: 20
  timeout: 30s

chaos:
  enabled: false
```

This pattern works because every enabled feature maps to a real implementation path.
