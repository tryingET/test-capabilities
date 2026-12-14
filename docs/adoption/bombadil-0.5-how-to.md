---
summary: "Public adoption guide for using Bombadil 0.5 with test-capabilities browser and terminal-fuzzer slices."
read_when:
  - "When adopting Bombadil-backed browser testing through test-capabilities"
  - "When configuring the experimental terminal-fuzzer agent"
type: "how-to"
---

# Bombadil 0.5 adoption guide

Bombadil support in `test-capabilities` is intentionally fail-closed and bounded. This guide covers the legacy 0.5.0 trace format, not later dialects. You provide the binary; `test-capabilities` provides typed config, runtime execution, findings, and normalized `observation.v1` evidence.

## Install or point at Bombadil

Preferred for consumers:

```bash
export TEST_CAPABILITIES_BOMBADIL_BIN=/path/to/bombadil
bombadil --version
```

Packed npm installs do not include Bombadil binaries. If no binary is available, Bombadil-backed agents fail with a runtime finding instead of reporting success.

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
      output_path: .test-capabilities/bombadil-traces
      headers:
        X-Test-Capabilities: bombadil-0.5
      width: 1280
      height: 720
      instrument_javascript: [files]
      chrome_grant_permissions: [local-network-access]
```

Run:

```bash
npx test-capabilities test --config ./test-capabilities.yaml --json
```

The wrapper passes Bombadil 0.5 browser-test options through to the resolved binary. Disabled-control skipping, quiescence timers, and dialog auto-accept are Bombadil runtime behavior, not emulated behavior in this package.

## Reading the result

- **Receipt:** `applied` consumes one attempt. A banner on either stream or fresh trace bytes can suffice, even on a timeout or nonzero exit. With neither output nor a trace after launch, the outcome is `unknown` and the receipt blocks another attempt until resolved. A process that could not start settles `failed`.
- **Observation:** use a fresh `output_path` directory for each run. The writer appends to `trace.jsonl`. The reader checks the whole file (up to 8 MiB) for in-run timestamps, same-origin page records and resource counts showing a document and DOM nodes. Exit 0 with clean records supports a browser observation. Exit 2 with a final named `False` or `Always(False)` violation supports a property finding. Logs, arbitrary bytes, old rows and incomplete records do not. A timeout is indeterminate, even with output.
- **Coverage:** neither fuzzer counts the total edge cases. Read `coverage.unmeasuredDimensions` before interpreting numeric fields. A standalone clean observation still leaves the run `unverified`; a separate sensor can contribute measured coverage but cannot turn an empty observation into proof. Only a verified run exits 0; all other determinations exit 1.

## Trace reproduction

When Bombadil emits a trace, reproduce it by setting `reproduce_trace`:

```yaml
agents:
  browser-repro:
    type: bombadil
    enabled: true
    bombadil:
      reproduce_trace: .test-capabilities/bombadil-traces/trace.jsonl
```

The wrapper omits `--exit-on-violation` during reproduction so Bombadil controls replay behavior. The input trace is not fresh evidence and replay does not certify the target.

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

The `cli` runtime observation records the attempt. There is no supported terminal target proof here: exit 0 with output is `no_evidence`, and nonzero with output is a runtime fault, not a property violation. It is not a production-stability claim, autonomy claim, or replacement for deterministic CLI contract tests.

## Release verification note

If a local Bombadil source build fails because the environment lacks Zig, Nix shell support, or terminal/ghostty prerequisites, verify `test-capabilities` against the upstream Bombadil release binary through `TEST_CAPABILITIES_BOMBADIL_BIN`.
