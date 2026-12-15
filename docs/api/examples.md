---
summary: "Example-driven guide for common TEST-CAPABILITIES usage patterns."
read_when:
  - "You want concrete examples before implementing against the framework"
  - "You need copy-adaptable usage patterns for common tasks"
type: "reference"
---

# Examples

Checkout reference, not published npm 0.4.0. Start with the [README](../../README.md). These are separate examples, not a script: run only approved operations on isolated fixtures after exact preflight. Stop on uncertainty. Quantum and prediction are parked, not target tests.

> Runtime-accurate examples for the current supported surface.

---

## Example 1: built-in demo fixture

```bash
test-capabilities doctor
test-capabilities doctor --target node
test-capabilities demo
test-capabilities demo --json
```

`doctor` proves required package/runtime basics, config shape, and optional target executability without running the target. `demo` then runs the shipped `examples/demo/cli-demo.mjs` fixture through the same `cli-tester` orchestrator path used for real CLI targets. Its JSON envelope includes `coreUseCase.id = 'cli-smoke-observation'`, which is the first public release's polished zero-external flow.

---

## Example 2: operation-kernel dispatch

```typescript
import { executeCliOperation } from 'test-capabilities';

const doctor = await executeCliOperation(
  { command: 'doctor' },
  { target: 'node' },
);
const demo = await executeCliOperation({ command: 'demo' }, {});
console.log(demo.operationId, demo.summary.health);

const output = await executeCliOperation(
  { command: 'test' },
  {
    config: 'cli.yaml', // reviewed CLI-only example from the README
  },
);

console.log(output.operationId, output.summary.determination);
```

---

## Example 3: CLI smoke through the orchestrator

```yaml
# test-capabilities.yaml
version: '2.0'
name: 'CLI Smoke'

targets:
  cli: 'node'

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
  enabled: false

chaos:
  enabled: false
```

```bash
test-capabilities test --quick --config test-capabilities.yaml
# Machine-readable envelope for CI/agents:
test-capabilities test --quick --config test-capabilities.yaml --json
```

---

## Example 4: Programmatic orchestrator usage

```typescript
import { createTestCapabilities } from 'test-capabilities';

const suite = createTestCapabilities({
  version: '2.0',
  name: 'Programmatic CLI Smoke',
  targets: { cli: 'node' },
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

const result = await suite.run();
console.log(result.passed, result.coverage);
```

---

## Example 5: Bombadil-backed web exploration

Mutating alternatives, not retries. Require separate authorization and durable receipts. See [exact versions and limits](config.md#agents).

```yaml
version: '2.0'
name: 'Bombadil Web Exploration'

targets:
  web: 'http://127.0.0.1:3000'
mutation:
  allow_origins: ['http://127.0.0.1:3000']

agents:
  web:
    enabled: true
    type: bombadil
    intensity: normal
    duration: 10s
    bombadil:
      # Leave output_path unset for a private 0.8.1 trace file.
      headers:
        X-Test-Suite: smoke
      instrument_javascript: [files, inline]

intelligence:
  self_healing: false
  prediction: false
  correlation: true
  collective: false

quantum:
  enabled: false

chaos:
  enabled: false
```

```bash
TEST_CAPABILITIES_BOMBADIL_BIN=/path/to/bombadil \
  test-capabilities test --config test-capabilities.yaml --target http://127.0.0.1:3000 --quick
```

Run against a disposable fixture you own. A clean action observation alone leaves coverage unmeasured and the CLI exits 1 (unverified). For a built source checkout:

```bash
TEST_CAPABILITIES_BOMBADIL_REPO=/path/to/bombadil-source \
  test-capabilities test --config test-capabilities.yaml --target http://127.0.0.1:3000 --quick
```

If you are running inside this repo checkout, the orchestrator can use a built Bombadil-compatible source checkout referenced by `TEST_CAPABILITIES_BOMBADIL_REPO` before falling back to repo-local `external/bombadil` and then `bombadil` on `PATH`.
A source checkout only overrides the vendored fallback after it has a built binary; upstream Bombadil 0.5 no longer needs `esbuild`, though source builds may still expect `trunk` or the project Nix shell.

Legacy 0.5.0 replay shape only, not a recovery path or fresh evidence:

```yaml
agents:
  web:
    type: bombadil
    bombadil:
      reproduce_trace: .tmp/bombadil-traces/smoke/trace.jsonl
```

For 0.8.1 use a matching binary trace file instead. Replay omits `--exit-on-violation` and `--time-limit` and does not supply fresh evidence.

For a richer deterministic local regression, use the checked-in fixture runner:

```bash
# Trusted external 0.8.1, disposable loopback-only browser environment
export TEST_CAPABILITIES_BOMBADIL_BIN=/path/to/bombadil
npm run bombadil:smoke

# Or call the script directly when you want narrower control
bash ./scripts/bombadil-rich-smoke.sh --direct-only
bash ./scripts/bombadil-rich-smoke.sh --tc-only
```

This serves `examples/bombadil-rich/site/` on a temporary local port, requires decoded actions through the 0.8.1 adapter against it, and then runs the TEST-CAPABILITIES Bombadil-backed wrapper on the same fixture.

---

## Example 5b: surf exploration

```bash
# Syntax fixture only; use the approved loopback example from the README.
test-capabilities surf explore --url https://example.com
```

---

## Example 6: selector healing as a library workflow

```typescript
import { TestFileHealer } from 'test-capabilities';

const healer = new TestFileHealer();
const proposals = await healer.analyzeFile('./tests/login.spec.ts');

for (const proposal of proposals) {
  console.log(`${proposal.file}:${proposal.line}`);
  console.log(`- ${proposal.oldSelector}`);
  console.log(`+ ${proposal.newSelector}`);
}
```

---

## Example 7: prediction engine as a direct library API

> The prediction engine exists as a library surface, but it is not currently wired into the supported orchestrator CLI path.

```typescript
import { PredictionEngine } from 'test-capabilities';

const engine = new PredictionEngine();
const predictions = await engine.analyze({
  errorRate: 0.02,
  responseTimeP95: 600,
  cpuUsage: 0.3,
  memoryUsage: 0.4,
  diskUsage: 0.2,
  timeSinceDeployment: 3,
  hourOfDay: 10,
  dayOfWeek: 2,
  sessionDepthAvg: 4,
  rageClickRate: 0.02,
  abandonmentRate: 0.03,
  bounceRate: 0.1,
  filesChanged: 2,
  linesAdded: 30,
  linesDeleted: 10,
  testCoverageDelta: 0.01,
  recentFailures: 0,
  avgTimeBetweenFailures: 48,
});

console.log(predictions[0]);
```

---

## Example 8: quantum simulation

```typescript
import { QuantumTestRunner } from 'test-capabilities';

const runner = new QuantumTestRunner({
  branches: 200,
  collapseStrategy: 'significance',
  seed: 42,
});

const result = await runner.run('https://example.com');
console.log(result.collapsedFindings.length);
```

---

## Example 9: packaged consumer smoke

```bash
npm run consumer:smoke
```

`npm run check` checks onboarding commands, agent instructions and refusal controls against
an explicit inventory (`scripts/guide-contract.mjs`). `just ci` also runs the packed consumer
check above. The latter uses a private workspace outside the checkout, the installed CLI,
a local Node fixture and fake Surf. It never evaluates Markdown, runs real browser/fuzzer
examples or treats a simulated observation as real proof. With cached dependencies use
`npm_config_offline=true` for fully offline installation too. To change a supported CLI example,
update its inventory and packed assertions together. Maintainer recipes, library illustrations
and external-tool syntax are not a list of commands to execute.

For **separate opt-in real web proof**, follow the [isolated loopback procedure](../../README.md#web-reproduce-a-page-observation-instead).
Don't auto-detect a browser in CI or on a workstation. Skip the real trial without explicit
permission and a disposable profile. A shim result cannot establish actual browser behavior.


---

## Example 10: repo-local capability drill

```bash
npm run capability:drill -- --surf-mode shim
```

This repo-local harness exercises the currently shipped capabilities against deterministic local fixtures.
By default it uses the real surf CLI when `surf doctor --browser chromium` is OK and otherwise a deterministic shim; `--surf-mode shim` forces the shim (a fake `surf` built from `tests/fixtures/fake-surf.mjs` that speaks the surf-cli branch CLI/JSON shapes) so the wrapper path can be verified without a browser host. Real mode requires `TEST_CAPABILITIES_SURF_BIN`, `surf` on `PATH`, or `~/.local/bin/surf` with a passing `surf doctor`.

```bash
# Force the deterministic surf shim
bash ./scripts/capability-drill.sh --surf-mode shim

# Separate authorization and isolated browser required for real mode
bash ./scripts/capability-drill.sh --surf-mode real

# Emit machine-readable JSON for CI / agent consumers
bash ./scripts/capability-drill.sh --json --surf-mode shim --skip-build
```
