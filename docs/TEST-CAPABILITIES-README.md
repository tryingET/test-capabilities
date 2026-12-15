---
summary: "Short product-facing introduction to TEST-CAPABILITIES and its core commands."
read_when:
  - "You need a concise overview of what TEST-CAPABILITIES is"
  - "You are sharing or reviewing the quick introduction surface"
type: "reference"
---

# TEST-CAPABILITIES

Use one small check on a known fixture. The [README](../README.md) is the common
starting point for local main and the tarball packed from it. It includes a CLI smoke,
a blocked preflight, a web recipe and offline explanation. This index and the other docs
are checkout only. Don't infer features in published npm 0.4.0 from local package metadata.

## Choose a path

- **CLI**: generate a CLI-only config. Check it before running even a help command.
- **Web**: use external Surf for an owned page observation. A URL override replaces only
  `targets.web` for an enabled web sensor or effective quantum simulation. Other sensors
  still run, even with `--quick`. `surf plan` reads a form; `surf apply` and `surf flow` can mutate.
- **Fuzzing**: external Bombadil 0.5.0 or 0.8.1 on an isolated authorized fixture only.
  Terminal fuzzing is experimental. Neither fuzzer verifies a suite alone.
- **Selector drift**: start with `heal --dir ./tests --dry-run`. Omitting `--dry-run` selects
  apply. No automatic repair. Writes require separate authorization and an external checkpoint.

Quantum and prediction APIs are parked. **Unsupported surfaces fail clearly**: these include
`api-fuzzer`, autonomous flags, `predict`, `visualize`, `report` and Surf `assert`, `compare` and
`replay`. Check `capabilities --json`. Preflight, plans, receipts and process exits are not
proof or permission. Preserve unknown-state locks and stop; never retry an uncertain act.

## Documentation

| What you want | Where to go |
|---------------|-------------|
| Get started | [api/getting-started.md](api/getting-started.md) |
| See examples | [api/examples.md](api/examples.md) |
| Use the API | [api/api-reference.md](api/api-reference.md) |
| Exact CLI/runtime contract | [api/cli.md](api/cli.md) |
| Configuration | [api/config.md](api/config.md) |
| Error handling | [api/errors.md](api/errors.md) |
| I'm an AI agent | [Agent guide](LLM-TESTING-GUIDE.md) |

---

## License

See [`../LICENSE`](../LICENSE): MIT-style terms with the same restricted-party rider used by the pi-extensions packages.

---

> *The best test is the one whose contract matches reality.*
