---
summary: "Command reference for the TEST-CAPABILITIES CLI."
read_when:
  - "You need exact CLI commands, flags, or subcommand behavior"
  - "You are mapping a user request onto the CLI surface"
type: "reference"
---

# CLI Reference

> Checkout reference, not a claim about published npm 0.4.0. Use the same-revision [README](../../README.md) for private setup and packed CLI and web examples. Here `test-capabilities` denotes that trusted local binary.

The CLI is **fail-closed**:
- supported surfaces execute
- unsupported surfaces error clearly
- missing config or unsupported flags do not silently degrade into placeholder behavior

## Static discovery: `test-capabilities capabilities`

```bash
test-capabilities capabilities          # human guide with effects, limits and next checks
test-capabilities capabilities --json   # static catalog, not a run
test-capabilities test --help           # includes compatibility flags marked unsupported
test-capabilities surf --help           # labels each flag by action
```

The CLI and `discoverCapabilities()` return the same [v1 catalog](../../schemas/testcapabilities.capabilities.v1.schema.json).
`schemaVersion` is `testcapabilities.capabilities.v1`. The manifest supplies routes, the operation
registry supplies schemas and declared effects, and the capability matrix supplies agent and option
support. The [generated help](cli-help.generated.md) uses the same flag declarations as JSON.

- `routes` has a `kind` for each operation, static command, group or compatibility route. Only
  `operation` has an `operationId` for the typed **operation registry** (`CLI_OPERATION_REGISTRY`)
  and `executeCliOperation(...)`. `implementation` describes the runtime path, not its suitability.
- `globalFlags` covers help and version. Per-route `flags` include aliases in `syntax` and a
  `behavior`: `handled`, `refused` or `ignored`. Check the **action** for Surf: `--file` is handled
  by flow but refused by explore; explore ignores `--config`. Compatibility actions refuse as a
  whole. `handled` does not bypass input checks, receipt locks or authorization.
- `support` distinguishes supported, experimental (bounded `terminal-fuzzer`), parked (runnable
  `quantum` and the prediction library, no target proof) and unsupported (including `api-fuzzer`,
  CLI prediction and reserved flags). `sensors` lists prerequisites and both exact Bombadil dialects
  (0.5.0 and 0.8.1); `features` covers config switches and parked prediction.
- `effect` describes the declared effect, not permission. It is null on routes that declare no effect and
  `conditional` when inputs decide it. Read the reason and prerequisites for artifact writes and
  mutation boundaries. A fill can mutate even without submit.
- `assessment` applies to **all** entries. `configured`, `operational` and `proven` are always
  `not_checked`. No config reads, tool probes, targets or run context. `doctor` is a separate
  preflight that may probe tools. Neither preflight, process exit nor receipts prove a target.
  Stop on unknown outcomes, inspect receipts and post-state, and never retry automatically.

---

## Portable browser witness

`test-capabilities witness inspect FILE [--json]` checks one historical document offline.
`test-capabilities witness verify FILE --run-id UUID --sha256 HEX [--json]` also requires
both independent pins. Exit 0 means the read checks passed, **not** behavioral success.
Use the [producer and wire contract](witness.md) for scope, gaps, refusals and limits.
For two or more observations see [offline contrast](contrast.md) or [challenge assertions](challenge.md). Choose
`doctor --for contrast --before FILE --after FILE` or `plan --for contrast --before FILE --after FILE`
for the [same offline preflight](contrast.md#can-i-compare-these-records). Without
independent pins this is inspection only (blocked). Neither
mode probes tools, scans receipts or reads project configuration.

These commands do not execute targets, resolve references or use saved results.

## Capture and recovery

**Capture is execution.** Only for a test you are already authorized to run, request a
[saved envelope](../../schemas/testcapabilities.saved-result.v1.schema.json) instead of the
full result. Preserve any `--expect-plan` check. Use private destinations in trusted directories
and never overwrite an old result. For example, with a separate trusted record for stderr:

```bash
# One invocation only. Set pins to a fresh path in your independent record store.
(umask 077; set -C; test-capabilities test --config suite.yaml --capture --json >run.json 2>"${pins:?}")
```

A finalized run writes one compact UTF-8 document including a final LF to stdout and one
`{"runId":"…","sha256":"…"}` record to stderr. Keep those original identifiers with the
approved request, independently of the result. Do not mix streams, reformat the file, recover
pins from it, or use the most recent file. A digest binds the exact bytes to the separately
retained record. **It is not a signature**: trust the original capture and record keeper, not
an arbitrary pair supplied together. The projection omits configuration, paths, target names,
raw observations, free text and receipt contents. Plain `test --json` may contain sensitive
data and is **not** this format.

Exit 0 means the test determination was `verified`; 1 can also carry a complete `failed`,
`unverified` or `indeterminate` result. An `error` instead of a saved envelope is **not a run
verdict**. If the command or a write was interrupted, assume effects may already have occurred.
Do not try to finish a partial document or repeat the test. Without both original identifiers
and the complete file, stop. Preserve evidence and locks for the operator.

```bash
# Offline, after retrieving the two expected values from the original trusted record:
test-capabilities explain run.json --run-id "$run_id" --sha256 "$sha256" --json
```

`explain FILE` reads only the named local result (regular file, no final symlink, at most 256 KiB).
It checks the pins, format, schema, same producer version, timestamp and consistency with the
kernel determination rules. It does not discover a project, consult the receipt store, probe a
target, restore a job or authorize another attempt. Exit 0 means an
[explanation](../../schemas/testcapabilities.explain.v1.schema.json) was produced, **not** that
the test passed. Omit `--json` for text. On error (exit 1), no determination is supplied.

- Read `saved.runId`, `capturedAt`, declared `effect`, `observed.steps` (source, class, basis),
  coverage, blocking findings and `determination` (value, basis, candidates) together. The
  report is `historical_only`, even for a recent capture. `ageSeconds` describes age, not
  freshness. No expiry test can establish current state. Future captures are refused.
- `verified` covers only the recorded checks. A silent exit 0 without declared evidence is
  `unverified`; a settled receipt alone never proves behavior. For `failed`, inspect
  `observed.issues`: a `refusal` or `runtime_fault` does **not** establish `target_failure`.
  Issues may coexist. `inconclusive` identifies missing or contradictory evidence.
- `indeterminate` means a possible effect remains unresolved. A separate failure takes
  precedence, so **always** check `observed.effectUnresolved`, even on `failed`. It describes
  this run, not the absence of earlier outstanding attempts. Preserve any `attempting` or
  `unknown` lock. Only the operator can resolve uncertainty by independent inspection.
- Read `uncertainty` and follow `nextSteps[].actor`: agents can inspect existing evidence;
  operator steps require a person. None grants permission. Never retry or supersede automatically.

---

## Private project result

```bash
# Instead of --capture, only on an independently authorized test:
test-capabilities test --config suite.yaml --retain-last --json
# Later, offline, from the same project:
test-capabilities explain --last --json
```

- **Off by default.** Each opt-in replaces just one result. Same redacted stdout, independent
  stderr pins, exit semantics and [limits](#capture-and-recovery) as capture. Do not combine
  with `--capture` or supersession. No global setting, ancestor search, fallback or history list.
- Project means **physical working directory**, not a Git root, config name or target. Use a
  trusted, stable, owner-controlled Linux directory (not group/world writable), local filesystem
  with atomic rename and `/proc/self/fd`. The retained test's config must resolve directly here.
  Directory aliases converge. Keep `.test-capabilities-last/` private and out of Git and sync
  tools, separate from receipts. Only CLI `test` here participates; other directories, library
  calls and other commands are not tracked.
- **Workspace writes, separate from the suite's target effect.** Only opt-in creates the 0700
  directory. Once present, every CLI test here, including opt-out, reserves an exclusive 0600
  `pending` marker and invalidates `current` before agents start. A completed opt-out removes
  the marker without saving anything. Retention syncs a fixed identity header and the redacted
  bytes, then atomically renames `pending` to `current`. Concurrent writers can be refused.
  A rejected request before reservation is not a newer run. Authorize storage separately;
  planning and preflight neither inspect the slot nor grant that permission.
- `--last` requires `--json` and accepts neither file nor pins. It checks project and file
  identity, run ID and digest, not a signature. Compare `saved.runId` and `sha256` against the
  independent record. Do not trust a writable-by-others project or a compromised account.
  A report is historical only. At **24 hours** from `capturedAt`, lookup refuses; expiry does
  not erase bytes. Never infer freshness, absence of outstanding effects or permission.
- **Stop on pending, unsafe storage, mismatched pins or interruption.** No fallback to a prior
  success. Preserve artifacts and locks. The operator must independently inspect receipts and
  post-state, resolve any uncertainty and confirm no writer is active. Never repair, retry or
  supersede automatically. Only after that, for recovery or removal, the owner can move the
  entire private slot aside to secure storage, or remove a known disposable completed slot.
  Never remove the mutation ledger. See [errors](errors.md#saved-results).

---

## Static test planning

For `plan --for contrast`, see [offline preflight](contrast.md#can-i-compare-these-records) instead. It produces no test plan or execution candidate.

```bash
test-capabilities plan                  # inspect the current directory, no default config
test-capabilities plan packages/cli --json
test-capabilities plan --config suites/cli.yaml --json
```

Exit 0 means a [v1 plan](../../schemas/testcapabilities.plan.v1.schema.json) was produced, even
when `status` is `blocked` (known gap) or `unknown` (required check incomplete). Exit 1 for
invalid usage or refused inspection roots. `effect: read_only` describes **planning**. There is
no run ID, write, probe, install, target access or grant. Stop at `stopReasons`, including
`authorization_required` even when `ready`. `suggestions` are static help or discovery only.

- Without `--config`, the same Linux and scope limits as `inspect` apply. Resolve
  `project_ambiguous` with the owner. Even a single hint needs an explicit trusted file
  (`config_required`); a missing or invalid explicit file gives `config_invalid`, never fallback.
- With `--config` (`-c`), use a trusted installation, local file, environment and receipt store.
  This uses the test preflight rules with metadata instead of tool probes. Follow `checks` in
  order and inspect required `dependencies`. `agents` are enabled rows in config order, **not**
  serial steps. `testEffect` describes the proposed suite. Unprobed web targets, missing tools,
  unsupported agents, parked quantum, incomplete receipt scans and uncertain mutations prevent a
  candidate. Never retry an uncertain act; stop for operator inspection of receipts and post-state.
- Only a ready suite has a conditional `candidate`. Confirm every target, literal argument,
  effect and evidence disclosure against the file with the authorizing party. Even CLI `--help`
  runs code. Keep the report private (it includes the supplied file path and a fingerprint).
  Only after authorization, pass `argv` unchanged to the trusted CLI **as separate arguments**
  without a shell, from the same directory and environment. Never pick a subset or substitute a
  different suite. Check the actual run's identity, observations, findings and determination;
  neither this plan, a receipt nor process exit proves anything about the target.

`test --expect-plan` rechecks prerequisites and compares the SHA-256 fingerprint on a fresh
snapshot (working directory, config text, context configuration and executable metadata) before
running that same snapshot. Drift, a new lock, `--quick`, `--target` or receipt supersession
refuses with `plan_mismatch`. Stop and investigate. Do not remove the check to force a run.
This comparison is not authentication, executable content verification, a lock against concurrent
changes or permission. Keep inputs stable. Existing unguarded `test` is a separate invocation.

## Static project inspection: `test-capabilities inspect [directory] [--json]`


```bash
test-capabilities inspect . --json
test-capabilities inspect packages/cli   # narrower scope, human text
```

Use a trusted CLI and environment outside the project (not a project-local script or `npx`).
The default root is `.`. Linux with `/proc/self/fd` and a local filesystem is required. A relative
subdirectory may have an optional `./` prefix and up to eight components, each matching
`[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}`. Absolute paths, traversal, links, skipped names, device
changes and unreadable roots are refused (`inspect_root_invalid`, exit 1). Do not use this on
remote mounts. This is not a sandbox against a privileged process changing mounts or the runtime.

Exit 0 means the CLI produced a [v1 report](../../schemas/testcapabilities.inspect.v1.schema.json),
**not** that a target exists or works. `status` is `no_match`, `hints` or `ambiguous`. Inspect
`ambiguity` (multiple hints or mixed surfaces) and `gaps` even on success. A missing signal means
none was reported within scope, not project-wide absence. No target is selected. `nextActions`
references catalog commands for further consideration, never project-supplied instructions.
No code, scripts, config or tools are run, no URL is contacted and no run or receipt is written.
Unknown prior outcome? Stop and inspect receipts and post-state; never retry automatically.

- `projectMarkers`, `executableCandidates`, `webEntrypoints`, `testFrameworks` and `configs`
  give reasons and confidence **in each signal**: high for a package bin declaration or a
  `test-capabilities.yaml`/`.yml` filename, medium for a framework dependency or filename,
  low for an execute bit, conventional main source, web dependency or script key. A bin path
  is never followed; a `dev` script need not serve HTTP. Framework detection implies no adapter.
- `evidence` is a locator relative to the selected root, **not a command or literal path**.
  Only known names and selectors are printed. `./apps/@2/package.json#bin/@1` indicates the
  second name under `apps` (one-based, sorted by JS string order before exclusions), then the
  first bin entry in `Object.values` order. Script bodies, arbitrary names and values stay local.
- The walk considers at most 1,024 entries across 64 directories down to depth four. It drops
  an over-budget directory listing rather than returning an arbitrary sample. Hidden names,
  `node_modules`, `vendor`, `dist`, `build`, `target` and `coverage` are ignored. Unsafe names,
  links, special files and inaccessible entries are skipped. Only single-link regular
  `package.json` files are read (UTF-8, 32 KiB each, 256 KiB total). A malformed manifest
  does not prevent sibling hints. Read `counts`, `limits` and `gaps` for truncation and errors;
  at most 128 hints are returned. Narrow the root to investigate gaps.

---

## Operation kernel

Programmatic dispatch is available through the exported operation kernel:

```typescript
import { CLI_OPERATION_REGISTRY, executeCliOperation } from 'test-capabilities';

console.log(Object.keys(CLI_OPERATION_REGISTRY));

const result = await executeCliOperation(
  { command: 'test' },
  {
    config: './test-capabilities.yaml',
    target: 'node',
    quick: true,
  },
);
```

This registry currently owns the shipped verbs:
- `doctor`
- `init`
- `demo`
- `test`
- `surf explore`, `surf plan`, `surf apply`, `surf flow`
- `quantum` (parked)
- `heal`
- `replacement-validation`

---

## Implemented commands

### `test-capabilities doctor`

For `--for contrast` use the [offline preflight](contrast.md#can-i-compare-these-records) instead of the diagnostics below.

Run zero-external-dependency package and environment diagnostics. This is the public first-run happy path: it verifies required package/runtime basics and reports optional external surf CLI or Bombadil-compatible runtimes as warnings when absent. A found surf CLI is probed for its version and mechanisms and `surf doctor --browser <TEST_CAPABILITIES_SURF_BROWSER|chromium> --json` is summarized (socket path, manifest, failing checks) in the `external.surf` check; the check passes only when the readiness/extract mechanisms exist and `surf doctor` is OK.

```bash
test-capabilities doctor
test-capabilities doctor --json
test-capabilities doctor --config ./test-capabilities.yaml
test-capabilities doctor --target node
```

Required checks:
- Node.js 22+
- package metadata is present, versioned, and publishable
- `LICENSE` and `README.md` are present
- `dist/index.js`, `bin/test-capabilities`, and `test-capabilities.yaml` are present
- the packaged sample config parses as a valid `test-capabilities` config, or `--config <file>` parses if provided
- `--target <command-or-url>` resolves a CLI executable without running it, or validates an HTTP(S) URL target

Optional checks:
- surf CLI runtime via `TEST_CAPABILITIES_SURF_BIN`, `surf` on `PATH`, or `~/.local/bin/surf` (`external.surf`; the retired `surf-go` env vars are reported as a warning)
- Bombadil-compatible runtime via `TEST_CAPABILITIES_BOMBADIL_BIN`, `TEST_CAPABILITIES_BOMBADIL_REPO`, or `bombadil` on `PATH`
- `runtime.receipts`: the effective mutation receipt directory, how it was selected, whether
  it looks ephemeral, and any `attempting` or `unknown` receipts

Missing optional runtimes and receipt warnings do not fail `doctor`. **Check `runtime.receipts`
even on exit 0.** Use the same `--config`, working directory and environment as `test`. For
example, `doctor --config suites/web.yaml` with `receipts.dir: state` inspects `suites/state`
unless `TEST_CAPABILITIES_RECEIPTS_DIR` overrides it. Without `--config` the packaged sample
only checks shape; the store defaults to `.test-capabilities/receipts` under the working directory.

An invalid or unreadable explicit config fails `config.shape`; doctor does not inspect a fallback.
A missing store is empty. An incomplete scan warns and omits the total, not the locks it could
read. Check permissions, directory components and JSON before drawing conclusions. Doctor never
creates or supersedes receipts. A clean scan is neither target evidence nor permission to retry.
If the outcome is uncertain, stop and have the operator inspect the subject.

#### Test preflight

```bash
test-capabilities doctor --config ./suite.yaml --for test --json
test-capabilities doctor --config ./suite.yaml --for test --target node
```

Use the intended working directory, environment and override. Without `--for`, checking the
config shape does **not** check that its agents can run. With `--for test`, doctor requires an
explicit config, takes one snapshot and checks the effective request. It does not execute `test`.
It retains the required package checks, replaces the generic target and optional probes with
request-specific checks and adds `operation.preflight` to `checks`. Intents other than `test` and `contrast` return
`intent_unsupported` (`preflight.operation: null`). Missing or invalid input returns
`config_required` or `config_invalid` without probing tools for a fallback suite.

Read `preflight` in the doctor JSON even on exit 1. The published
[`testcapabilities.doctor-test.v1` schema](../../schemas/testcapabilities.doctor-test.v1.schema.json)
identifies this object by `schemaVersion` and enumerates its reason codes. Use `code`, not prose,
warning counts or list positions. For example, a missing implicit CLI yields this dependency:

```json
{"code":"cli_not_executable","required":true,"status":"blocked","detail":"Check the command path, PATH and execute permission."}
```

| `preflight.status` | Doctor status / exit | How to act |
| --- | --- | --- |
| `blocked` | `fail` / 1 | At least one required check failed. Resolve the specific refusal before proceeding. |
| `unknown` | `fail` / 1 | No required failure, but a required check is inconclusive. Stop and obtain the missing information. |
| `ready` | `pass` / 0 | All required local checks passed. Confirm the exact targets, effects and authorization separately. |

The decision covers suite `dependencies` **and** every enabled row in `agents`. Each row has
`name`, `type`, `target` (source field, not the value), `overridden`, `effect`, `dependencies`
and its own `status` using the same precedence. An optional dependency (`required: false`) does
not change the decision. A passing row cannot cancel a different agent's failure. `nextActions`
provides `code`, optional `agent`, `instruction` and `requiresAuthorization`. These are suggestions,
not commands to run. A false authorization flag on a diagnostic step never authorizes `test`.

- **Selection:** a parsed config is not implementation support. For example, `api-fuzzer` gives
  `agent_unsupported`. Check `suite_unsupported` for missing targets or unsupported settings.
  `target_unused` refuses an override with no matching consumer.
- **CLI:** `cli-tester` checks the executable from the parsed command, not the behavior of
  `--help`. `terminal-fuzzer` uses literal `terminal.command` before `targets.cli`. Neither is
  launched. Use trusted tools distinct from targets; `tool_is_target` refuses a detected alias.
- **Web:** `web_syntax_only` means HTTP(S) syntax, never reachability. A reserved `.invalid`
  hostname yields `web_reserved` (`unknown`), not a claim about DNS. No target, DNS or CDP
  request is made. Surf checks help mechanisms and the selected browser via local `surf doctor`,
  not a tab or page. A required accessibility snapshot with an invalid endpoint blocks; a valid
  loopback endpoint remains `a11y_unchecked` (`unknown`). Optional snapshots do not block.
- **Mutation:** Bombadil agents need an executable. An unprobed fallback is `bombadil_unchecked`
  (`unknown`); only a trusted explicitly selected binary or built checkout gets `--version`.
  `bombadil_supported` names its `dialect`, not browser availability or fuzzing success. Web
  mutation also requires a listed origin. A store scan is required for mutation: unaccepted
  ephemeral storage or any known in-doubt receipt blocks, even on a partial scan. Otherwise an
  incomplete scan is `unknown`. A clear scan cannot establish writability or future state.
  On doubt, stop for operator inspection; **never retry or supersede an uncertain act**.

The outer `effect` describes read-only doctor. `preflight.effect` describes the intended test's
worst declared effect, not an action taken; unavailable declarations are `null`. Consult
`limitations`: `authorization` is always `not_granted` and `targetEvidence` is always `not_checked`.
A later `test` reads a fresh request and checks its own policies. Neither a receipt nor process
success proves a target property, and a fuzzer alone cannot verify the run.

### `test-capabilities init`

Generate a minimal valid `test-capabilities.yaml` for the zero-external-dependency `cli-tester` path.

```bash
test-capabilities init
test-capabilities init --output ./test-capabilities.local.yaml --target node
test-capabilities init --print
test-capabilities init --force
```

Supported options:

| Option | Description | Default |
|--------|-------------|---------|
| `--output <file>` | Config file to write | `test-capabilities.yaml` |
| `--target <command>` | CLI command/path for `targets.cli` | `node` |
| `--force` | Overwrite an existing output file | `false` |
| `--print` | Print the generated YAML instead of writing a file | `false` |
| `--json` | Print the full machine-readable init envelope | `false` |

The generated config enables only `cli-tester`, disables unsupported intelligence/autonomy flags, and validates against the same config schema used by `test`. It refuses to overwrite an existing file unless `--force` is present.

### `test-capabilities demo`

Run the built-in zero-external-dependency demo fixture. This is the first functional proof path after `doctor`: it executes a shipped demo CLI through the same `cli-tester` orchestrator path that user targets use.

```bash
test-capabilities demo
test-capabilities demo --json
```

The demo uses `examples/demo/cli-demo.mjs` and an equivalent checked-in config at `examples/demo/test-capabilities.yaml`. It requires only Node.js and the installed package files; surf CLI and Bombadil-compatible runtimes remain optional. The text and JSON output both identify the polished core use case as `cli-smoke-observation`: CLI smoke plus `observation.v1` diagnostics, with target-override syntax examples, not safe defaults. Generate a CLI-only config instead: an override leaves other agents enabled.

### `test-capabilities test`

Run the capability-backed orchestrator path.

Each `test` invocation reads its config once. After `--target` and `--quick`, the same snapshot determines which agents run, their targets, the worst declared effect, origin policy and receipt store. Edits take effect on the **next** invocation. `doctor` checks and effect queries do not grant permission: `test` checks runtime prerequisites and mutation restrictions for itself. An unknown mutation still blocks replay in its store.

```bash
test-capabilities test [options]
test-capabilities test --config examples/demo/test-capabilities.yaml --json
```

Supported options:

| Option | Description | Default |
|--------|-------------|---------|
| `--config <file>` | Path to `test-capabilities.yaml` | `test-capabilities.yaml` |
| `--target <url-or-path>` | Override one target. Non-URLs map to `targets.cli`. URLs map to `targets.web` and are only accepted for an enabled `bombadil` or `surf` agent or for simulation (`quantum.enabled: true`, no target contact). | none |
| `--expect-plan <sha256>` | Require a fresh match for the [conditional plan](#static-test-planning); never authorizes | unset |
| `--quick` | Disable quantum and prediction overlays; enabled sensors still run | `false` |
| `--supersede-receipt <receipt_id>` | Explicit operator decision only after inspection, never an automatic retry | unset |
| `--json` | Print the full machine-readable operation envelope for agents/CI instead of the banner and human summary | `false` |
| `--capture` | With `--json`, replace that full output with a [redacted saved result](#capture-and-recovery). Cannot supersede receipts. | `false` |
| `--retain-last` | With `--json`, emit and store one [private project result](#private-project-result). No `--capture` or supersession. | `false` |

Important:
- `--json` without `--capture` or `--retain-last` emits the same `TestOperationResultEnvelope` returned by `executeCliOperation({ command: 'test' }, input)`, including `operationId`, normalized `input`, `effectiveConfig`, `summary`, and the full orchestrator `result`
- the supported orchestrator agents are `bombadil`, `surf`, and `cli-tester`; `terminal-fuzzer` is experimental and `api-fuzzer` unsupported
- a URL `--target` does **not** replace `targets.cli` when `cli-tester` is still enabled for the run
- `test --quick --target https://...` still works when an enabled `bombadil` or `surf` agent is the active web consumer
- Bombadil resolution order is `TEST_CAPABILITIES_BOMBADIL_BIN`, then a built source checkout referenced by `TEST_CAPABILITIES_BOMBADIL_REPO`, then repo-local `external/bombadil`, then `bombadil` on `PATH`
- an unbuilt source checkout does not override the fallback chain; the runtime reports that you still need a built `target/release|debug/bombadil` plus source-project prerequisites such as `trunk` or a Nix shell

- No CLI is needed for a web-only suite. Doctor has no `--quick`; diagnose the intended settings in a config.
- External Bombadil: exact 0.5.0 `bombadil test` (legacy JSONL) vs 0.8.1 `bombadil browser test` (binary, decoded with `trace --json`); both also have `test-external` in their respective command group. No trial fallback.
- Experimental `bombadil terminal test … -- COMMAND ARGS…` uses literal `terminal.command` before `targets.cli`; separate `terminal.args`. Legacy is attempt only. Modern needs matching decoded terminal evidence; short processes can see no action. Both fuzzers mutate: isolate, authorize, keep durable receipts and allowlist web origins. Neither verifies a suite alone. See [config](config.md).

Accepted but currently unsupported options:

| Option | Current behavior |
|--------|------------------|
| `--autonomous` | Fails with an unsupported-option error |
| `--self-heal` | Fails with an unsupported-option error |
| `--predict` | Fails with an unsupported-option error |
| `--fail-threshold <level>` | Fails with an unsupported-option error |
| `--upload-artifacts` | Fails with an unsupported-option error |
| `--report <dir>` | Fails with an unsupported-option error |

---

### `test-capabilities surf explore`

Run the resolved surf CLI (nicobailon/surf-cli, resolution `TEST_CAPABILITIES_SURF_BIN` → `surf` on `PATH` → `~/.local/bin/surf`) through the supported `explore` action. `test-capabilities surf explore --url <url>` first probes the build (`surf --help-full`, then `surf --version` only if the header lacks a version) and refuses a build without `wait.ready` and `extract`; it then opens an owned tab (`surf tab.new <url>`), gates it with `surf wait.ready --tab-id <id> --json` (states `login`, `challenge`, `not-found`, `error`, or a timeout refuse the page with the surf code such as `[page_login]` and the evidence lines), runs explicit browser-state and DOM probes through `surf js --tab-id <id> --json`, extracts same-origin links through `surf extract --tab-id <id> --allow-empty --json` when `--depth` asks for more pages, closes the tab, and verifies that observed page state matches the target (or landed) URL before reporting coverage. Commands never act on the browser's active tab.
An explicit `--url` is required; the kernel no longer defaults to `about:blank` because that created success-shaped no-op runs. Non-empty stdout is not evidence by itself: help text, warnings, and target URLs without a matching browser-state probe fail closed as unverified coverage. `--depth 2` or `--depth 3` adds bounded same-origin link discovery and turns user-flow coverage into a graded verified-probe score instead of a binary process-success signal.

```bash
# Syntax fixtures only. Use the authorized loopback recipe in the README, not a public site.
test-capabilities surf explore --url https://example.com
# bounded same-origin exploration with graded coverage
test-capabilities surf explore --url https://example.com --depth 2
# wait for an element, and diagnose the page's frames when it cannot be reached
test-capabilities surf explore --url https://example.com --ready-selector '#results' --json
# assert which frame the target lives in; alternatively use --frame-probe without a hint
test-capabilities surf explore --url https://example.com --ready-selector '#play' \
  --frame-hint 'urlPrefix=https://www.youtube.com/embed/' --json
# attach the read-only accessibility observation channel to the tab the run already owns
test-capabilities surf explore --url https://example.com --a11y-snapshot=required --json
```

Options:

| Option | Description |
|--------|-------------|
| `--url <url>` | Required target URL |
| `--depth <n>` | Optional bounded same-origin exploration depth, integer `1`-`3`; deeper pages contribute graded coverage only when their probes verify |
| `--ready-selector <css>` | A visible CSS selector the readiness gate waits for (`surf wait.ready --selector`). A selector the gate cannot reach refuses with `[element_unreachable]` and carries a frame diagnosis taken in the same tab |
| `--frame-probe` | With `--ready-selector` and no `--frame-hint`: for each top-level candidate frame, `frame.switch --index <domIndex>`, one `wait.element` for the selector, `frame.main`. A hit in exactly one candidate, with every candidate probed and answering, confirms the frame; hits in several are `undetermined`; anything else stays `suspected` - absence never excludes. Nested frames and frames without an answering content script count as unprobed and block a confirmation. A `frame.main` that fails closes the tab (`frame_context_unrestored`). Off by default |
| `--frame-hint <kind=value>` | `urlPrefix=<prefix>` or `selector=<css>`, asserting which frame the `--ready-selector` target lives in. Only valid with `--ready-selector`; a shape the framework cannot read, or a hint that resolves to zero, several or an unreachable frame, refuses rather than weakening the determination |
| `--a11y-snapshot[=mode]` | Attach the a11y observation channel (Chromium's accessibility tree of the owned tab over the loopback CDP endpoint). `optional` (the bare flag) records an `unavailable` observation and continues; `required` fails the page with `[a11y_channel_unavailable]`. Default `off`, so an envelope without the flag is unchanged |
| `--json` | Print the full machine-readable operation envelope; a failure prints `{"error": {code, message, details}}` and exits 1 |
| `--record` | Fails with an unsupported-option error until wired to a real runtime path |
| `--validate` | Fails with an unsupported-option error until wired to a real runtime path |
| `--baseline <dir>` | Fails with an unsupported-option error until wired to a real runtime path |
| `--ai-diff` | Fails with an unsupported-option error until wired to a real runtime path |
| `--file <path>` | Refused by explore; required for `surf flow`. Explore ignores `--config`. |

#### Frame root cause

A `--ready-selector` the gate cannot reach is not reported as selector drift. Explore runs one
read-only `surf frame.diagnose` in the tab it already owns, classifies the inventory, and
answers in the kernel determination shape:

| `determination` | what it means | what a consumer may do |
|---|---|---|
| `excluded` | the page carries no frame a main-document selector could be missing into | the failure is filed by the existing rules (`selector_or_dom_drift`); the healer proposes as before |
| `confirmed` | a unique reachable hint or one `--frame-probe` hit with all candidates answering | the root cause is `frame_boundary`; the healer refuses a rewrite and records a `frame.switch` suggestion |
| `suspected` | frames exist and nothing links the failing selector to any of them | `browser_coverage_gap`; the healer may still propose, with `requiresReview: true` and a typed caveat that heal refuses in apply mode |
| `undetermined` | the inventory disagrees with itself, the page moved, or the hint does not resolve to one reachable frame | `browser_coverage_gap`; the healer refuses |
| `unavailable` | `frame.diagnose` failed or is not in this surf build | `browser_coverage_gap`; the healer refuses |

The diagnosis is read once per page visit and the raw inventory is written to
`<receipts.dir>/<runId>/frame-diagnosis-*.json` at mode 0600; `probes[].frameRootCause` in the
envelope carries the capped evidence (at most ten candidates, `src` abbreviated to 160
characters, surf's warnings verbatim). The framework never infers which frame a selector meant:
without `--frame-hint` or `--frame-probe`, candidates alone give at most `suspected`.

#### A11y snapshot observation channel

An optional, read-only *second* observation channel. surf keeps the tab and every action, and the
channel reads **Chromium's own accessibility tree** of that tab over the loopback DevTools endpoint
(`Accessibility.getFullAXTree`). It attaches to the existing page target and to each
out-of-process frame below it through its own session, then detaches. It creates no target and no
tab. It is off by default. An endpoint that is not loopback, not listening or not Chromium, a tab
that is not exactly one target, or an empty tree is a typed refusal, never a launched browser.
The producer was chosen by measurement: `docs/project/2026-09-26-a11y-producer-switch.md`.

The artifact (`a11y-snapshot.v1`, channel `chromium-ax-cdp`, kind
`test-capabilities.a11y.snapshot`) is written to `<receipts.dir>/<runId>/a11y-snapshot-*.json` at
mode 0600 and holds the tree's text, its refs map, the role counts and `semanticCoverage`.
`pages[].observations[]` carries the digest, the refs map, the counts and the file's path - never
the tree text.

| field | what it is |
|---|---|
| `digest` | `sha256:<hex>` of the rendered tree: controls, headings and landmarks (named `form`/`region` only) and named images, with wrapper and text roles collapsed, and out-of-process frames under a `frame "<url>"` line. A ref is valid **iff** a fresh snapshot's digest equals the digest that minted it |
| `refs` | `{ "e28": { role, name } }` with Chromium's computed role and accessible name. `eN` numbers the kept nodes in document order, so an unchanged reload keeps the text identical; what crosses runs is `{role, name}` |
| `roleCounts` | how many nodes of each role the tree named |
| `semanticCoverage` | the `dom` probe's `anchors`/`buttons`/`inputs` counts against the tree's. Absent with `coverageReason: "dom_probe_missing"` when the `dom` probe did not verify - never zeros |
| `frames` | out-of-process frames read through their own sessions (`unreadableFrames` on the artifact names any that attached but could not be read) |
| `tool` / `tab` | `CDP Accessibility.getFullAXTree` with the browser version; surf's tab id, the CDP target id, the URL and the title |

Environment: `TEST_CAPABILITIES_CDP_ENDPOINT` (default `http://127.0.0.1:9222`, loopback `http`
only). `doctor` reports it as `external.a11y_channel`. The library's `openA11yLiveView(href)`
returns a fresh view and a reader, so `evaluateA11yAssertion` can check `visible`, `text` and
`attr` on the element a ref names, inside out-of-process frames too.

Unsupported surf actions:
- `assert`
- `compare`
- `replay`

These actions fail clearly instead of emitting placeholder output.

---

### `test-capabilities surf plan`

Form and flow examples below assume separate approved fixtures, not the README's static page.

Read a form in an owned tab and write the artifact an operator reviews before anything is filled or submitted. `surf plan` is read-only: it opens a tab, gates it with `wait.ready`, runs one page-side expression that reads the form, closes the tab, and writes `test-capabilities.surf.plan` v1 with mode 0600 (it carries the values the run intends to type).

```bash
test-capabilities surf plan \
  --url http://127.0.0.1:4173/search \
  --field 'label:Search packages=surf-cli' \
  --submit-text 'Search' \
  --out plan.json \
  --config test-capabilities.yaml
```

In text mode the approval token is the only line on stdout, so it can be copied into `surf apply --confirm-plan`; the one-line summary goes to stderr.

| Option | Description |
|--------|-------------|
| `--url <url>` | Required page to read |
| `--field <locator>=<value>` | Required, repeatable. `<locator>` is `label:<text>`, `selector:<css>` or `name:<input name>`; the split is at the first `=` outside brackets, so `selector:input[name=q]=surf-cli` works |
| `--submit-text <text>` | Narrow the submit candidates by the control's normalised visible text |
| `--submit-selector <css>` | Narrow them by CSS; the only way to identify a submit on a page with no owning form |
| `--frame <url>` | Address exactly one child frame by HTTP(S) origin + exact path, ignoring query and fragment (session tokens may change between runs). Multiple matches refuse `action_frame_ambiguous`; this is not a prefix match. The probe and apply read and act there over DevTools; surf still opens and gates the page |
| `--out <file>` | Required path for the plan artifact (0600) |
| `--config <file>` | Config holding `mutation.allowOrigins`, `receipts.dir` and `surf.submit.*`; default `test-capabilities.yaml` if that file exists, otherwise the built-in defaults (no allowed origin). A named file that is missing or not YAML is refused |
| `--json` | Print the operation envelope; the envelope names the plan's path, id and token and never carries the intended values |

The plan records every field with its resolved selector and `set_via: field_input`; the one control that may be clicked, or an explicit `ambiguous`/`none` with the candidate list; the form-level buttons that may never be clicked (`forbidden_controls`); a page fingerprint; and `approval_token`, a sha256 over the RFC 8785 canonical form of the origin, the fields' selectors and intended values, and the submit selector. A `--frame` plan records `target.frame` (`match: "origin_path"`, canonical query-free `url`, `origin`, and exact `landed_href`). Its fingerprint is taken over the frame; its token binds the matching mode, origin and path too. Legacy artifacts without `match` keep exact-URL lookup and their original token content.

Refused before any artifact exists: `plan_field_not_found` (in a `--frame` plan, a field the named frame does not have; no frame diagnosis runs, because the frame is already named), `plan_field_ambiguous`, `plan_field_unreachable` (a locator that matched nothing runs the same `frame.diagnose` observation explore does: `excluded` means the field is simply absent, anything else means a frame could hold it and the refusal carries `details.determination`), and `value_via_button_refused` when a field locator resolves to a button, a link or a submit input — a value is set only through the field's own input. An ambiguous or missing submit does not refuse the plan; it is recorded, so a fill-only dry run stays possible.

The probe reads a top-document form over the DevTools endpoint (`TEST_CAPABILITIES_CDP_ENDPOINT`) whenever it binds the owned tab (the same time-origin proof apply uses), in an isolated world of the page's own frame, and on surf when it does not; `result.channel` says which (`cdp` or `surf`), and a note gives the reason for surf. A `--frame` plan is always read over the endpoint. The plan artifact, its fingerprint and its token do not record or depend on the channel: apply chooses its own. A probe that fails on the bound connection is that plan's failure; it is not read again on surf.

---

### `test-capabilities surf apply`

Separately authorized alternatives on an isolated fixture, not a sequence. Default fill mutates.

```bash
# fill only: mutates the allowlisted page, reads values back, clicks nothing
test-capabilities surf apply --plan plan.json --config test-capabilities.yaml

# submit: the origin must be allowlisted and the token must match the plan's content
test-capabilities surf apply --plan plan.json --submit \
  --confirm-plan sha256:… --until-url-prefix http://127.0.0.1:4173/done \
  --config test-capabilities.yaml
```

| Option | Description |
|--------|-------------|
| `--plan <file>` | Required plan artifact; the target, the fields and the control all come from it |
| `--submit` | Open the submit gate; needs `--confirm-plan` and an allowlisted origin |
| `--confirm-plan <token>` | The approval token `surf plan` printed, recomputed from the plan's content |
| `--until-url-prefix <p>` / `--until-text <t>` | The post-condition to observe after the click; the default is "the URL leaves the plan's page" |
| `--receipt-out <file>` | Export this run's mutation receipts as one JSON artifact (the per-receipt files under `receipts.dir` are written either way) |
| `--config <file>` | Config holding `mutation.allowOrigins`, `receipts.dir` and `surf.submit.*` |
| `--json` | Print the operation envelope |

In submit mode the refusals are ordered, and all of them happen before a tab is opened: the world (`submit_origin_not_allowed`), the intent (`submit_gate_closed`, `submit_plan_mismatch`), at-most-once (`submit_already_attempted`, keyed on submit-mode receipts only, so a fill-only run never blocks the submit of its own plan) and identification (`plan_submit_ambiguous`, `plan_submit_missing`). After that the page must still match the plan's fingerprint (`plan_stale`), every value must read back (`field_readback_mismatch`), the page must not move on its own (`fill_side_effect_observed`), and the control must be enabled, unique and still in the fields' form (`submit_control_disabled`, `submit_control_changed`).

A fill needs the origin declared too: a fill is a bounded mutation, not a safe one, and the kernel ledger gates every mutating step whose subject is a web origin (`mutation_origin_not_allowed`). Every origin the plan acts on has to be named: the page's, the origin the page landed on (a redirect to another origin, such as http to https, is another world), and for a form in a frame, the frame's and the origin the frame landed on. The refusal says which one is missing. A landing is the plan's fingerprint URL, which apply checks against the live page, and the plan schema refuses a landing that differs from it, or a frame origin that is not its URL's.

Whenever the DevTools endpoint (`TEST_CAPABILITIES_CDP_ENDPOINT`) binds the owned tab, a top-document plan runs the same way in the page itself, and it runs on surf only when it does not; `result.channel` says which (`cdp` or `surf`), and a note gives the reason for surf. A frame plan runs every step in the frame over the DevTools endpoint: the fingerprint, each value (typed with trusted input, selected, or a checkbox clicked), each read-back, the observation and the one click. The frame is found by its declared address once and then pinned to its CDP frame id for the rest of the run, so a submit that navigates the frame is still observed there. New origin+path plans compare the fresh structural fingerprint, then freeze that run's full frame URL, query and fragment included. A token may change between plan and apply, but any URL change after this binding is refused before the next input. Read-back checks the URL in that same response; the fill observation, pre-submit observation, and default post-condition also use this run's URL, not the plan-time token. The default post-condition, "the URL leaves the plan's page", is judged by the frame's URL, never by the page's. Every fill and the click also name the documents the frame may hold. The element's own document is read immediately before any input, and a frame that swapped its document (it keeps its selectors) is refused with `action_document_changed`, with nothing sent. Before the click, the page, or the frame, must still be where the plan read it, or the run stops with `submit_control_changed`.

The click is preceded by a receipt on disk and followed by the post-condition, which is that receipt's verification. A post-condition that never arrives leaves `submitted: "unknown"`, the receipt `unknown` and exit 1; it is never retried, and the plan can never be submitted again.

---

### `test-capabilities surf flow`

Run a flow file's steps in a tab this run owns, on one DevTools connection held for the whole run
(bound loopback CDP). Surf opens, checks and closes the tab. **Not a dry run:** review the file and authorize every act first. Earlier steps can already mutate before a submit stop. A new execution starts from the beginning. Never retry an uncertain act.

```bash
test-capabilities surf flow --file checkout.flow.yaml --config test-capabilities.yaml
# Alternative only with separate authorization including preceding acts and matching content token:
test-capabilities surf flow --file checkout.flow.yaml --config test-capabilities.yaml \
  --submit --confirm-flow sha256:...
```

```yaml
schema_version: 1
url: http://127.0.0.1:4173/checkout
steps:
  - { id: card, action: fill, target: "#card", value: "4242" }
  - { action: fill, target: { role: textbox, name: Name }, value: Alice }
  - { action: select, target: "#country", value: fr }
  - { action: check, target: "#terms" }
  - { action: wait, for: { selector: "#summary" }, timeout_ms: 5000 }
  - { action: assert, that: { field: { target: "#card", equals: "4242" } } }
  - { action: click, target: "#pay", submit: true, expect: { url_prefix: "http://127.0.0.1:4173/done" } }
```

| Option | Description |
|--------|-------------|
| `--file <file>` | Required flow file, JSON (by extension) or YAML, at most 1 MiB, a regular file |
| `--submit` | Run the flow's declared submit steps; needs `--confirm-flow` |
| `--confirm-flow <token>` | The approval token a flow run prints (stdout); only with `--submit` |
| `--receipt-out <file>` | Export this run's mutation receipts as one JSON artifact |
| `--config <file>` | Config holding `mutation.allowOrigins`, `receipts.dir` and `surf.submit.*` |
| `--json` | Print the operation envelope |

The file is validated closed: `wait` (`for`: `selector` visible, `text`, `url_prefix`), `assert` (`that`: those, or `field: { target, equals }`), `fill`, `select`, `check`, `uncheck`, `click` and `press` (`key` and a required `target`); a `target` is a CSS selector, a shadow path (`host >>> field`), or `{ role, name }`; `frame` names a frame by URL (origin+path); `timeout_ms` is at most 30000. Anything else is `config_invalid`, before a tab exists. A step's class comes from its action: `wait` and `assert` read in an isolated world and write no receipt; every act is `mutating`/`target`, receipted and attempted once, with an idempotency key from the flow's content and the step's id, so a rerun meets the in-doubt interlock (`mutation_replay_refused`).

A flow that acts needs its start URL's origin in `mutation.allowOrigins` before a tab is opened, and each act checks the document of the element it acts on just before input: an origin the list does not name is `mutation_origin_not_allowed`, with nothing sent. An act on a form-level control (a form's button, a label for one, `Enter` in a form's field) is `flow_submit_undeclared` unless the step is a declared submit (`submit: true`). Without `--submit`, a flow stops before its first submit step: `result.status` is `stopped_at_submit_gate` and `result.stoppedAt` names the step. `--confirm-flow` without `--submit` is `submit_gate_closed`.

With `--submit`, before a tab exists: the flow must declare a submit step (else `config_invalid`), `--confirm-flow` must be given (`submit_gate_closed`) and equal the token of the file's content (`flow_approval_mismatch`), and no submit receipt, nor a claim, may exist for the flow (`submit_already_attempted`, whatever its outcome): a flow is submitted at most once. Just before its first submit acts, a run claims the flow's submit in `receipts.dir/reservations/`, atomically; a run that raced past the first check finds the claim taken and is refused there, before input. Authorization covers the declared submit steps only; any other act on a form-level control is still `flow_submit_undeclared`. A submit step's act settles `unknown`; its `expect` (`url_prefix`, `text`, or `left_url: true`, the default: the page leaves the document the act started in) is polled within `surf.submit.postconditionTimeoutMs`, and only an expect observed within that deadline promotes the receipt to `applied` (`verified_by: post_read`). Unobserved, the receipt stays `unknown`, the flow stops with `submit_postcondition_unmet`, and later steps never run. A dialog during a submit, or while its expect is looked for, is `action_dialog_opened` and is never promoted. The receipt's evidence names the expect, never the address or text the page showed. `result.submitted` is `true` once a submit step was verified. If the DevTools endpoint does not bind the owned tab, the flow refuses before its first step. `result.steps` reports each step's id, action, target, effect, outcome and time, never a value.

---

### `test-capabilities replacement-validation plan`

Plan dependency replacement validation from an explicit `testcapabilities.replacement-validation-request.v1` JSON file, usually emitted by `dep-surgeon` from a replacement plan.

```bash
test-capabilities replacement-validation plan \
  --request out/dep-surgeon/testcap-validation-request.json \
  --out out/test-capabilities/replacement-validation-result.json \
  --json
```

Options:

| Option | Description | Default |
|--------|-------------|---------|
| `--request <file>` | Required `testcapabilities.replacement-validation-request.v1` input | none |
| `--out <file>` | Optional result artifact path for `testcapabilities.replacement-validation-result.v1` | none |
| `--json` | Print the machine-readable operation envelope | `false` |

This command is a validation membrane. It selects explicit target-owned validation commands from the request but does not execute them. A planned result does not authorize dependency mutation, replacement, merge, release, or trust certification.

The result lists every request proof code in `proofRequirements` with status `not_run`, in request order, and its `diagnostics` carry the warning `replacementValidation.proofCodesAbsent` when a dep-surgeon request names no codes. The plain-text output prints the status, the selected commands and then one line per diagnostic as `<level> <code>: <message>` (`error`, `warning` or `info`), so the reasons for an `unsupported` result and every warning are visible without `--json`. Control characters in request-derived text (a command, an unrecognised key) are printed escaped as `\\uXXXX`, so a request cannot forge an output line; the JSON result (`--json` or `--out`) carries the same diagnostics unchanged. See the [proof-requirement ledger](../project/dependency-replacement-validation-membrane.md#proof-requirement-ledger).

---

### `test-capabilities quantum`

Run the shared quantum simulator. **Parked** (D1): the route stays registered, contacts no target and produces no target evidence; its output is never a `Finding`, an `Observation` or a test verdict.

```bash
test-capabilities quantum --target https://example.com --branches 100 --collapse
```

| Option | Description | Default |
|--------|-------------|---------|
| `--target <url>` | Required target URL for the simulator | none |
| `--branches <n>` | Positive integer branch count | `100` |
| `--collapse` | Use `significance` collapse instead of `coverage` | `false` |

An explicit `--target` is required so the command cannot silently simulate a placeholder site.
Invalid branch counts such as `0`, negative values, or non-numeric strings fail closed.
Non-URL targets also fail closed instead of being simulated as if they were valid browser URLs.

---

### `test-capabilities heal`

Choose one authorized dry run below, using fresh private artifact paths. Omitting `--dry-run` selects apply. No confidence score authorizes writes.

```bash
test-capabilities heal --dir ./tests --dry-run
test-capabilities heal --dir ./tests --dry-run \
  --proposal-output artifacts/heal-proposals.json \
  --verification-output artifacts/heal-verification.json

test-capabilities heal --dir ./tests --dry-run \
  --findings-input artifacts/orchestrator-findings.json \
  --proposal-output artifacts/heal-proposals.json

# Separate authorized write only: reviewed proposal set, same root, external checkpoint, durable receipts.

test-capabilities heal --dir ./tests \
  --proposal-input artifacts/heal-proposals.json \
  --checkpoint-ref checkpoint/test-capabilities/heal-001
```

| Option | Description | Default |
|--------|-------------|---------|
| `--dir <path>` | Directory to scan for test files (must exist) | `./tests` |
| `--dry-run` | Show proposals without applying them | `false` |
| `--proposal-output <file>` | Write a dry-run proposal artifact as JSON for review or replay-ledger follow-through | unset |
| `--verification-output <file>` | Write a dry-run verification artifact after checking proposals in memory | unset |
| `--proposal-input <file>` | Apply proposals from a previously emitted proposal artifact; requires `--checkpoint-ref` and target files must stay inside `--dir` | unset |
| `--findings-input <file>` | Read diagnostic findings JSON and cite matching evidence as `triggeringFindingId` on proposals | unset |
| `--checkpoint-ref <ref>` | External checkpoint identity required before applying healing proposals | unset |
| `--receipt-output <file>` | Apply mode only: export this run's mutation receipts as one JSON artifact | unset |
| `--supersede-receipt <receipt_id>` | Apply mode only, separate operator decision; preserve locks and stop on uncertainty | unset |

Missing or non-directory `--dir` values fail closed instead of reporting an empty success.
The healing scan skips common generated/dependency directories such as `node_modules`, `dist`, `coverage`, and `.git`.
Proposal and verification artifacts are dry-run only: requesting `--proposal-output` or `--verification-output` without `--dry-run` fails closed instead of writing misleading mutation artifacts.
Redacted captures are not findings packets. `--proposal-input` excludes dry run and findings input. See [healing safeguards](api-healing.md).
`--findings-input` is caller-supplied diagnostic evidence, not causal authority: it must be exactly one of a bounded JSON array of finding objects, an object with `findings`, or a `test --json` envelope with `result.findings`; each finding needs string `id`, `component`, `description`, and `evidence` fields, and malformed or ambiguous input fails closed before scanning or writing artifacts.
When findings are provided, healing only proposes selector repairs for selectors cited by finding evidence and adds `triggeringFindingId`; equivalent selector spellings such as `getByTestId('old-login')` and `[data-testid="old-login"]` are normalized for matching without turning evidence into causal proof. Without findings, healing uses the heuristic file scan without provenance claims.
When applying fixes, the kernel requires `--checkpoint-ref` if proposals would mutate files, then validates the full per-file proposal set before writing so same-line rewrites do not leave partial mutations behind. `--proposal-input` applies proposals from a prior proposal artifact instead of recomputing them; proposal target paths must be absolute, regular files inside `--dir`, and non-symlinked.
The checkpoint ref must come from an external checkpoint/restore authority; this command records the identity but does not create checkpoints or perform rollback.
Every applied file is a conditional write behind a mutation receipt: the receipt reaches `receipts.dir` before the write, the content hash the proposal was planned against is re-read immediately before the rename (`precondition_failed` on drift, nothing written), and a receipt left `attempting` or `unknown` refuses the next run for that file until `--supersede-receipt <receipt_id>` records an operator's decision to proceed. `--receipt-output` is the aggregate export; the per-receipt files exist either way. `doctor` reports the store, whether it survives the run, and how many receipts are in doubt.

---

## Registered but unsupported commands

These commands are present so the CLI can fail clearly and consistently:

- `test-capabilities predict`
- `test-capabilities visualize`
- `test-capabilities report`

Current behavior:
- exit non-zero
- print an explicit unsupported-command error

---

## Exit behavior

| Exit code | Meaning |
|-----------|---------|
| `0` | `test` verified, or command completed (even a blocked plan or historical failure report) |
| `1` | `test` failed, unverified or indeterminate; non-ready test preflight, refusal or error. Read the result before classifying. |

---

## Runtime capability summary
These are manifest implementation statuses. The `surf` group is not an operation. `quantum` is implemented but parked and `capabilities`, `plan`, `inspect`, `challenge`, `contrast`, `witness` and `explain` do not execute targets. `npm run contract:sync` compares this table against `CLI_ROUTE_MANIFEST` row by row and fails on any surface either side is missing.

| Surface | Status |
|---------|--------|
| `capabilities` | implemented |
| `challenge` | implemented |
| `contrast` | implemented |
| `witness` | implemented |
| `explain` | implemented |
| `plan` | implemented |
| `inspect` | implemented |
| `doctor` | implemented |
| `init` | implemented |
| `demo` | implemented |
| `test` | implemented |
| `surf explore` | implemented |
| `surf plan` | implemented |
| `surf apply` | implemented |
| `surf flow` | implemented |
| `quantum` | implemented |
| `heal` | implemented |
| `replacement-validation` | implemented |
| `surf assert` | unsupported |
| `surf compare` | unsupported |
| `surf replay` | unsupported |
| `predict` | unsupported |
| `visualize` | unsupported |
| `report` | unsupported |
