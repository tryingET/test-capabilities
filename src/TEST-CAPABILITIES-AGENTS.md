---
summary: "Agent-facing entrypoint and routing guide for TEST-CAPABILITIES commands and docs."
read_when:
  - "You are handling this repo through an agent workflow"
  - "You need a quick command/doc routing surface for common user intents"
type: "reference"
---

# Route an agent request

Use the [README](../README.md) of this exact local revision or tarball, not a registry
version assumption. This checkout-only index points to the [agent guide](../docs/LLM-TESTING-GUIDE.md).
The packed README includes CLI and web examples without source access.

1. Start static: `capabilities --json`, action help, `inspect . --json` for authorized local hints.
2. With tool-probe permission, `doctor --for test --config FILE --json`. Require ready preflight.
3. Read `plan --config FILE --json`. Never turn a plan, receipt or exit code into proof or permission.
4. Only with authorization run the exact candidate once. `test-capabilities test --config <file>`
   is direct execution, not a preview. Web plans have no candidate: see the separate
   [web brief](../prompts/web-tester.md). Overrides and `--quick` don't isolate a sensor.
5. Choose storage before execution. For `--capture --json` keep original bytes and independent
   pins. Use `explain` offline. Stop on unknown outcomes, preserving locks. Never retry or supersede.

`surf flow` may already act before stopping at submit. Standalone `assert`, `compare` and `replay`
are unsupported. Bombadil fuzzers mutate; terminal is experimental. Quantum and prediction
are parked. For proposals only use `heal --dir ./tests --dry-run`. Omitting `--dry-run` selects
apply. No automatic writes: require separate authorization and an external checkpoint.

## Documentation map

| Task | Read this |
|------|-----------|
| Exact CLI behavior | `../docs/api/cli.md` |
| Programmatic API | `../docs/api/api-reference.md` |
| Session browser API | `../docs/api/api-surf.md` |
| Self-healing APIs | `../docs/api/api-healing.md` |
| Prediction engine API | `../docs/api/api-prediction.md` |
| Quantum APIs | `../docs/api/api-quantum.md` |
| Runtime-accurate examples | `../docs/api/examples.md` |
| Integration patterns | `../docs/api/patterns.md` |
| Error handling | `../docs/api/errors.md` |
| Config contract | `../docs/api/config.md` |
| Type definitions | `../docs/api/types.md` |
| Product/runtime overview | `../README.md` |
