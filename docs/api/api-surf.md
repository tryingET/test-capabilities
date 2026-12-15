---
summary: "Browser surface reference for local main: the kernel Session interface and its surf implementation (owned tab, readiness gate, declared steps, read-only observers), the static surf command effect map, the js denylist, the seams the submit gate and the frame diagnosis fill, and the supported `surf explore` CLI path."
read_when:
  - "You are driving a browser from this framework and need the Session contract, the effect map or the js denylist"
  - "You are looking for SurfClient and need to know what replaced it and why"
  - "You need to know which surf commands a session may run, and which it refuses"
type: "reference"
---

# Browser surface (surf-cli)

> Checkout reference, not a feature inventory of published npm 0.4.0. See the [README](../../README.md) for the packed setup and isolated browser requirements.

**Status at 0.4.0 (checkout migration history).** `SurfClient` and `SurfFlowBuilder` are no longer exported from the package root and the internal `src/integrations/surf-client.ts` is deleted (operator decision D2; architecture adjudication claim 36). The class carried ambient browser authority into every consumer - anything holding it could click anything on any page - and its `parseSnapshot`/flow helpers were never live-verified. The public browser surface is now the kernel `Session` interface (`src/core/browser-session.ts`) with the surf implementation `SurfSession` (`src/core/surf-session.ts`), both exported from the package root. The last version of the deleted class is commit `30b0cbb`; nothing in this document describes it.

The runtime is the upstream nicobailon/surf-cli CLI (`surf`, recommend v2.20.0 or later; v2.18.0 needed the `feat/site-independent-mechanisms` branch for readiness, `extract` and `frame.diagnose`). Resolution uses `TEST_CAPABILITIES_SURF_BIN`, `surf` on `PATH`, or `~/.local/bin/surf`, and the retired `surf-go` fork env vars fail closed. Only commands with explicit adapter mappings (checked against `surf <command> --help`) are routed with verified flags; unmapped verbs and unverified flags fail closed. A non-zero exit raises a `SurfCommandError` carrying the surf error `code` (from the `--json` error object or the `[code]` suffix), `message` and `details`; a JSON-bearing command whose output is warning-prefixed is parsed by extracting the JSON payload, and non-JSON where structured data is required fails clearly instead of being accepted and silently ignored.

Probe `--help-full` first and `--version` only when needed. Mechanisms, not a version floor, decide compatibility. The page observation path is `test-capabilities surf explore`, including bounded `--depth 1..3` same-origin exploration with graded probe coverage. Explore is itself a step list over a `Session`, so the CLI and a library consumer are governed by the same rules.

---

## The scope

```typescript
import { SurfSession, createRunContext, SESSION_LIFECYCLE_EFFECT } from 'test-capabilities';

const context = createRunContext({
  operationId: 'surf.explore',
  effect: SESSION_LIFECYCLE_EFFECT,
});

// Only in an authorized isolated fixture environment.
const session = new SurfSession({ context, url: 'http://127.0.0.1:4173/' });
try {
  const { tab } = await session.open();          // tab.new; the run now owns tab.id
  const { readiness } = await session.gate();    // wait.ready; a page that never settles is refused
  const title = await session.evaluate(
    'document.title',
    { effect: 'read_only', reason: 'reads the page title' },
  );
  await session.runObservers();
} finally {
  await session.close();                         // observer teardown, then tab.close
}
```

A session is an owned scope over unowned state: one tab this run created, gated once, read through declared steps, observed by registered read-only observers, and closed whatever happened. It holds no authority the caller can borrow - the caller names a command and reads the reply, and the session decides the class, the tab and the budget.

| member | what it does |
|---|---|
| `open()` | `tab.new <url>`; the run owns the tab it returns. A second `open` is refused. |
| `gate({ timeoutMs?, selector? })` | one `wait.ready`; a state other than `ready` raises `SessionReadinessRefusal` carrying surf's own `page_*` code. `selector` waits for a visible element, which is also the run's first way to *fail* to reach one |
| `step(browserStep)` | one declared step against the owned tab, through the run's mutation ledger |
| `evaluate(code, declaration, options?)` | page-side script; the declaration is required and a `read_only` claim is denylist-checked |
| `observe(name, observer)` | register a read-only observation to run after the steps |
| `runObservers()` | run them in registration order; an optional failure is `unavailable`, a required one fails the run |
| `observations()` / `notes()` | what the observers reported, and lifecycle notes (a tab that would not close) |
| `close()` | observer teardown in reverse order, then `tab.close`; idempotent, and never throws |
| `explainUnreachable(selector, { frameHint?, failure? })` | why an element could not be reached: one read-only `frame.diagnose` in the owned tab, cached per page visit, answered as a determination. It never throws for a diagnosis that failed |
| `plan()` / `apply()` | read form / return a restricted runner, respectively, after readiness; see Forms below |

A session opens one tab once. A second open or a step, diagnosis or observer registration after close is `unsupported_surf_action`.

### Owned tabs only

A run reads and acts only in a tab it created. The session points every step at that tab itself, so a caller cannot address another one: a step that names a different `--tab-id`, a step that runs before `open()`, and a command whose argv mapping carries no `--tab-id` at all are refused with `owned_tab_required` rather than run against whichever tab the browser has in front. `tab.list` is exempt because it addresses no tab. The browser lifecycle verbs (`tab.new`, `tab.close`, `tab.switch`, `window.*`, `frame.switch`, `frame.main`) belong to the session, so `step()` refuses them too: `open()` and `close()` are the only ways in.

---

## The effect map

Every surf command carries a static class (`Adapter.effects`, `surfEffect(command)`), and the map decides - not the caller. A declaration that contradicts a classified command is refused with `effect_declaration_invalid`.

| class | commands |
|---|---|
| `read_only` | `read`, `page.*`, `wait`, `wait.ready`, `wait.element`, `screenshot`, `tab.list`, `network*`, `console`, `cookie.list`, `frame.list`, `frame.diagnose`, `extract`, `scroll.*`, `emulate.*` |
| `mutating` / `browser_session` | `tab.new`, `tab.close`, `tab.switch`, `window.new`, `window.close`, `window.switch`, `frame.switch`, `frame.main` |
| `mutating` / `target` | `click`, `type`, `key`, `select`, `do`, `go`, `navigate`, `back`, `forward`, `reload`, `tab.reload` |
| `unclassified` | `js`, and any verb the map does not know |

The run's own tab lifecycle is `browser_session` scope and the session declares it `read_only` (`SESSION_LIFECYCLE_EFFECT`): it changes the browser the run brought with it, never the target, and the session reverses it in `finally`. That is why a read-only explore writes no mutation receipt for opening its tab. A `mutating`/`target` step is a different matter: its origin must be in `mutation.allowOrigins`, it is attempted exactly once, and a receipt is on disk and fsynced before the attempt.

---

## `js` has no class

Only the composer of a script knows whether `document.title` is read or assigned, so `js` carries no class and `evaluate` refuses an undeclared script with `effect_unclassified`. A `read_only` claim is additionally checked against a static denylist before any process exists; a hit refuses with `read_only_violation` and names what it saw.

| signal | what it means |
|---|---|
| `location_assignment` | assigns to `location` or one of its properties: the page navigates |
| `cookie_assignment` | assigns to `document.cookie` |
| `document_assignment` | assigns to any other `document` property (`document.title`, `document.body`, ...) |
| `field_assignment` | assigns to a field's `.value` or `.checked` |
| `form_submit` | `.submit(` |
| `element_click` | `.click(` |
| `dispatch_event` | `dispatchEvent(` |
| `fetch` | `fetch(` |
| `xhr` | `XMLHttpRequest` |
| `storage` | `localStorage`, `sessionStorage`, `indexedDB` |
| `history` | the history API |

The list is a fence, not a proof: it does not parse JavaScript and it will refuse an honest read-only script that merely mentions a listed name. **The remedy for a false positive is to declare the step `mutating` - which costs one attempt and one receipt - never to weaken the list.** `findJsMutationSignals(code)` is exported so a consumer can check a script before declaring it. The same check applies to the `--code` script of an `extract`, which is why upstream `--retry` is only ever forwarded for a script that passed it.

---

## Budgets, revocation and unknown outcomes

- A read-only step may be attempted up to three times; the default is one. `surf explore`'s links probe declares two and passes `--retry 1` upstream, so the retry budget is the framework's, appears in the ledger's attempt log and is revocable. An upstream `attempts` the run did not ask for leaves the probe unverified.
- **Revocation.** A read-only attempt whose own evidence shows the target moved forfeits the rest of its budget and fails with `read_only_violation_observed`. In explore, the signal is a probe answering from a URL outside the set the page was gated on. Observation cannot prevent the first attempt; it prevents the repeat, and the repeat is the failure this rule exists for.
- A mutating step is attempted exactly once. `maxAttempts`/`retryOn` on one is `mutation_retry_refused`.
- A step whose process reported nothing - a budget kill, a signal, a tab that navigated away mid-command - is `unknown`, never `failed`. The receipt records it and refuses the next run for that key while in doubt. Preserve the lock and stop for independent operator inspection. Never submit twice. The key is derived from the page, not from the tab id, so the interlock survives a rerun that gets a different tab.

---

## Readiness, extraction and frame diagnosis

These need the `wait.ready` and `extract` mechanisms; `test-capabilities doctor` reports whether the resolved build has them, and a session refuses to open without them.

```typescript
const { readiness } = await session.gate({ timeoutMs: 20000 });
// { state: 'ready', evidence: [...], href, title, readyState, polls, waited }
```

`gate()` accepts only `ready`. surf reports `empty` when a page rendered its own "no results" state, which it can only know from an `--empty-text` marker the caller passed; the explore step list passes none, so an `empty` here is an undeclared emptiness and the page is refused rather than probed. Every other state raises `SessionReadinessRefusal`, which carries surf's own code (`page_login`, `page_challenge`, `page_not_found`, `page_error`, `page_timeout`), the typed `readiness` and the classified outcome, so a page that refused the framework and a runtime that never ran never render identically.

```typescript
const rows = await session.step({
  id: 'links',
  command: 'extract',
  args: ['--code', 'return { rows: [...document.querySelectorAll("a[href]")].map((a) => ({ href: a.href })) }', '--allow-empty'],
  intent: 'read the same-origin links',
  expect: { output: 'empty', declaredBy: 'author:example' },
  maxAttempts: 2,
  read: (reply) => JSON.parse(reply.stdout).rows,
});
```

`extract` stays read-only. Zero rows are a refusal (`empty_result`) unless the caller declares the emptiness - either through surf's `--allow-empty`/`--empty-text` or through the framework's `expect.output: "empty"`, which also records *who* declared it.

### `explainUnreachable`: topology is evidence, determination is the gate

```typescript
const rootCause = await session.explainUnreachable('#play', {
  frameHint: 'urlPrefix=https://www.youtube.com/embed/',
});
// rootCause.determination -> { value: 'confirmed', basis: 'evidence', candidates: [...], reason }
```

One read-only `surf frame.diagnose` runs in the tab the session already owns and is cached for
the page visit (the topology of a page does not change between two steps on it; the
determination is recomputed per call, because two steps carry different selectors and hints).
The three inventories surf returns - DOM iframes, extension frames with content-script
reachability, the CDP frame tree - become typed per-frame tags:

| tag | rule |
|---|---|
| `out_of_process_frame` | `crossOrigin`, no CDP frame, an extension frame answers |
| `cross_origin_frame` | `crossOrigin` and present in this tab's CDP tree |
| `shadow_hosted_frame` | `shadowHost` is set (an open shadow root) |
| `nested_frame` | an extension frame below another frame, with no `<iframe>` of its own on the page |
| `hidden_frame` | `zeroSize`, a box of at most 1x1, or blank with no `src` and no real box; excluded from the candidates and kept as evidence |

Every rule reads a structural field. surf's warnings are quoted verbatim as evidence and are
never parsed for a decision. The gate over that evidence is one closed determination:
`excluded` (no candidate frame at all), `confirmed` (the `frameHint` resolves to exactly one
candidate whose content script answers, or a no-hint positive probe confirms it), `suspected` (candidates exist and nothing links the
failing selector to any of them), `undetermined` (the inventory disagrees with itself, the page
moved between the failure and the diagnosis, or the hint resolves to zero, several, or an
unreachable frame) and `unavailable` (no diagnosis). **The presence of a frame is never
evidence that this selector targeted it**: most real pages carry an embed, a consent frame or an
ad. Without a hint, `surf explore --ready-selector CSS --frame-probe` can confirm a single
hit only if every candidate answered. It switches frames in the owned tab, then restores the
main frame. No hit is not exclusion. A non-excluded frame is a sensor coverage gap.

The raw inventory is written to `<receipts.dir>/<runId>/frame-diagnosis-*.json` at mode 0600;
the typed field keeps at most ten candidates with `src` abbreviated to 160 characters. The
diagnosis writes no receipt: it reads the page and changes nothing.

---

## Forms: `plan` and `apply`

`session.plan(request)` reads a form and returns the reviewable artifact (`surf plan` writes it 0600); `session.apply({plan, mode})` returns the runner that may carry it out. The runner is the whole surface an apply run has on a browser:

| method | emits | addressable set |
|---|---|---|
| `fingerprint()` | one read-only `js` | none |
| `setValue(fieldId)` | `type <v> --into <sel>`, `select <sel> <v>`, or `click --selector <sel>` on a checkbox | the plan's `fields[].resolved_selector`, named by **field id** |
| `readBack(fieldId)` | one read-only `js` | the same |
| `observe()` | one read-only `js` | none |
| `clickSubmit()` | `click --selector <submit.control.selector>` | exists only on a submit-mode runner built from a plan whose control is `identified`; consumes itself |
| `close()` | `tab.close` | the owned tab |

There is no `click(selector)`, no `type(..., {submit})`, no `press`, no `key`, no `do` and no coordinate click. A `forbidden_controls[]` selector is not expressible as an argument to any method, which is why the "Set bid" class of accident cannot be written in this path, and `canSubmit(runner)` is how a caller finds out whether the one click exists at all. Every call carries `--no-screenshot`: the surf build otherwise saves a picture of the page - values included - to `/tmp` after each of these verbs.

The gate itself is not in the runner. `mutation.allowOrigins` (operator config) decides which origins may be acted on, the plan's `approval_token` binds an approval to reviewed content, and the mutation ledger writes a receipt before the click and refuses a second submit of the same plan. See `docs/api/cli.md` for the two commands and `docs/api/errors.md` for the sixteen refusals.

---

## File flow and boundaries

[`surf flow --file FILE`](cli.md#test-capabilities-surf-flow) is the framework's own validated
workflow over bound loopback CDP. Not a preview: it can act before a submit stop. Acts need
approved origins and durable receipts. Submission needs `--submit` and `--confirm-flow`
with the matching content token. Require the observed postcondition; stop on uncertainty.
Only the flow step `assert` is supported, not standalone `surf assert`, `compare` or `replay`.

- Screenshots, semantic locators, device emulation, network reads, console and cookie reads are mapped in the adapter (`translateSurfArgs`) and reachable through `step()` only where the mapping carries `--tab-id`; the rest are refused under the owned-tab rule rather than run untargeted. `type`, `select` and `click` carry it since slice S7, which is what lets the submit gate act in the tab the run created.
- Unrelated upstream surf workflows and AI query passthroughs (`chatgpt` and friends) are a library-level passthrough to surf's own commands, not a core-owned, schema-validated contract in this repo. They use the operator's browser logins, no test path drives them, and no session verb exposes them.
