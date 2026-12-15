---
summary: "Project overview and operator guide for test-capabilities."
read_when:
  - "You are onboarding to test-capabilities"
  - "You need commands, structure, or current repo scope"
type: "reference"
---

# test-capabilities

Fail-closed testing capability framework for CLI, browser, property, healing, and diagnostic root-cause workflows.

> Previously tracked in this workspace as `testers`.

## Vision

> *We don't build tests. We build the immune system of software.*

See [docs/project/vision.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/project/vision.md) for the durable north-star vision and [docs/project/product-posture.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/project/product-posture.md) for the current product maturity snapshot.

## Components

| Path | Description |
|------|-------------|
| `src/` | TEST-CAPABILITIES testing framework (operation kernel, orchestrator, self-healing; the quantum simulator and prediction engine are parked: present, tested, not testing capabilities) |
| `bin/test-capabilities` | TEST-CAPABILITIES CLI |
| `external/bombadil` | Parked repo-local Bombadil-compatible binary fallback, intentionally excluded from packed npm artifacts |
| `examples/demo/` | Built-in zero-external-dependency demo fixture for first functional proof |
| `prompts/` | LLM testing prompts (cli-tester, web-tester, api-tester) |
| `docs/` | Testing guides and frameworks |

## Documentation

| Doc | Description |
|-----|-------------|
| [docs/project/vision.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/project/vision.md) | Durable product vision and strategic direction |
| [docs/project/product-posture.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/project/product-posture.md) | Current product maturity, supported/unsupported boundary, and major gaps |
| [docs/TEST-CAPABILITIES-FRAMEWORK.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/TEST-CAPABILITIES-FRAMEWORK.md) | TEST-CAPABILITIES autonomous testing framework |
| [docs/LLM-TESTING-GUIDE.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/LLM-TESTING-GUIDE.md) | Guide for LLM-driven testing |
| [docs/DECISION-MATRIX.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/DECISION-MATRIX.md) | Tool selection decision matrix |
| [docs/adoption/](https://github.com/tryingET/test-capabilities/tree/v0.4.0/docs/adoption) | Greenfield, brownfield, minimal first-run, and Bombadil adoption guides |
| [docs/dev/ts-quality-screening.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/dev/ts-quality-screening.md) | Repo-local deterministic screening proof path via `ts-quality` |
| [docs/npm-publishing-checklist.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/npm-publishing-checklist.md) | Public npm release readiness checklist |
| [docs/releases/release-workflow.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/releases/release-workflow.md) | GitHub Release → npm Trusted Publishing workflow |
| [docs/api/](https://github.com/tryingET/test-capabilities/tree/v0.4.0/docs/api) | TEST-CAPABILITIES API reference docs |

## Polished core use case

The first public release is centered on one zero-external-dependency flow: **CLI smoke + observation diagnostics**.

```bash
node ./bin/test-capabilities doctor --json
node ./bin/test-capabilities demo --json
```

This proves the package can load, run a real CLI command through `cli-tester`, and emit `observation.v1` diagnostic evidence without a surf CLI, Bombadil, network access, or a target application.
For the full `doctor -> init -> demo -> test --json` path, use [Minimal CLI smoke walkthrough](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/adoption/minimal-cli-smoke-walkthrough.md). For adoption strategy, use [Greenfield bootstrap](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/adoption/greenfield-bootstrap-how-to.md) or [Brownfield integration](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/adoption/brownfield-integration-how-to.md). See [`examples/demo/README.md`](https://github.com/tryingET/test-capabilities/blob/v0.4.0/examples/demo/README.md) for the packaged demo fixture.

## Capability Contract

Start with `test-capabilities capabilities` or `test-capabilities capabilities --json`. The latter
prints `testcapabilities.capabilities.v1`, also available as `discoverCapabilities()` from the package
root. This is static discovery: no configuration, tool or target checks. **Configured, operational and
proven are all `not_checked`**, even for supported routes. Check `doctor` separately for preflight;
inspect actual observations and the run determination for target evidence. Never retry an unknown
outcome automatically.

For an unfamiliar local project on Linux, use a **trusted installation** outside that project:

```bash
test-capabilities inspect . --json
```

This returns `testcapabilities.inspect.v1` hints, not a run. Look at `status`, `ambiguity` and
`gaps` before using the evidence locations. A declared executable may not exist, and a web hint
is not an address. The bounded scan reads names, metadata and small `package.json` files only;
it neither loads project code or config nor probes tools or targets. It grants no permission.

To decide what to check next, use `test-capabilities plan .` or, for a known suite,
`test-capabilities plan --config suite.yaml --json`. A successful exit means **plan produced**.
Project hints never select a test. Read `stopReasons`, the ordered `checks`, each agent's
`permission` and `expectedEvidence`. Even a ready `candidate` requires separate authorization;
its argument array includes a freshness check, not a grant. Never join it into shell text.
See [static test planning](docs/api/cli.md#static-test-planning) for limits and refusal cases.

To keep a result from **one authorized test**, add `--capture --json`. Save stdout unchanged
and keep the run ID and SHA-256 from stderr separately. After interruption, use
`test-capabilities explain FILE --run-id UUID --sha256 DIGEST --json` to read that result offline.
It explains what was observed then, not what works now. Missing evidence or an unknown effect?
Stop, preserve receipts and involve the operator. **Never rerun to recover a missing result.**
For a single private slot in this Linux project instead, explicitly use `--retain-last --json`
on that authorized test, then `test-capabilities explain --last --json` in the same directory.
There is no global history. The next CLI test invalidates the slot even without opt-in; a
pending marker means stop. See [retention and recovery](docs/api/cli.md#private-project-result).

`<command> --help` marks compatibility syntax, including `predict`, `visualize`, `report` and
`test --autonomous` / `--self-heal`, as unsupported. These fail closed. Surf shares one parser:
check the action labels (`--file` is for flow; explore ignores `--config`). Neither a parseable flag
nor a present external tool implies support or permission.

First public happy path:

```bash
npx test-capabilities doctor
# or from a checkout
node ./bin/test-capabilities doctor --json
```

`doctor` has no Surf/Bombadil requirement: missing optional external runtimes are reported as warnings while package/runtime readiness checks remain required. When a surf CLI is found, `doctor` probes its version and mechanisms and runs `surf doctor --browser <TEST_CAPABILITIES_SURF_BROWSER|chromium> --json`, reporting the native-host socket and manifest state.

For a particular suite, run `test-capabilities doctor --config FILE --for test --json` with the
same working directory, environment and optional `--target` as the intended test. Generic doctor
can pass even if the configured executable is missing. Read `preflight.status` (`ready` exits 0;
`blocked` and `unknown` exit 1), then inspect required dependencies by agent and `nextActions`.
This checks local prerequisites only. **It does not run the target, grant permission or verify it.**
Stop on an uncertain outcome. See `schemas/testcapabilities.doctor-test.v1.schema.json` in the package.

Except for static discovery, inspection, planning, offline explanation and help, implemented CLI verbs run through a typed **operation kernel** exposed at `src/core/operations.ts` and implemented in trust-sized modules under `src/core/operations/`.
That registry owns the supported routes, their input schemas, their executors, and their structured result shapes so the CLI wrapper stays thin.
For Surf-backed web exploration, the runtime is the upstream [nicobailon/surf-cli](https://github.com/nicobailon/surf-cli) CLI (`surf`, v2.20.0 or later), which carries typed page readiness (`wait.ready`/`page.readiness`), owned-tab extraction (`extract`) and `frame.diagnose` upstream (v2.18.0 needed the `feat/site-independent-mechanisms` branch for them). The supported orchestrator resolves it through `TEST_CAPABILITIES_SURF_BIN`, `surf` on `PATH`, or `~/.local/bin/surf`, probes `surf --version` and `surf --help-full`, and refuses to explore with a build that lacks `wait.ready` or `extract` instead of degrading silently. The retired `surf-go` fork is not supported: `TEST_CAPABILITIES_SURF_GO_BIN`/`TEST_CAPABILITIES_SURF_GO_REPO` fail closed with a retirement message. `surf explore` opens its own tab (`tab.new`), gates it with `wait.ready` (login, challenge, not-found, error and timeout states refuse the page with the surf error code), runs explicit browser-state/DOM probes through `js`, extracts same-origin links through `extract` for bounded `--depth` exploration from 1-3, closes the tab, and reports graded user-flow coverage from verified probe counts; empty output, non-JSON output, and probe results without a matching browser-state URL fail closed as unverified coverage. The `SURF_SOCKET` environment variable is passed through to the surf CLI unchanged.
For Bombadil-backed web exploration, the supported orchestrator resolves the binary through `TEST_CAPABILITIES_BOMBADIL_BIN`, a built source checkout referenced by `TEST_CAPABILITIES_BOMBADIL_REPO`, repo-local `external/bombadil`, or `bombadil` on `PATH`.
A Bombadil-compatible source checkout only overrides the parked repo-local fallback once it has a built `target/release/bombadil` or `target/debug/bombadil`; upstream Bombadil 0.5 centralizes builds and no longer requires `esbuild`, though local source builds may still need project-specific prerequisites such as `trunk` or the project Nix shell.
Bombadil 0.5.0 and 0.8.1 request headers, trace output paths, trace reproduction, viewport/instrumentation/permission knobs, and `test-external` debugger settings are exposed through `agents.<name>.bombadil` config. Bombadil's disabled-control skipping, quiescence timers, and dialog auto-accept behavior come from the resolved Bombadil binary itself. A bounded experimental `terminal-fuzzer` agent wraps `bombadil terminal test -- <command> [args...]` and emits normalized `observation.v1` runtime evidence whose subject is the resolved terminal command, without claiming production stability or autonomy.

Only exact `bombadil 0.5.0` and `bombadil 0.8.1` version replies are supported. `doctor` checks an explicitly selected binary or built checkout without testing a target. Before exploration the adapter checks `--version` once, never retries the action with another syntax and refuses unknown replies. With 0.8.1, omit `output_path` for a fresh private trace file. Exit 0 requires a decoded action after the initial state for a clean observation; exit 2 requires a matching final structured violation. An exit 1 trace header is not a property failure.

**An applied fuzz receipt is not a pass.** Output can consume the attempt without observing the target. For legacy Bombadil 0.5.0, a browser property finding needs a fresh, same-origin trace with a supported violation and the corresponding exit code. Terminal output alone never proves a target property. Neither fuzzer supplies an edge-case denominator: coverage stays **unmeasured** unless another sensor measures it. A fuzzer alone cannot verify the run (CLI exit 1).

Packed npm consumers should treat Bombadil as an external tool requirement: the package intentionally excludes `external/bombadil`, and `npm run consumer:smoke` verifies that a packed consumer without `TEST_CAPABILITIES_BOMBADIL_BIN`, `TEST_CAPABILITIES_BOMBADIL_REPO`, or `bombadil` on `PATH` receives a clear failing Bombadil finding instead of a fake pass. See [docs/project/bombadil-distribution-posture.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/project/bombadil-distribution-posture.md) and [docs/adoption/bombadil-0.5-how-to.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/adoption/bombadil-0.5-how-to.md). The same packed-consumer smoke also proves calibrated `root_cause` and low-calibration non-authoritative `propagation` observations survive through the distributed library API.

### Implemented today

| Surface | Status | Notes |
|---------|--------|-------|
| `explain` command | Implemented | Read a pinned file or the private opt-in project result without running checks or consulting receipts |
| `capabilities` command | Implemented | Static command, flag and sensor catalog; no runtime probes or run envelope |
| `doctor` command | Implemented | Zero-external-dependency package and environment diagnostics; optional surf CLI/Bombadil-compatible runtimes warn when absent instead of failing; a found surf CLI is probed for version, mechanisms and `surf doctor` socket/manifest state |
| `init` command | Implemented | Generates a minimal valid `test-capabilities.yaml` for the zero-external-dependency `cli-tester` path and refuses overwrites without `--force` |
| `demo` command | Implemented | Built-in zero-external-dependency functional demo for the polished `cli-smoke-observation` use case |
| `test` command | Implemented | Reads `--config` once per invocation and applies `--target` and `--quick` before classifying and running the enabled agents. A URL overrides only `targets.web` and needs an enabled `bombadil`/`surf` agent or active quantum simulation. Other targets override `targets.cli`. |
| `bombadil` orchestrator agent | Implemented | Runs a bounded Bombadil exploration budget against `targets.web`; resolves the binary through explicit env, a built source checkout, repo-local parked fallback, or `PATH` |
| `terminal-fuzzer` orchestrator agent | Implemented | Experimental bounded wrapper for `bombadil terminal test -- <command> [args...]`; emits `observation.v1` runtime evidence for the resolved CLI/terminal command and fails closed on missing Bombadil or target command |
| `surf` orchestrator agent | Implemented | Runs the supported `surf explore` operation against `targets.web`; resolves the surf CLI from `TEST_CAPABILITIES_SURF_BIN`, `PATH`, or `~/.local/bin/surf`, then reports graded user-flow coverage from verified browser-state/DOM probes |
| `cli-tester` orchestrator agent | Implemented | Executes `<targets.cli> --help` as a capability-backed smoke |
| `surf explore` | Implemented | Opens an owned surf tab, gates it with `wait.ready` typed states, runs explicit browser-state/DOM probes, optionally follows same-origin links through `extract` with `--depth 1..3`, and fails closed unless the seed page verifies browser-state evidence |
| a11y snapshot observation channel | Implemented | An optional, read-only second observation channel on the tab a surf run already owns: `surf explore --a11y-snapshot[=required]` or `agents.<name>.observation.a11ySnapshot`. Chromium's own accessibility tree (`Accessibility.getFullAXTree` over the loopback CDP endpoint, out-of-process frames through their own sessions, shadow DOM included) is rendered as structure and written as `a11y-snapshot.v1` under `receipts.dir/<runId>/` at 0600; the envelope carries the sha256 digest, the `{role, name}` refs map, the role counts and `semanticCoverage`. `openA11yLiveView` gives `evaluateA11yAssertion` a reader for `visible`, `text` and `attr`. Off by default; a non-loopback or unreachable endpoint, an ambiguous tab or an empty tree is a typed refusal. Chosen by a measured series against surf's own tree (`docs/project/2026-09-26-a11y-producer-switch.md`) |
| frame root cause | Implemented | `surf explore --ready-selector <css>` (or `agents.<name>.readySelector` on a surf agent in a `test` run) puts a selector into the readiness gate, and a selector the gate cannot reach gets one read-only `surf frame.diagnose` in the same owned tab. The page's frames become typed topology and the answer is a determination - `excluded`, `confirmed`, `suspected`, `undetermined`, `unavailable` - carried on the probe and the finding. `confirmed` requires the test author's `--frame-hint 'urlPrefix=...'` or `'selector=...'` (`agents.<name>.frameHint` in a `test` run) resolving to exactly one reachable candidate; it is the only value that files `frame_boundary`, and everything short of `excluded` is reported as `browser_coverage_gap`, a limit of the sensor rather than a fault of the target. The healer refuses a confirmed boundary with the `frame.switch` the repair needs, and caveats a suspected one into review |
| `surf plan` | Implemented | Reads a form in an owned tab and writes a reviewable 0600 plan artifact: resolved selectors, intended values, the one control that may be clicked (or an explicit ambiguous/none), the form-level buttons that never may, a page fingerprint and an RFC 8785 approval token over the plan's content. Read-only; a field that resolves to a button is refused |
| `surf apply` | Implemented | Carries out a plan on a runner whose addressable set is the plan's own fields plus, in submit mode only, the identified control. Default fill mutates and requires an allowlisted origin even without submit; `--submit` needs `--confirm-plan <token>` and an origin in `mutation.allowOrigins`; one receipt per act, written before the click, and a submitted plan is never submitted twice |
| `surf flow` | Implemented | Uses loopback CDP. May mutate before reaching a submit step. Acts need allowlisted origins and receipts; submits also need `--submit` and `--confirm-flow`. |
| `heal` command | Implemented | Heuristic selector repair workflow; `--findings-input` accepts orchestrator findings JSON so proposals cite diagnostic evidence as `triggeringFindingId`; apply mode can consume a reviewed `--proposal-input` artifact and still requires an external `--checkpoint-ref` |
| normalized observations | Implemented | Supported orchestrator agents emit `observation.v1` diagnostic events for Surf coverage, Bombadil property exploration, and CLI smoke execution; when correlation is enabled, runs can also include component-level semantic synthesis, suite-level observation correlation, deterministic `root_cause` observations for at least two same-component independent failed-or-errored observed evidence units that agree on the same failure class, and low-calibration non-authoritative `propagation` observations across configured dependency edges |
| finding correlation | Implemented | Cross-finding synthesis inside the orchestrator; observation-native synthesis and calibrated root-cause observations summarize multi-sensor meaning without becoming pass/fail authority or prediction |

### Parked (present, tested, not testing capabilities)

Operator decision D1 (2026-09-07) keeps these in the runtime with no route deletion, marked truthfully:

| Surface | Status | Notes |
|---|---|---|
| `quantum` command | Parked | The route stays registered and its simulator tests pass, but it contacts no target and produces no target evidence; it never writes a `Finding` or `Observation` and never influences `TestResult.passed` or the run determination; `dist/quantum/**` is excluded from the coverage floor |
| `QuantumSimulator` / `QuantumTestRunner` library API | Parked | Same rule as the command; exported for library consumers, not a testing capability |
| `PredictionEngine` / `PredictionCollector` / `GradientBoostingPredictor` library API | Parked | Produces no target evidence; the `intelligence.prediction` config flag stays unsupported and fails closed; `dist/prediction/**` is excluded from the coverage floor |

### Explicitly unsupported for now

These surfaces fail clearly when enabled or invoked:

- orchestrator agents: `api-fuzzer`
- orchestrator intelligence flags: `self_healing`, `prediction`, `collective`
- `chaos` execution
- CLI commands: `predict`, `visualize`, `report`
- `test` flags: `--autonomous`, `--self-heal`, `--predict`, `--fail-threshold`, `--upload-artifacts`, `--report`
- surf actions: `assert`, `compare`, `replay`

## Changes in 0.4.0

The 0.4.0 line removes surface before any quality floor is measured, then adds the kernel objects from the 2026-09-07 surf-learnings plan. Removed at 0.4.0 (each with its replacement):

| Removed | Replacement |
|---|---|
| `SurfClient` and `SurfFlowBuilder` (library exports) and the `SurfConfig`/`SurfSnapshot`/`SurfElement`/`SurfActionResult`/`NetworkRequest`/`SurfExtract*`/`SurfReadiness*`/`SurfWaitReadyOptions`/`SurfFrameDiagnosis` types | the kernel `Session` interface with `SurfSession` (`open`, `gate`, `step`, `evaluate`, `observe`, `close`; one owned tab, closed in `finally`), exported from the package root - see `docs/api/api-surf.md`. The CLI path `test-capabilities surf explore` and `executeCliOperation({ command: 'surf', action: 'explore' }, { url })` are the same step list over that session. |
| `createNexus`, `NexusOrchestrator`, `NexusConfig`, the default export | `createTestCapabilities`, `TestCapabilitiesOrchestrator`, `TestCapabilitiesConfig` |
| `command-runner` internals and `scripts/test-agent-browser.sh` | none (dead code; the script launched its own Chrome against the owned-browser rule) |

Also in this line: the config schema lives in `src/core/config.ts` and is exported from the package root under the same names; `heal` derives `appliedCount` from proven writes and refuses to re-apply a healed selector as a prefix; the runtime import cycle that broke deep imports of `dist/core/operations/dispatch.js` is gone; `quantum` and the prediction engine are marked parked (see below).

The complete v0.3.0-to-v0.4.0 source scope also includes frame-aware CDP actions, open-shadow
paths, bounded receipted `surf flow`, interruption/parser hardening and context no-replay.
See the [v0.4.0 release notes](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/releases/2026-10-03-v0.4.0-github-release.md).
For low-level `CdpActions.evaluate`, arbitrary scripts no longer retry after context loss;
only an explicitly pure read may opt in using the third argument `"read_only"`, independently
of execution world. This is recovery intent, not purity enforcement or mutation authorization.
Source/fixture and package checks do not establish live crash-canary or speed acceptance.

Mutating a page is a prepared act, not a call. `surf plan` writes what an operator reviews and `surf apply` carries out that artifact and nothing else: values are set through the field's own input, never through a form-level button; the submit clicks one pre-identified control, never Enter; the origin has to be named in `mutation.allowOrigins`, which no flag and no environment variable can add to; the approval token binds to the plan's content, so an edited plan is refused; and every act is preceded by a receipt on disk, so a submit whose effect was never observed is `unknown` and the plan can never be submitted again.

The browser surface is a scope, not an object with authority. Every surf command carries a static effect class the caller cannot override; the run acts only in a tab it created (`owned_tab_required` otherwise); page-side `js` has no class until the caller declares one, and a `read_only` claim is checked against a denylist before any process starts (`read_only_violation`); a read-only attempt whose own evidence shows the page moved forfeits its retry budget (`read_only_violation_observed`); and a browser step whose process reported nothing is `unknown` behind a receipt, never a target fault.

An exit code is no longer a verdict. Every sensor step carries a typed `ResultOutcome` with a basis, and the run composes them into `TestResult.determination { value, basis, reason }` next to `passed` (which is now `determination.value === "verified"`). The values are `verified`, `failed`, `unverified` and `indeterminate`; exit codes stay 0/1, with `unverified` and `indeterminate` mapping to 1 (operator decision D3), and `docs/api/errors.md` carries the mapping. `test --json` gains `determination`, `outcomes`, `bases`, `runId`, `effect` and `mutations`; `surf explore --json` gains `probes[].outcome`, `probes[].frameRootCause` and `pages[].observations`. Every field is additive.

Failures are typed. A framework error carries a registered code: text mode prints `<message> [code]` on stderr, `--json` prints `{"error": {code, message, details}}` on stdout and exits 1, and a mutation refusal lists the receipts that blocked it in `details.receipts` together with the exact `--supersede-receipt <id>` line that resolves it.

### What an existing 0.3.x setup has to change

| If you | You now get | The fix |
|---|---|---|
| import `SurfClient`, `SurfFlowBuilder`, `createNexus`, `NexusOrchestrator`, `NexusConfig` or the default export | a module resolution error: the names are gone from the package root | `Session`/`SurfSession` for the browser (`docs/api/api-surf.md`), `createTestCapabilities` and `TestCapabilitiesOrchestrator` for the rest; `docs/api/exports.generated.md` is the full list the package exports |
| run a CLI target that exits 0 and prints nothing | `empty_result` with basis `no_evidence`, `determination: unverified` and exit 1 - a silent command is not a pass | declare the shape: `agents.<name>.expect.output: empty` (with `empty_marker`/`payload`/`error_envelope` as needed), which records who declared it, or make the target print its evidence |
| run a `bombadil` agent against an unlisted web origin | `mutation_origin_not_allowed` before anything is spawned | name the origin in `mutation.allowOrigins` in the config; there is no flag and no environment variable that adds one |
| run a mutating agent with `receipts.dir` inside `$TMPDIR`, a CI job workspace or a disposable worktree | `mutation_receipts_ephemeral`: an interlock that vanishes with the workspace is not an interlock | point `receipts.dir` at a durable directory, or accept it explicitly with `receipts.ephemeral: true` (recorded in every receipt written under it) |
| interrupt a mutating run | the next run for that step refuses with `mutation_replay_refused` and names the in-doubt receipt | inspect the target, then re-run with `--supersede-receipt <id>`; `doctor` reports the in-doubt count and the store it found |
| use `quantum` or the prediction API as a testing capability | the same output as before, now marked parked everywhere it is documented | nothing to change; they contact no target and never influence a verdict (operator decision D1) |
| parse `test --json` | the same envelope with additive fields | nothing; `passed` still means what it meant, and every new field is optional |
| use low-level `CdpActions.evaluate` and depend on automatic context retry | two-argument calls still work, but a lost arbitrary-script result is not replayed in either world | pass `"read_only"` as the third argument only for an actual pure read; keep mutating work inside the kernel receipt/approval boundary |

## Commands

```bash
# Quality gates
npm run check          # Full CI check (lint, typecheck, tests, contract-sync, coverage ratchet)
npm run lint           # Lint check
npm run fix            # Auto-fix lint issues
npm run structure:check  # Size budget, import cycles, never-imported, the pure ring, passport byte identity
npm run contract:sync    # Commander/manifest/cli.md, the generated help and export captures, types.md unions, schemas
npm run coverage:ratchet # Coverage floors per Node major, the changed-lines gate and the reductions ledger
npm run consumer:smoke # Packed-artifact consumer contract smoke
npm run truth:gate       # Cross-check portable runtime/package/docs/passport truth surfaces
npm run release:check    # Release preflight (quality + truth-gated diagnostic corpora + packed-artifact verification)

# First-run proof (full walkthrough: docs/adoption/minimal-cli-smoke-walkthrough.md)
node ./bin/test-capabilities doctor
node ./bin/test-capabilities demo --json

# Build
npm run build          # TypeScript build

# TEST-CAPABILITIES CLI
npm run test-capabilities                # Run TEST-CAPABILITIES CLI
node ./bin/test-capabilities init --output ./test-capabilities.yaml --target node --force
node ./bin/test-capabilities doctor --config ./test-capabilities.yaml --target node --json
node ./bin/test-capabilities test --config ./test-capabilities.yaml --json
node ./bin/test-capabilities quantum --target https://example.com   # parked route (D1): simulator output, no target evidence
node ./bin/test-capabilities surf explore --url https://example.com
node ./bin/test-capabilities heal --dir ./tests --dry-run
node ./bin/test-capabilities heal --dir ./tests --dry-run \
  --proposal-output artifacts/heal-proposals.json \
  --verification-output artifacts/heal-verification.json
node ./bin/test-capabilities heal --dir ./tests --dry-run \
  --findings-input artifacts/orchestrator-findings.json \
  --proposal-output artifacts/heal-proposals.json
node ./bin/test-capabilities heal --dir ./tests --checkpoint-ref checkpoint/test-capabilities/heal-001
node ./bin/test-capabilities heal --dir ./tests \
  --proposal-input artifacts/heal-proposals.json \
  --checkpoint-ref checkpoint/test-capabilities/heal-001

# Testing
npm test                  # Run node contract tests
npm run test:property     # fast-check invariant lane for config, route selection, and orchestrator behavior
npm run test:behavior     # cucumber-backed CLI workflow scenarios mapped to docs/examples
npm run test:ci-targeted  # CI-targeted smoke tests
npm run capability:drill  # Repo-local end-to-end drill for shipped capabilities
npm run root-cause:corpus        # Dogfood calibrated root-cause diagnosis invariants
npm run runtime-diagnostic:corpus # Dogfood calibrated diagnosis through real cli-tester subprocesses
npm run bombadil:smoke           # Richer Bombadil regression smoke against a deterministic local fixture

# Docs discovery
npm run docs:list            # List relevant docs for a task
npm run docs:list:workspace  # Workspace-wide doc scan
```

## Screening proof path

Repo-local `ts-quality` screening currently starts with a narrow operation-kernel slice over the test-capabilities source surface. For the wrapper, commands, and changed-scope rules, see [docs/dev/ts-quality-screening.md](https://github.com/tryingET/test-capabilities/blob/v0.4.0/docs/dev/ts-quality-screening.md).

## Capability drill

To exercise the shipped capabilities against deterministic local fixtures, run:

```bash
npm run capability:drill
```

What it checks today:
- `test` succeeds on a real CLI smoke target and rejects inert URL overrides in quick mode
- `quantum` succeeds on an explicit local URL and fails closed when `--target` is missing
- `heal` proposes selector fixes without rewriting payload literals or custom-helper strings
- `heal --dry-run --proposal-output <file> --verification-output <file>` writes durable proposal and in-memory verification artifacts for review or future replay-ledger follow-through without mutating files
- `heal` requires `--checkpoint-ref` from an external checkpoint/restore authority before applying proposals that mutate files
- `heal --proposal-input <artifact> --checkpoint-ref <ref>` applies proposals from a previously emitted proposal artifact instead of recomputing them during apply
- `surf explore` runs through the shipped wrapper path and rejects invalid URLs
- `test` runs a surf-backed orchestrator agent against a deterministic local fixture
- library drills for orchestrator correlation and prediction input validation; contract tests cover calibrated root-cause observation synthesis

Surf modes:

```bash
# Auto-detect: use the real surf CLI when `surf doctor` is OK, otherwise a deterministic shim
npm run capability:drill

# Force the deterministic shim path
bash ./scripts/capability-drill.sh --surf-mode shim

# Require a real surf CLI whose `surf doctor --browser chromium` is OK
bash ./scripts/capability-drill.sh --surf-mode real

# Emit machine-readable JSON for automation
bash ./scripts/capability-drill.sh --json --surf-mode shim --skip-build
```

The JSON mode returns a structured summary with `ok`, `surfMode`, `summary`, and per-check status entries so CI or agent tooling can consume the drill result without scraping terminal text.

## Root-cause calibration corpus

To dogfood the calibrated diagnostic layer against deterministic fixture cases, use:

```bash
npm run root-cause:corpus
```

To prove the same root-cause synthesis path through real supported `cli-tester` subprocess execution, use:

```bash
npm run runtime-diagnostic:corpus
```

What it checks today:
- single-agent CLI or Surf failures do not emit `root_cause`
- two independent observed CLI command-resolution or timeout failures classify as `command_resolution` or `timeout_or_latency`, including shell not-found wording, while app crashes do not masquerade as command resolution
- two independent observation-only API signals can classify as `contract_mismatch`, including API contract violation, property-kind payload evidence, and response-payload/required-field wording that must not masquerade as Bombadil/property failure or selector drift
- bounded non-contract classes include API authentication/authorization evidence as `auth_or_permission`, API/web connection/DNS/TLS evidence as `network_connectivity`, API/CLI/web rate-limit/quota/memory/disk/file-descriptor/pool-exhaustion evidence as `resource_exhaustion`, and API/CLI/web missing environment/configuration evidence as `configuration_error`
- executable-resolution evidence still classifies as `command_resolution` even when the missing executable is named `config` or `app-config`; real config-file/value evidence remains `configuration_error`
- generic API runtime, property-kind runtime, stack-trace, validation, or schema exceptions without contract/auth/network/resource/configuration evidence remain `component_failure_surface`; recommendation-only keywords are not classifying evidence
- two independent observed Surf failures classify as `browser_coverage_gap`, including generic DOM coverage wording that must not masquerade as selector drift
- two independent observed selector/DOM drift failures classify as `selector_or_dom_drift`, including selector-contract wording, while single-sensor or unobserved selector drift does not emit `root_cause`
- two independent observed Bombadil property failures classify as `property_violation` (not runtime failures), including required-property validation wording that must not masquerade as API contract mismatch
- two independent sensors linked to the same API finding classify as `contract_mismatch`, even when generic browser words appear in the observations
- finding-only, mixed-class evidence, all-passing linked sensors, single-sensor multi-finding, unobserved conflicting findings, partially observed evidence pairs, linked finding/current-run evidence disagreement, and same-component mixed CLI/API failure classes do not emit `root_cause`
- unrelated ambiguous signals in one component, including a suppressed same-component mixed-class ambiguity, do not suppress a calibrated same-run diagnosis for another component
- independent CLI and API failures can emit simultaneous component-scoped `root_cause` observations
- three-sensor agreement produces high-calibration `root_cause` with signalCount and sensorCount reflecting all three observers
- independent Bombadil + CLI failures emit two component-scoped `root_cause` observations (property_violation + command_resolution)
- three-way simultaneous Surf + CLI + API failures emit three component-scoped `root_cause` observations
- propagation synthesis covers default `api -> web`, `cli -> api`, and `cli -> web` edges, including API latency links with web runtime failures, same-timeout shared-infra links, and API schema-drift-to-UI links with web runtime failures; it supports `intelligence.propagationTopology` overrides for custom edges, suppresses generic component-failure-only, non-latency same-class, and Surf evidence-gap overclaims, and stays low-calibration/non-authoritative
- root-cause and propagation output exclude prediction language and synthetic `corr-*` IDs; auth-boundary, network-connectivity, resource-exhaustion, or configuration failures do not imply downstream propagation without a separately promoted bounded link

Machine-readable mode emits aggregate coverage floors, exact release truth-lock counts, per-case expected/actual classification, root-cause count, calibration counts, linked finding IDs, propagation counts, propagation subjects, propagation links, and no-propagation guardrail markers for automation without scraping terminal text. Runtime observations also expose structured `semantics.failureClass` for `root_cause` and `semantics.propagationLink` for `propagation` while retaining evidence strings for backward-compatible inspection:

```bash
npm run --silent root-cause:corpus -- --json
npm run --silent runtime-diagnostic:corpus -- --json
```

The runtime diagnostic corpus is intentionally narrower than the fixture corpus: it creates temporary local CLI fixtures and checks single-sensor suppression, two-sensor `command_resolution`, two-sensor `timeout_or_latency`, same-component mixed-class suppression, correlation-disabled suppression, unique observation IDs, and absence of prediction/causal/repair-order language without using network, databases, or external binaries.

## Bombadil richer smoke fixture

In a disposable loopback-only environment with a fresh browser profile, sandbox enabled and a trusted external 0.8.1 release selected via `TEST_CAPABILITIES_BOMBADIL_BIN`, run:

```bash
npm run bombadil:smoke
```

What it does:
- serves `examples/bombadil-rich/site/` on a temporary local port
- requires decoded actions through the production adapter, not merely a trace file
- checks the same fixture via `test-capabilities test --quick --json`: one applied receipt and a clean action observation **without** a verified suite (unmeasured coverage, expected CLI exit 1). The smoke itself exits 0 only when its checks hold.

Useful options:

```bash
# Reuse an already-built dist/
bash ./scripts/bombadil-rich-smoke.sh --skip-build

# Run only the direct Bombadil phase
bash ./scripts/bombadil-rich-smoke.sh --direct-only

# Run only the TEST-CAPABILITIES wrapper phase
bash ./scripts/bombadil-rich-smoke.sh --tc-only

# Keep sensitive local traces for private inspection only
bash ./scripts/bombadil-rich-smoke.sh --keep-temp
```

The richer fixture currently lives at `examples/bombadil-rich/site/` and includes intra-origin navigation, toggles, select inputs, a form, and stateful UI so Bombadil can explore more than the minimal capability-drill page.

## Structure

```
test-capabilities/
├── bin/               # TEST-CAPABILITIES CLI
├── docs/
│   ├── api/           # TEST-CAPABILITIES API reference
│   ├── project/       # Vision, goals
│   ├── _core/         # Immutable core docs
│   ├── org_context/   # Organizational context
│   ├── learnings/     # Crystallized patterns
│   └── system4d/      # System4D framework docs
├── examples/          # Test patterns, sample specs
├── external/          # Vendored tools (bombadil)
├── flows/             # Test flow definitions
├── ontology/          # Generated test artifacts
├── policy/            # Stack lane, security policies
├── prompts/           # LLM testing prompts
├── src/               # TEST-CAPABILITIES framework source
│   ├── core/          # Orchestrator
│   ├── healing/       # Self-healing
│   ├── integrations/  # External tool clients
│   ├── prediction/    # Prediction engine
│   └── quantum/       # Quantum simulator
├── scripts/           # CI, quality gates, tooling
└── tests/             # Test files
```
