---
summary: "Which bounded assertions distinguish these pinned browser observations?"
read_when:
  - "You want a data-only challenge spec for historical browser witnesses"
  - "An exception disappeared and you still need to check a visible transition or a regression"
type: "reference"
---

# Challenge a check, not a build

Use the [packed command](../../README.md#which-assertions-would-catch-the-change)
in a private, trusted directory of original [browser witnesses](witness.md).
`challenge SPEC --against FILE --candidate FILE [--json]` reads local files only.
Repeat `--against` or `--candidate` to include additional existing observations.
No capture, target, configuration lookup, report chaining, code input or authorization.
Use a separate, trusted source for the intended action and pins. Never derive them
from the files being tested. Keep labels, pins and reports private: hashes are guessable.

## Write checks.json

[Spec v1](../../schemas/testcapabilities.challenge-spec.v1.schema.json) is one JSON
object. This is a layout, not usable pins; replace every uppercase value with the
corresponding independently supplied value **before** use. No substitution by the CLI.

```json
{
  "schemaVersion": "testcapabilities.challenge-spec.v1",
  "before": [{"runId": "LEFT_UUID", "sha256": "LEFT_FILE_HASH"}],
  "candidate": [{"runId": "RIGHT_UUID", "sha256": "RIGHT_FILE_HASH"}],
  "button": "BUTTON_LABEL_HASH",
  "anchors": ["REQUESTED_HASH", "COMPANION_HASH"],
  "assertions": ["page_loaded", "no_exceptions", "requested_reveal", "companion_1_visible"]
}
```

- Each side: 1–8 pins in that side's file argument order. Lowercase v4 UUID, SHA-256
  of the **entire file** as 64 lowercase hex digits. Unequal side lengths are fine.
- `button`: SHA-256 of exact UTF-8 aria-label bytes, e.g. Open. `anchors`: 1–5
  distinct hashes of exact data-witness values, requested first (e.g. Panel), then
  companions (e.g. Hint). Supply the complete intended order, not observed positions.
- `assertions`: one or more distinct IDs below. No arbitrary strings, expressions,
  nested tests, extra keys, duplicate keys or JSON escapes. Ordinary JSON spacing is OK.
- Each input including the spec: nonempty, at most 16 KiB, stable regular file with
  one link, no symlinks. Use an ASCII alphanumeric first character and up to 119 more
  alphanumerics, dots, underscores or hyphens. No paths or URLs.

## Interpret each row

| ID | Local pass condition |
|---|---|
| `page_loaded` | Initial button box visible. Weak proxy only, not navigation or click delivery. |
| `no_exceptions` | Delivered click and zero sampled window exceptions and rejections in both phases. |
| `requested_reveal` | Delivered click and first anchor hidden before, visible after. Already visible fails. |
| `companion_1_visible` through `companion_4_visible` | Corresponding declared companion visible at both samples around a delivered click. |

A missing observation is unavailable, not hidden. Unconfirmed delivery withholds the
click-dependent checks. A different button or anchor list makes every local check for
that witness unavailable. A side reports one status only with unanimous samples,
otherwise unavailable. Local readings survive even when comparison must stop.

[Report v1](../../schemas/testcapabilities.challenge.v1.schema.json) includes the
spec and its byte digest, and the complete [contrast](contrast.md). Resolve each
sample's JSON pointers in the original witness with its run ID and file SHA-256.
Text indexes start at zero in `contrast.evidence.before` and `.after` (candidate),
in evidence order, not necessarily argument order. Inspect the requested transition,
companions and exception counts even if not selected; these rows always appear.

`scopeMatches: false` overrides even a comparable underlying contrast. `INCOMPARABLE`
or `UNSTABLE` withholds **all** directions and power. Otherwise `fail_to_pass` and
`pass_to_fail` both distinguish (the latter flags a possible regression), `both_pass`
and `both_fail` are ineffective on these observations. Counts include each selected ID
once, even when unavailable, and exclude unselected diagnostics. No weighting by
repetitions, aggregate fix verdict, detection probability or inference of equivalence.
Box visibility does not establish pixels, occlusion, cause, or current behavior.

Exit 0 means a report, even when comparison was withheld. Exit 1 refuses without
evidence: `challenge_usage` (arguments or pin count), `challenge_file` (spec file),
`challenge_spec` (unsupported data), or the underlying `witness_*` verification code.
Check `error.code` and `error.details.side` in JSON. Stop on uncertainty. Preserve
originals, locks, receipts and independent pins for the operator; never retry.
