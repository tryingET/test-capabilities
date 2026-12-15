---
summary: "Plan one local CLI smoke, refuse a missing executable, then explain an authorized run."
read_when:
  - "You want the shortest concrete first run for test-capabilities"
  - "You need a copy-adaptable CLI smoke example before adding optional runtimes"
type: "tutorial"
---

# Minimal CLI smoke walkthrough

Can this particular `node` print usage? This tests one executable, not your project. Use
Node.js 22+ on Linux. Follow [Start here](../../README.md#start-here-packed-or-checkout) to set
`tc` to the trusted local build or corresponding tarball in a fresh private directory. This is
checkout documentation, **not** a claim about npm 0.4.0. No browser or fuzzer is needed.

## 1. Select the smoke

```bash
"$tc" capabilities --json
"$tc" test --help
```

Find `cli-tester`. Discovery tells you that the smoke passes `--help`, not that the binary is
safe. `inspect . --json` can suggest candidates in a local project; don't run what it finds.
Use a known executable on a trusted PATH. With permission to create a file:

```bash
"$tc" init --output cli.yaml --target node
```

Inspect `cli.yaml`: only `cli-tester`, target `node`. Stop on collision. `init --target node
--print` is a preview, not a way to select an existing config for execution.

## 2. Know when to stop

Try a deliberately absent target **only in preflight**:

```bash
"$tc" doctor --for test --config cli.yaml --json --target ./absent
```

Expect exit 1, `preflight.status: blocked`, `cli_not_executable`. Don't run it. Return to the
original request without an override. Package `doctor` and the built-in `demo` cannot answer
this question. With permission for the local dependency checks:

```bash
"$tc" doctor --for test --config cli.yaml --json
"$tc" plan --config cli.yaml --json
```

Require ready `preflight.status` and ready plan `status`. Read all checks, proposed `testEffect`
and arguments. Only `authorization_required` should remain in `stopReasons`; neither `ready`
nor exit 0 grants it. If blocked or unknown, report the reason and stop. No candidate, no run.

## 3. Execute once, only if authorized

Confirm the tool, target, effects and storage separately. Keep the directory, config and
environment unchanged. For this exact `candidate.argv`, set `digest` from its `--expect-plan=`
argument. Compare the four arguments literally; append `--capture` for redacted output. Set
`pins` to a new file path in a separate trusted record store. Don't overwrite either file.

```bash
(umask 077; set -C; "$tc" test --config=cli.yaml --expect-plan="${digest:?}" --json --capture >cli.json 2>"${pins:?}")
```

No `--target` or `--quick`. On mismatch don't drop the check. Exit 1 may still carry evidence.
Keep both streams; missing or partial records mean **stop**, not another test.

## 4. Explain without running the target again

From the trusted stderr record, set `run_id` to `runId` and `sha256` to `sha256` (not `digest`).

```bash
"$tc" explain cli.json --run-id "$run_id" --sha256 "$sha256" --json
```

Expect `historical_only`, matching `saved.runId`, `cli` success with basis `evidence` in
`saved.observed.steps`, and `saved.determination.value: verified`. Report unmeasured web and
API coverage too. The capture omits the target name; keep the approved request separately.
Never treat silence or an explanation exit code as proof. On mismatched pins, interruption,
`effectUnresolved` or an `attempting`/`unknown` receipt, preserve the lock and records for
independent operator inspection. Never retry or supersede. See [capture limits](../api/cli.md#capture-and-recovery).
