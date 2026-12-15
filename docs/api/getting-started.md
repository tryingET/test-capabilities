---
summary: "Choose a target, diagnose prerequisites and follow the packed or checkout walkthrough."
read_when:
  - "You are starting from zero with this framework"
  - "You need the shortest path to a working first run"
type: "guide"
---

# Getting started

Use Linux and Node.js 22+. These checkout docs describe local main and a matching **local**
pack, not a published npm 0.4.0 guarantee. Installed from a tarball? Use its README directly:
it contains both walkthroughs and schema links. The docs, prompts and capability passport are
checkout-only. Neither Surf nor Bombadil nor a browser is bundled.

## Pick one question

| Question | Next step |
|---|---|
| Does the package work? | Run the built-in fixture below. |
| Does one executable return usage? | Follow the [minimal walkthrough](../adoption/minimal-cli-smoke-walkthrough.md). Even `--help` executes code. |
| Can I read this page? | Use the [loopback Surf example](../../README.md#web-reproduce-a-page-observation-instead). |
| Can I test an arbitrary API, predict failures or auto-fix them? | No. `api-fuzzer`, autonomous flags and prediction config refuse. Quantum simulation and the prediction library are parked. |

## Checkout fixture only

In a trusted isolated checkout with permission to install locked dependencies, build and run the fixture:

```bash
npm ci
npm run build
node ./bin/test-capabilities capabilities --json
node ./bin/test-capabilities demo --json
```

The `cli-smoke-observation` demo runs `examples/demo/cli-demo.mjs`. It does not require a surf CLI, Bombadil, network access
or an app. Look for an `observation.v1` for the fixture. Even a passing CLI-only smoke leaves gaps;
for example, in human output:

```text
Coverage: user=unmeasured api=unmeasured edge=100% overall=partial(100%)
Coverage gaps: userFlows, apiEndpoints
```

## Your target is a separate request

1. Set `tc` and change to a fresh private directory as in the [README](../../README.md).
   `test-capabilities init --output cli.yaml --target node` creates a CLI-only config and
   refuses to overwrite existing files by default. Inspect every enabled sensor. `inspect . --json`
   in a local project offers static hints, not permission to run scripts or select a config.
2. With permission to probe installed tools, use `doctor --for test --config FILE --json`,
   not package `doctor`. Stop on `blocked` or `unknown` [preflight](cli.md#test-preflight).
   Read `plan --config FILE --json` for proposed effects, checks and stop reasons. Neither
   diagnoses target behavior. No candidate means no planned run.
3. For ready CLI plans, obtain authorization before passing literal `candidate.argv` with
   the plan check. Choose [capture or retention](cli.md#capture-and-recovery) before execution.
   `explain` reads a historical result, never replays it. Preserve locks and stop on unknown
   outcomes, including interrupted writes. Never retry or supersede an uncertain act.
4. Web plans stay unprobed. Follow the README's separate authorized direct path, not a guessed
   plan digest. Use trusted external surf-cli (recommend 2.20.0+, `wait.ready` and `extract`),
   extension, native host and an isolated browser. `surf explore` reads an owned tab; `surf plan`
   reads a form and writes a file. `surf apply` can fill without submitting; `surf flow --file`
   can act before a submit stop. Neither is a preview. See [act safeguards](cli.md).
   `assert`, `compare` and `replay` are unsupported Surf actions.

A URL override changes only `targets.web`. It needs enabled Surf or Bombadil or effective
quantum simulation; `--quick` disables quantum and prediction, not mutations. For separate
mutating work see the [configuration](config.md) and [CLI](cli.md): Bombadil 0.5.0 `test` vs
0.8.1 `browser test`; experimental `terminal-fuzzer` is not a CLI smoke. Neither fuzzer alone
can verify a run. For selector analysis use `heal --dir ./tests --dry-run`; omission selects
apply. [Healing](api-healing.md) needs separate authorization and a restore checkpoint for writes.
