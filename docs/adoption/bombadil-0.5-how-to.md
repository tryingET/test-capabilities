---
summary: "Public adoption guide for using Bombadil 0.5.0 or 0.8.1 with test-capabilities browser and terminal-fuzzer slices."
read_when:
  - "When adopting Bombadil-backed browser testing through test-capabilities"
  - "When configuring the experimental terminal-fuzzer agent"
type: "how-to"
---

# Bombadil adoption guide: 0.5.0 and 0.8.1

Bombadil support in `test-capabilities` is intentionally fail-closed and bounded. You provide the binary; `test-capabilities` provides typed config, runtime execution, findings, and normalized `observation.v1` evidence.

## Install or point at Bombadil

Preferred for consumers:

```bash
export TEST_CAPABILITIES_BOMBADIL_BIN=/path/to/bombadil
"$TEST_CAPABILITIES_BOMBADIL_BIN" --version
```

Packed npm installs do not include Bombadil binaries. If no binary is available, Bombadil-backed agents fail with a runtime finding instead of reporting success.

`doctor` probes explicit providers only. Missing, implicit or incompatible providers are optional warnings. Each enabled run checks the selected executable with a bounded `--version` before sending it a target. Expect exactly `bombadil 0.5.0` or `bombadil 0.8.1`, exit 0 and no stderr. Other replies refuse the action, without trying a second invocation style. This identifies syntax, not the authenticity of the binary. Verify the release independently.

## Browser property exploration

```yaml
version: "2.0"
name: bombadil-browser-smoke
targets:
  web: "http://127.0.0.1:3000"
mutation:
  allow_origins: ["http://127.0.0.1:3000"]
agents:
  browser:
    type: bombadil
    enabled: true
    duration: 10s
    bombadil:
      # Omit output_path for a fresh 0.8.1 file. For 0.5.0 use a new directory per run.
      headers:
        X-Test-Capabilities: local-fixture
      width: 1280
      height: 720
      instrument_javascript: [files]
      chrome_grant_permissions: [local-network-access]
```

Run:

```bash
npx test-capabilities test --config ./test-capabilities.yaml --json
```

0.5.0 uses `test` and `test-external`; 0.8.1 uses `browser test` and `browser test-external`. External mode requires `remote_debugger` (HTTP/S) and forbids `headless` and `noSandbox`. Only use an isolated debugger you own; `create_target` is external-only. Disabled-control skipping, quiescence timers, and dialog auto-accept are Bombadil runtime behavior, not emulated behavior in this package.

## Reading the result

For 0.8.1, both browser and terminal exploration use `--time-limit` (whole seconds rounded down, minimum requested budget 1s), `--exit-on-violation` and a process watchdog with five extra seconds for startup and flushing. The output is a **new file**, never an existing directory or an overwrite. Choose a private existing parent or leave the path unset for a private temporary directory. Traces may contain screenshots, typed text and credentials. Protect them, remove them after inspection and never commit or publish them.

The adapter checks binary framing and uses the same executable's `trace --json` once (5s, under 8 Mi characters, file at most 64 MiB). It checks all rows, sequence, timestamps, state kind and browser origin. Decoder warnings, partial files, unsupported shapes, changed files and oversized replies cannot prove an observation. Results summarize counts, not decoded contents.

| 0.8.1 process result | Evidence interpretation |
| --- | --- |
| 0 | A clean trace needs a recognized action after the initial state. The initial state alone proves no action. |
| 1 | Runtime fault, even if a 16-byte header was written. |
| 2 | Only a fresh final named `False` or `Always(False)` violation supports a property finding. A property may already be false in the initial state. Otherwise this is a runtime fault. |
| Watchdog | Indeterminate, never a successful native completion. |

These exits describe Bombadil, **not** the outer CLI.

- **Receipt:** `applied` consumes one attempt. A banner on either stream or fresh trace bytes can suffice, even on a timeout or nonzero exit. With neither output nor a trace after launch, the outcome is `unknown` and the receipt blocks another attempt until resolved. A process that could not start settles `failed`.
- **Legacy 0.5.0 observation:** use a fresh `output_path` directory for each run. The writer appends to `trace.jsonl`. The reader checks the whole file (up to 8 MiB) for in-run timestamps, same-origin page records and resource counts showing a document and DOM nodes. Exit 0 with clean records supports a browser observation. Exit 2 with a final named `False` or `Always(False)` violation supports a property finding. Logs, arbitrary bytes, old rows and incomplete records do not. A timeout is indeterminate, even with output.
- **Coverage:** neither fuzzer counts the total edge cases. Read `coverage.unmeasuredDimensions` before interpreting numeric fields. A standalone clean observation still leaves the run `unverified`; a separate sensor can contribute measured coverage but cannot turn an empty observation into proof. Only a verified run exits 0; all other determinations exit 1.

## Trace reproduction

Use the same dialect to replay: pass the binary trace file for 0.8.1, or `trace.jsonl` for 0.5.0 as in this example:

```yaml
agents:
  browser-repro:
    type: bombadil
    enabled: true
    bombadil:
      reproduce_trace: .test-capabilities/bombadil-traces/trace.jsonl
```

The wrapper keeps the watchdog but omits `--exit-on-violation` and `--time-limit` during reproduction so Bombadil controls replay behavior. The input trace is not fresh evidence and replay does not certify the target.

For ordinary 0.8.1 reproduction, a fresh nonempty output on exit 0 or 2 gives `unverified_replay` (CLI exit 1). `payload.bytes` counts physical bytes, even for an invalid trace or a copy of the input. No fresh bytes means `empty_result`. Other engine errors remain faults. A captured step retains `replayBytes` for offline explanation, not the trace. Preserve inputs, outputs, receipts and locks. Stop for independent inspection; neither output nor receipt authorizes a retry.

## Experimental terminal fuzzer

The `terminal-fuzzer` agent is a typed, bounded slice over:

```bash
bombadil terminal test -- <command> [args...]
```

Example:

```yaml
version: "2.0"
name: bombadil-terminal-smoke
targets:
  cli: "node"
agents:
  terminal:
    type: terminal-fuzzer
    enabled: true
    duration: 5s
    terminal:
      args: ["--version"]
```

Or set the command inside the agent:

```yaml
agents:
  terminal:
    type: terminal-fuzzer
    enabled: true
    terminal:
      command: "node"
      args: ["--version"]
```

The `cli` runtime observation records the attempt. 0.8.1 puts the native options before `--` and checks terminal states and typed actions in its fresh binary trace. A short-lived command can finish without any action. With 0.5.0 there is no supported terminal target proof: exit 0 with output is `no_evidence`, and nonzero with output is a runtime fault, not a property violation. It is not a production-stability claim, autonomy claim, or replacement for deterministic CLI contract tests.

## Release verification note

If a local Bombadil source build fails because the environment lacks Zig, Nix shell support, or terminal/ghostty prerequisites, verify `test-capabilities` against the upstream Bombadil release binary through `TEST_CAPABILITIES_BOMBADIL_BIN`.
