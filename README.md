---
summary: "Project overview and operator guide for test-capabilities."
read_when:
  - "You are onboarding to test-capabilities"
  - "You need commands, structure, or current repo scope"
type: "reference"
---

# test-capabilities

Use `test-capabilities` to answer a narrow question: **what did this run actually observe?**
Start with one CLI smoke or one page, not an entire project. Even `--help` on a target runs code.

**Version boundary:** this guide describes version `0.5.0`: this checkout, or a package built from
the same revision. A checkout says `0.5.0` before that version is published. Published npm 0.4.0
does **not** have all these commands or contracts. Check the trusted artifact's provenance and
help; stop on mismatch. Don't fetch a replacement with `npx`.

| Question | Choose | Limit |
|---|---|---|
| Can this executable report its usage? | `cli-tester` | Command and arguments parsed without a shell, `--help` appended; start with one trusted executable |
| Can this page be observed? | `surf` | Owned-tab readiness and URL-bound DOM probes, not a transaction |
| Can a controlled experiment find a violation? | `bombadil` (browser) or experimental `terminal-fuzzer` | Mutating, isolated fixtures only; neither can verify a suite alone |
| API endpoints, autonomous repairs, prediction? | Stop or choose a separate tool | `api-fuzzer`, autonomous flags and prediction config are unsupported. Quantum and the prediction library are parked, not target tests. |

## Start here (packed or checkout)

Use Linux, Node.js 22+, a trusted environment and a **new private directory**, without project
credentials, user browser profiles or untrusted executables on PATH. With an approved local tarball
and dependencies available offline, install into that directory, not into the target:

```bash
umask 077
npm install --offline --ignore-scripts --no-save /absolute/path/to/approved.tgz
tc="$PWD/node_modules/.bin/test-capabilities"
```

In a trusted checkout instead, after `npm ci` and `npm run build`, set
`tc="$PWD/bin/test-capabilities"` before changing to the private directory. Use **one** build.
The tarball includes this README, CLI, compiled library and types, sample config,
[demo](examples/demo/README.md) and schemas, **not** source, docs, prompts, flows, passport,
Surf, Bombadil or a browser. Never run a sample suite without inspecting every enabled agent.

```bash
"$tc" capabilities --json
"$tc" test --help
```

This [catalog](schemas/testcapabilities.capabilities.v1.schema.json) is static. Read `support`,
`effect`, flag behavior and sensor prerequisites; `assessment` stays `not_checked` for configured,
operational and proven. For an unfamiliar local project, from its directory use the same
trusted executable with `inspect . --json` and `plan . --json`. Bounded metadata hints don't
execute project code, select a suite, discover a usable URL or grant access. Resolve ambiguity
with the owner. Return to the private directory. With permission to probe installed tools,
`"$tc" doctor --json` checks the package (optional tools may only warn). With permission to
run the packaged fixture, `"$tc" demo --json` exercises `cli-smoke-observation`, not your app.
Treat its `coreUseCase.commands` target overrides as syntax examples only. They do not select a
CLI-only config and could run unrelated sensors. Use the explicit file below instead.

### CLI: generate and diagnose

With permission to create `cli.yaml`, generate a CLI-only config. Inspect it. The negative
control names a nonexistent file; expect exit 1, `preflight.status: blocked` and
`cli_not_executable`. **Do not test that request.**

```bash
"$tc" init --output cli.yaml --target node
"$tc" doctor --for test --config cli.yaml --json --target ./absent
```

For the distinct `node` request, check the exact configuration, working directory and environment:

```bash
"$tc" doctor --for test --config cli.yaml --json
"$tc" plan --config cli.yaml --json
```

[Preflight](schemas/testcapabilities.doctor-test.v1.schema.json) may probe tools, not the target.
Require `preflight.status: ready` (exit 0); on `blocked` or `unknown` (exit 1) inspect required
dependencies and `nextActions`, then stop. A [plan](schemas/testcapabilities.plan.v1.schema.json)
can exit 0 even if blocked. Inspect `status`, `checks`, `testEffect`, each agent's permission and
expected evidence, and `stopReasons`. Expect `ready` with only `authorization_required` here.
No candidate means no planned execution. Neither step proves behavior or grants permission.

### CLI: one authorized execution

Confirm the executable, effects, output handling and storage with the owner. Use only a fresh
private `cli.json` and a **separate trusted record** path `pins` for stderr. Pass the approved
`candidate.argv` as separate arguments, never joined shell text. For this exact example set
`digest` to the 64 hex digits after `--expect-plan=` in that array. Compare all arguments;
append only `--capture` for the agreed redacted result. No `--target`, `--quick` or supersession.

```bash
(set -C; "$tc" test --config=cli.yaml --expect-plan="${digest:?}" --json --capture >cli.json 2>"${pins:?}")
```

That's the test, not a preview. A mismatch refuses; don't drop the check. The digest checks
freshness, not identity of all dependencies or safety. Continue to **Explain** below.

### Web: reproduce a page observation instead

**Real browser proof is isolated opt-in work, not CI.** The packed consumer check uses a
fake Surf with no browser or server. It checks refusal, wrapper calls, capture and explanation,
not the extension, host, actual page or browser. For real proof obtain separate approval for
one observation and private records. Use a disposable environment, empty home and fresh
sandboxed browser profile, no account, credentials or other tabs, and loopback-only traffic.
Record the exact local build, tool and browser versions, fixture origin and expected state
before starting. If isolation or any prerequisite is missing, report that gap and stop.

Use a separate approved disposable setup, **not a live profile**. Supply external
nicobailon/surf-cli (recommend 2.20.0+), its extension and native host, and a running isolated
Chromium. Set `TEST_CAPABILITIES_SURF_BIN` to the trusted absolute executable. Otherwise the
wrapper searches PATH then `~/.local/bin/surf`. Retired `TEST_CAPABILITIES_SURF_GO_BIN` and
`TEST_CAPABILITIES_SURF_GO_REPO` refuse. Surf probes `--help-full` first and only needs
`--version` if the header lacks a version. Require `wait.ready` and `extract`, not just semver.
Check `surf doctor --browser chromium --json` on that binary for socket/manifest health.

Use a known loopback fixture. For example, with permission, in a separate terminal on an unused
port serve only this page; stop that foreground server with Ctrl-C when finished:

```bash
node -e 'require("node:http").createServer((_,r)=>{r.setHeader("Content-Type","text/html");r.end("<title>Fixture</title><main>Ready</main>")}).listen(4173,"127.0.0.1")'
```

Save this as a fresh private `web.yaml`:

```yaml
# web.yaml
version: '2.0'
name: Fixture page
targets: {web: 'http://127.0.0.1:4173/'}
agents: {page: {type: surf}}
```

```bash
"$tc" plan --config web.yaml --json
"$tc" doctor --for test --config web.yaml --json
```

Missing Surf: expect `surf_missing`, blocked preflight, **stop**. Even with Surf present a
static plan cannot probe the page (`unknown`, `web_unprobed`, no candidate). Never invent a
digest. This is not an unknown **execution**. A separate direct test is possible only after
ready preflight, independent confirmation of the fixture, exact origin, config and tool, and
explicit authorization for browser access and recording. No unresolved acts. With new `pins`:

```bash
(set -C; "$tc" test --config web.yaml --json --capture >surf.json 2>"${pins:?}")
```

For real proof require a distinct run ID, the authorized effect, matching origin, owned-tab
readiness and successful URL-bound probes; report the determination and gaps. With capture,
use the independent pins and offline explanation below; retain the fixture binding separately,
not as a claim that the redacted file identifies the URL. If that is insufficient, choose raw
evidence **before** running. Stop on unknown outcomes, preserving records and locks. After a
known outcome close the isolated browser and fixture; don't publish private artifacts.
Expect Surf evidence for the owned tab, not proof of login, submission or other URLs.

If raw diagnostics are required **instead**, agree on private handling before execution and
choose plain `test --config web.yaml --json` without capture. Inspect `runId`, `effect`,
`effectiveConfig`, `result.observations`, findings and `summary.determination`; don't run twice.
For standalone inspection the alternative is `surf explore --url http://127.0.0.1:4173/ --depth 1 --json`;
look for matching browser-state URLs and verified probes, not process exit. Explore ignores
`--config` and refuses `--file`. It isn't a saved `test` result.

### Explain (offline, no replay)

Keep [saved stdout](schemas/testcapabilities.saved-result.v1.schema.json) byte-for-byte, including
the final newline. From the independent stderr JSON record retrieve `runId` as `run_id` and
`sha256` as `sha256` (not the plan digest). Use `surf.json` instead of `cli.json` for web.

```bash
"$tc" explain cli.json --run-id "$run_id" --sha256 "$sha256" --json
```

- A complete [explanation](schemas/testcapabilities.explain.v1.schema.json) is `historical_only`.
  Pins bind bytes and run, not authorship. Confirm `saved.runId`, `effect`, `observed.steps`
  (expect `cli` or `surf` success with evidence here), coverage gaps, issues and
  `saved.determination.value`. Redaction omits the subject; keep the approved request separately.
- `verified` covers only observed checks. `failed` may mean refusal or runtime fault rather than
  target failure. `unverified` lacks sufficient evidence. `indeterminate` means unresolved effect.
  A test exits 0 only for verified; 1 can carry a complete result. An error is not a verdict.
  Explain exit 0 means a report, not a pass. Neither a plan nor an applied receipt proves a target.
- **Stop** on interruption, missing/mismatched evidence, `observed.effectUnresolved` (even on
  failure), or `attempting`/`unknown` receipts. Preserve files and locks for independent operator
  inspection of post-state. Never retry, clear or supersede to recover evidence.
- Optional Linux alternative **instead of capture**: `--retain-last --json` writes one private
  project slot. Use a trusted owner-only physical directory with config directly in it; protect
  `.test-capabilities-last/` from sync and Git. `explain --last --json` there refuses after 24h.
  Compare pins independently. The next CLI test can invalidate it even without opt-in. Pending
  means stop. No global history. Plain `test --json` is sensitive and not explainable this way.

## Hand off one disposable browser observation

Use the packed [Open example](examples/demo/witness.mjs) with an **already isolated**
Chromium page. No account, secrets, network, unrelated tabs or live profile. Set public
fixture content on a fresh top-level `about:blank`: one enabled native button with
`aria-label="Open"`, a `data-witness="Panel"` element and a `data-witness="Hint"`
companion. Each must be unique; use a hidden element, not a missing one, to observe hidden.
Call `observeOpen(page,declared,clickOnce)` with a Playwright-style page and your own
separately authorized single primary mouse click plus bounded wait. No automatic retries.
The example skips input if the initial scope isn't ready. On uncertainty, stop and
preserve evidence. Dispose of the entire fixture afterwards, even on failure.

Supply `declared` from the fixture owner: full lowercase Git `revision`, `artifactSha256`
of fixture bytes, `preconditionsSha256` of the agreed reset, viewport and timing recipe
(all digests lowercase hex), fresh per-reset UUIDv4 `resetId`, four-part `browserVersion`
and `origin` with `kind` set to `fresh`. For an intentional independent reproduction,
use `reproduction` with `originalRunId` and `originalSha256`. These are **claims**.
Use only public inputs: hashes can be guessed. No screenshots, exception text or raw DOM.

The example returns canonical [witness](schemas/testcapabilities.witness.v1.schema.json)
`bytes` and separate `pins`; nothing is saved automatically. If approved, store bytes
verbatim (no newline) in a new private file. Deliver pins through an independent trusted
channel. In a trusted local inbox, use a plain regular file (safe leaf name, no links,
16 KiB maximum). With the original trusted run ID and file SHA-256, offline:

```bash
"$tc" witness inspect sample.json
"$tc" witness verify sample.json --run-id "${run_id:?}" --sha256 "${sha256:?}" --json
```

Inspection checks consistency only. Verification checks both supplied pins; never copy
pins from inspection or the file itself. Neither authenticates the observer nor proves
behavior or grants permission. Check [report](schemas/testcapabilities.witness-report.v1.schema.json)
`missing`, action, before/after visibility and exception counts; even a matching file
can record no click or a missing sensor. Historical light-DOM boxes, not pixels, and
only window exceptions during the sample. No comparison, target access or recovery.

## Compare pinned observations offline

In a private inbox use two **independently reset** observations, not two copies. Use the
same file restrictions as above. Supply each original run UUID and lowercase file SHA-256
from trusted independent channels, not from either file, its inspection or a report.

**Are these records comparable?** Choose either preflight below. Both read only the
named files. Neither compares outcomes or grants permission. The first example omits
pins deliberately: expect `blocked` (exit 1), even for a compatible pair. It can expose
missing observations, not establish identity. Never copy pins from a report.

```bash
"$tc" doctor --for contrast --before left.json --after right.json --json
```

With all independent pins, either preflight can report `ready` (exit 0). That means
only that the recorded prerequisites match. One sample per side cannot check
within-side repeatability. On a block, inspect the reasons and original records;
preserve receipts and locks. On uncertainty stop, never retry.

```bash
"$tc" plan --for contrast --before left.json --after right.json --before-run-id "${left_id:?}" --before-sha256 "${left_hash:?}" --after-run-id "${right_id:?}" --after-sha256 "${right_hash:?}" --json
```

**What changed?** Only contrast produces a result. It reads and verifies the files
again; a [preflight](schemas/testcapabilities.contrast-readiness.v1.schema.json)
cannot stand in for the inputs.

```bash
"$tc" contrast --before left.json --after right.json --before-run-id "${left_id:?}" --before-sha256 "${left_hash:?}" --after-run-id "${right_id:?}" --after-sha256 "${right_hash:?}" --json
```

For text omit the final switch. For repeats supply each side's file, ID and hash flags
one to eight times in matching order. Only compare already recorded evidence. Check the
observer, reset, revision, artifact and sampling recipe separately. No browser, test,
config, receipt or history lookup. No permission to act. Preserve originals and stop on
uncertainty; never retry. Exit 1 refuses invalid input, including a pin mismatch.

Exit 0 means a [report](schemas/testcapabilities.contrast.v1.schema.json), not success:

- `INCOMPARABLE`: check delivery, target, ordered anchors, recipe, browser, starting
  state, sensors and repeat provenance. Read the missing observations on each side.
- `UNSTABLE`: matching observations of a single build disagree. No direction inferred.
- `NO_DIFFERENCE_SEEN`: only the sampled dimensions agree. No difference seen is not equivalence.
- `DIFFERENT`: inspect **all** changed and unchanged rows. A difference can still be broken.
  Fewer exceptions with the requested box still hidden is not a reveal. A newly visible
  box may coincide with a lost companion. Neither equal suite exits nor silence settles this.

Read each row's two pointers against **each** witness in evidence order on both sides.
Index 0 is requested; other indices are companions. Compare initial to final boxes and
button state; event counts cover separate pre-click and post-click intervals. Incidental
DOM IDs are not observed. Semantic hashes must match exactly. Timing is shown, not scored.

### Which assertions would catch the change?

In the same private inbox, write `checks.json` following the [spec
schema](schemas/testcapabilities.challenge-spec.v1.schema.json). Use `schemaVersion`
`testcapabilities.challenge-spec.v1`. List independently supplied `runId` and `sha256`
pairs in file order under `before` and `candidate`. Hash the intended button's exact
aria-label for `button` and the ordered data-witness values for `anchors` (requested
first, then companions). Use SHA-256 of UTF-8 bytes, lowercase hex. Set `assertions`
to `["page_loaded","no_exceptions","requested_reveal"]` for the example below.
No duplicate keys, escapes, JavaScript, expressions, selectors or plugins.

```bash
"$tc" challenge checks.json --against left.json --candidate right.json --json
```

Compare the [report](schemas/testcapabilities.challenge.v1.schema.json) rows.
If the button was visible both times, `page_loaded` passes both and misses the bug.
If only the exception disappeared, `no_exceptions` may distinguish the samples but
`requested_reveal` still fails on both sides. Silence cannot show a reveal.
Check companion regressions even when the reveal improved. A withheld direction is
not a tie. Exit 0 means a report, never permission or a verdict on the build.

### Separate opt-in: disposable Open pairs

This **acts**, unlike the offline commands. Development controls only, not a study.
Use only with separate authorization for this entire fixed series, in a new private
local directory (non-root owner, mode 0700, one writer, durable storage, only the
trusted offline installation's `node_modules` from above). Use a clean environment.
Requires Linux with trusted system Node, bubblewrap at `/usr/bin/bwrap`, user
namespaces and `/usr/lib/chromium/chromium`. Chromium's own sandbox is disabled
**inside** the disposable namespace. Never use live inputs or substitute targets.

```bash
node node_modules/test-capabilities/examples/demo/pairs.mjs correction --authorize-disposable-series --json
```

One invocation reserves `pairs/` exclusively. Before 1, after 1, before 2, after 2:
new loopback-only namespace and empty tmpfs profile per slot, no host page or port,
only embedded HTML on a fresh blank page. The revision is the reproducible Git root
commit of that fixture's `index.html`, **not** the installed package revision. Check the
artifact SHA-256, rendered DOM digest before instrumentation, reset, target and
starting boxes in each `.start`. From 800×600, Panel hidden and Hint visible, at most
one trusted primary click on Open at (40,25) per slot. Wait 100 ms after dispatch;
12 s per browser and 5 s per offline comparison. Capture and target listeners must
agree on delivery. Check box state against layout and window errors against runtime
exceptions. No pixel, later-event, persistence or general correctness claim.

The collector passes producer pins directly to offline contrast. Keep stderr private
and separate: one JSON pin per reconciled observation, in order (file, side, runId,
sha256). Protect the original stream independently of the files. Never reconstruct
it from a report. A partial stream is not a completed series. Only fresh inputs:
no exploration, replay, file selection or recovery. Random button IDs (round suffix)
and timings are recorded but excluded; semantic anchors are exact. No majority vote.
Other separately authorized controls are `suppression` (look for a still-hidden panel),
`incidental` (ID variation), `self` (A/A), `disagreement` (deliberately ID-sensitive)
and `missing` (disabled; no dispatch there). Names are not evidence.

Read `pairs/summary.txt` and [report](schemas/testcapabilities.pairs.v1.schema.json)
`pairs/report.json` from the same act. Omitting the last switch selects human output
instead. Match every slot's witness and direct observations to the cited contrast rows.
Exit 0 means the samples repeated, even if broken. Exit 1 includes refusal, missing
delivery and disagreement. Stop on any uncertainty, including incomplete output.
Preserve the lock, intent records, originals and independent pins. Never retry a series.
No output authenticates itself or authorizes another action.

## Capability Contract

**Effective targets.** A URL `--target` replaces only `targets.web`. It needs an enabled `surf`
or `bombadil` agent or effective quantum (simulation only; still need an enabled sensor).
Other nonempty overrides replace `targets.cli`. `cli-tester` still needs its CLI; web-only does
not. `--quick` disables quantum and prediction, not other sensors or mutations. Prefer a reviewed
config. For direct overrides match preflight to the same effective request. Doctor has no
`--quick` switch; use a config with the intended settings instead.

**Mutation is separate work.** `surf plan` reads a form and writes a private artifact; `surf apply`
even without submit can fill. `surf flow --file FILE` uses an owned tab and bound loopback CDP;
it may already act before stopping at a submit. Not a preview. Acts require approved
`mutation.allowOrigins` and durable receipts. Submit additionally requires `--submit` with
`--confirm-plan` or `--confirm-flow` and the matching content token; require the declared
postcondition, never submit twice. Surf `assert`, `compare`, `replay` are unsupported.

For selector proposals only, use `heal --dir ./tests --dry-run` on approved inputs. Optional
`--proposal-output` and `--verification-output` write artifacts; applicability in memory is not
a passing test. **Omitting `--dry-run` selects apply.** Only a separately authorized write with
an external restore checkpoint (`--checkpoint-ref`), reviewed proposals (`--proposal-input`),
matching root and receipts belongs there. Never force a review-required or frame repair.

**Bombadil is an external tool requirement**, never bundled. Prefer a trusted explicit
`TEST_CAPABILITIES_BOMBADIL_BIN`. Only clean exact `bombadil 0.5.0` and `bombadil 0.8.1`
`--version` replies (exit 0, empty stderr); no retry with another syntax. These are adapter
command shapes, not standalone instructions: bypassing the wrapper bypasses its safeguards.

| Dialect | Browser | Experimental terminal |
|---|---|---|
| 0.5.0 | `bombadil test` or `test-external`; fresh same-origin JSONL trace with supported violation and matching exit for a finding | `bombadil terminal test -- COMMAND ARGS…`; attempt only |
| 0.8.1 | `bombadil browser test` or `browser test-external`; `--time-limit` at least 1s, `--exit-on-violation` | `bombadil terminal test … -- COMMAND ARGS…`; matching typed terminal trace required |

With 0.8.1 omit `output_path` for a fresh private binary trace; `trace --json FILE` must decode
an action after initial state on exit 0 or a matching final violation on exit 2. A short-lived
process may see no action. Both fuzzers mutate: isolated controlled targets, separate permission,
durable receipts and for web an allowlisted origin. `terminal.command` wins over literal
`targets.cli`; use `terminal.args` separately. No browser origin check protects a terminal.
Output or an applied receipt alone is not target proof. Neither fuzzer supplies a coverage
denominator; a fuzzer alone cannot verify a run (test exit 1).


### Implemented today

| Surface | Status | Notes |
|---------|--------|-------|
| `challenge` command | Implemented | Offline assertions over pinned witnesses only, not a suite score |
| `contrast` command | Implemented | Offline contrast of pinned observations only, not a correctness judgement |
| `witness` command | Implemented | Offline inspection or pinned verification of one opt-in browser observation, not behavioral proof |
| `explain` command | Implemented | Read a pinned file or the private opt-in project result without running checks or consulting receipts |
| `capabilities` command | Implemented | Static command, flag and sensor catalog; no runtime probes or run envelope |
| `doctor` command | Implemented | Offline witness preflight with `--for contrast`; otherwise package and environment diagnostics; optional surf CLI/Bombadil-compatible runtimes warn when absent instead of failing; a found surf CLI is probed for version, mechanisms and `surf doctor` socket/manifest state |
| `init` command | Implemented | Generates a minimal valid `test-capabilities.yaml` for the zero-external-dependency `cli-tester` path and refuses overwrites without `--force` |
| `demo` command | Implemented | Built-in zero-external-dependency functional demo for the polished `cli-smoke-observation` use case |
| `test` command | Implemented | Reads `--config` once per invocation and applies `--target` and `--quick` before classifying and running the enabled agents. A URL overrides only `targets.web` and needs an enabled `bombadil`/`surf` agent or active quantum simulation. Other targets override `targets.cli`. |
| `bombadil` orchestrator agent | Implemented | Runs a bounded Bombadil exploration budget against `targets.web`; resolves the binary through explicit env, a built source checkout, repo-local parked fallback, or `PATH` |
| `terminal-fuzzer` orchestrator agent | Implemented | Experimental bounded wrapper for `bombadil terminal test -- <command> [args...]`; emits `observation.v1` runtime evidence for the resolved CLI/terminal command and fails closed on missing Bombadil or target command |
| `surf` orchestrator agent | Implemented | Runs the supported `surf explore` operation against `targets.web`; resolves the surf CLI from `TEST_CAPABILITIES_SURF_BIN`, `PATH`, or `~/.local/bin/surf`, then reports graded user-flow coverage from verified browser-state/DOM probes |
| `cli-tester` orchestrator agent | Implemented | Executes `<targets.cli> --help` as a capability-backed smoke |
| `surf explore` | Implemented | Opens an owned surf tab, gates it with `wait.ready` typed states, runs explicit browser-state/DOM probes, optionally follows same-origin links through `extract` with `--depth 1..3`, and fails closed unless the seed page verifies browser-state evidence |
| a11y snapshot observation channel | Implemented | An optional, read-only second observation channel on the tab a surf run already owns: `surf explore --a11y-snapshot[=required]` or `agents.<name>.observation.a11ySnapshot`. Chromium's own accessibility tree (`Accessibility.getFullAXTree` over the loopback CDP endpoint, out-of-process frames through their own sessions, shadow DOM included) is rendered as structure and written as `a11y-snapshot.v1` under `receipts.dir/<runId>/` at 0600; the envelope carries the sha256 digest, the `{role, name}` refs map, the role counts and `semanticCoverage`. `openA11yLiveView` gives `evaluateA11yAssertion` a reader for `visible`, `text` and `attr`. Off by default; a non-loopback or unreachable endpoint, an ambiguous tab or an empty tree is a typed refusal. Chosen by a measured series against surf's own tree (`docs/project/2026-09-26-a11y-producer-switch.md`) |
| frame root cause | Implemented | `surf explore --ready-selector <css>` (or `agents.<name>.readySelector` on a surf agent in a `test` run) puts a selector into the readiness gate, and a selector the gate cannot reach gets one read-only `surf frame.diagnose` in the same owned tab. The page's frames become typed topology and the answer is a determination - `excluded`, `confirmed`, `suspected`, `undetermined`, `unavailable` - carried on the probe and the finding. Confirmation can use a unique reachable `--frame-hint` or, without a hint, a successful `--frame-probe` with one hit and all candidates answering; it is the only value that files `frame_boundary`, and everything short of `excluded` is reported as `browser_coverage_gap`, a limit of the sensor rather than a fault of the target. The healer refuses a confirmed boundary with the `frame.switch` the repair needs, and caveats a suspected one into review |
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

## Changes in 0.5.0

What an existing 0.4.x setup has to change:

| If you | You now get | The fix |
|---|---|---|
| rely on a suite whose only sensor is `bombadil` or `terminal-fuzzer` | `unverified` and exit 1: output and exit 0 show an attempt, not a result | add a `cli-tester` or `surf` agent |
| use a Bombadil other than 0.5.0 or 0.8.1 | a refusal before the target is touched | install one of the two |
| name a missing or invalid file with `--config` in `surf plan`, `apply` or `flow` | `config_not_found` or `config_invalid`; earlier the defaults applied silently | correct the path or the file |
| match the text of validation errors | other wording (zod 4) | match `code` and the field path |
| combine the exported schemas with your own zod 3 schemas | type or runtime errors | move to zod 4 |
| expand many keys through YAML `<<` merges | `config_invalid` past a cost of 256 per file | write the keys out |

New are `capabilities`, `inspect`, `plan`, `explain`, `witness`, `contrast` and `challenge`, all described above.
Nothing was removed. Release notes: `docs/releases/2026-12-27-v0.5.0-github-release.md` (checkout only).

## Changes in 0.4.0 (checkout history, not npm verification)

The 0.4.0 line removes surface before any quality floor is measured, then adds the kernel objects from the 2026-09-07 surf-learnings plan. Removed at 0.4.0 (each with its replacement):

| Removed | Replacement |
|---|---|
| `SurfClient` and `SurfFlowBuilder` (library exports) and the `SurfConfig`/`SurfSnapshot`/`SurfElement`/`SurfActionResult`/`NetworkRequest`/`SurfExtract*`/`SurfReadiness*`/`SurfWaitReadyOptions`/`SurfFrameDiagnosis` types | the kernel `Session` interface with `SurfSession` (`open`, `gate`, `step`, `evaluate`, `observe`, `close`; one owned tab, closed in `finally`), exported from the package root - see `docs/api/api-surf.md`. The CLI path `test-capabilities surf explore` and `executeCliOperation({ command: 'surf', action: 'explore' }, { url })` are the same step list over that session. |
| `createNexus`, `NexusOrchestrator`, `NexusConfig`, the default export | `createTestCapabilities`, `TestCapabilitiesOrchestrator`, `TestCapabilitiesConfig` |
| `command-runner` internals and `scripts/test-agent-browser.sh` | none (dead code; the script launched its own Chrome against the owned-browser rule) |

Also in this line: the config schema lives in `src/core/config.ts` and is exported from the package root under the same names; `heal` derives `appliedCount` from proven writes and refuses to re-apply a healed selector as a prefix; the runtime import cycle that broke deep imports of `dist/core/operations/dispatch.js` is gone; `quantum` and the prediction engine are marked parked (see below).

The complete v0.3.0-to-v0.4.0 source scope also includes frame-aware CDP actions, open-shadow
paths, bounded receipted `surf flow`, interruption/parser hardening and context no-replay.
Historical checkout record: `docs/releases/2026-10-03-v0.4.0-github-release.md`.

### Current local safety contract (not a release claim)

For low-level `CdpActions.evaluate`, arbitrary scripts no longer retry after context loss;
only an explicitly pure read may opt in using the third argument `"read_only"`, independently
of execution world. This is recovery intent, not purity enforcement or mutation authorization.
Source/fixture and package checks do not establish live crash-canary or speed acceptance.

Mutating a page is a prepared act, not a call. `surf plan` writes what an operator reviews and `surf apply` carries out that artifact and nothing else: values are set through the field's own input, never through a form-level button; the submit clicks one pre-identified control, never Enter; the origin has to be named in `mutation.allowOrigins`, which no flag and no environment variable can add to; the approval token binds to the plan's content, so an edited plan is refused; and every act is preceded by a receipt on disk, so a submit whose effect was never observed is `unknown` and the plan can never be submitted again.

The browser surface is a scope, not an object with authority. Every surf command carries a static effect class the caller cannot override; the run acts only in a tab it created (`owned_tab_required` otherwise); page-side `js` has no class until the caller declares one, and a `read_only` claim is checked against a denylist before any process starts (`read_only_violation`); a read-only attempt whose own evidence shows the page moved forfeits its retry budget (`read_only_violation_observed`); and a browser step whose process reported nothing is `unknown` behind a receipt, never a target fault.

An exit code is no longer a verdict. Every sensor step carries a typed `ResultOutcome` with a basis, and the run composes them into `TestResult.determination { value, basis, reason }` next to `passed` (which is now `determination.value === "verified"`). The values are `verified`, `failed`, `unverified` and `indeterminate`; exit codes stay 0/1, with `unverified` and `indeterminate` mapping to 1 (operator decision D3), and `docs/api/errors.md` carries the mapping. `test --json` exposes `summary.determination`, `result.outcomes`, `runId` and `effect`; `surf explore --json` gains `probes[].outcome`, `probes[].frameRootCause` and `pages[].observations`. Every field is additive.

Failures are typed. A framework error carries a registered code: text mode prints `<message> [code]` on stderr, `--json` prints `{"error": {code, message, details}}` on stdout and exits 1, and a mutation refusal lists the receipts that blocked it in `details.receipts` if available. A printed recovery option is not authority to use it.

### What an existing 0.3.x setup has to change

| If you | You now get | The fix |
|---|---|---|
| import `SurfClient`, `SurfFlowBuilder`, `createNexus`, `NexusOrchestrator`, `NexusConfig` or the default export | a module resolution error: the names are gone from the package root | `Session`/`SurfSession` for the browser (`docs/api/api-surf.md`), `createTestCapabilities` and `TestCapabilitiesOrchestrator` for the rest; `docs/api/exports.generated.md` is the full list the package exports |
| run a CLI target that exits 0 and prints nothing | `empty_result` with basis `no_evidence`, `determination: unverified` and exit 1 - a silent command is not a pass | declare the shape: `agents.<name>.expect.output: empty` (with `empty_marker`/`payload`/`error_envelope` as needed), which records who declared it, or make the target print its evidence |
| run a `bombadil` agent against an unlisted web origin | `mutation_origin_not_allowed` before anything is spawned | name the origin in `mutation.allowOrigins` in the config; there is no flag and no environment variable that adds one |
| run a mutating agent with `receipts.dir` inside `$TMPDIR`, a CI job workspace or a disposable worktree | `mutation_receipts_ephemeral`: an interlock that vanishes with the workspace is not an interlock | point `receipts.dir` at a durable directory, or accept it explicitly with `receipts.ephemeral: true` (recorded in every receipt written under it) |
| interrupt a mutating run | the next run for that step refuses with `mutation_replay_refused` and names the in-doubt receipt | stop and preserve the lock for independent operator inspection; `doctor` reports the in-doubt count and the store it found |
| use `quantum` or the prediction API as a testing capability | the same output as before, now marked parked everywhere it is documented | nothing to change; they contact no target and never influence a verdict (operator decision D1) |
| parse `test --json` | the same envelope with additive fields | nothing; read the determination and classified outcomes, not just `passed` |
| use low-level `CdpActions.evaluate` and depend on automatic context retry | two-argument calls still work, but a lost arbitrary-script result is not replayed in either world | pass `"read_only"` as the third argument only for an actual pure read; keep mutating work inside the kernel receipt/approval boundary |

## Checkout only

In the matching source revision (not the tarball): start with
`docs/adoption/minimal-cli-smoke-walkthrough.md` or `docs/api/getting-started.md`.
Use `docs/LLM-TESTING-GUIDE.md` and `prompts/web-tester.md` for delegation,
`docs/api/cli.md` and `docs/api/api-reference.md` for details,
`docs/project/product-posture.md` and `governance/capability-passport.json` for scope.
These are maintainer commands for trusted isolated environments, not package instructions.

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

# Testing
npm test                  # Run node contract tests
npm run test:property     # fast-check invariant lane for config, route selection, and orchestrator behavior
npm run test:behavior     # cucumber-backed CLI workflow scenarios mapped to docs/examples
npm run test:ci-targeted  # CI-targeted smoke tests
npm run capability:drill -- --surf-mode shim  # Repo-local drill without a live browser
npm run root-cause:corpus        # Dogfood calibrated root-cause diagnosis invariants
npm run runtime-diagnostic:corpus # Dogfood calibrated diagnosis through real cli-tester subprocesses
npm run bombadil:smoke           # Richer Bombadil regression smoke against a deterministic local fixture

# Docs discovery
npm run docs:list            # List relevant docs for a task
npm run docs:list:workspace  # Workspace-wide doc scan
```

## Capability drill

Choose the deterministic shim explicitly, not auto-detection on a live machine.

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
# Force the deterministic shim path
bash ./scripts/capability-drill.sh --surf-mode shim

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

## Checkout structure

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
├── external/          # Parked checkout fallback, not packed
├── flows/             # Test flow definitions
├── ontology/          # Generated test artifacts
├── policy/            # Stack lane, security policies
├── prompts/           # LLM testing prompts
├── src/               # TEST-CAPABILITIES framework source
│   ├── core/          # Orchestrator
│   ├── healing/       # Self-healing
│   ├── types/         # Shared types
│   ├── prediction/    # Prediction engine
│   └── quantum/       # Quantum simulator
├── scripts/           # CI, quality gates, tooling
└── tests/             # Test files
```
