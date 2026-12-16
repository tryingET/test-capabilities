---
summary: "Read-only v1 contrast of independently pinned historical browser observations."
read_when:
  - "You need to compare two or more verified witnesses without executing a target"
  - "You need to interpret contrast outcomes, mixed effects, gaps or refusal codes"
type: "reference"
---

# What changed in these observations?

Use the [packed command](../../README.md#compare-pinned-observations-offline) with a
trusted local inbox of [v1 witnesses](witness.md). Only use separately authorized,
already recorded, independently reset observations. Do not retry for contrast. Do not
infer that this checkout describes any published package.

`contrast --before FILE --after FILE --before-run-id UUID --before-sha256 HEX --after-run-id UUID --after-sha256 HEX [--json]`

Supply each side's three flags 1–8 times. The nth file on a side binds to the nth run ID
and nth file digest on that side. Sides need not have equal numbers. All files undergo
witness verification with independent pins; inspection alone never suffices. No automatic
pin discovery, saved-result input, commands, config, sidecars, network or history. Keep
pins, files and reports private. Hashes of labels can be guessed. Preserve originals,
receipts and locks, stop on uncertainty and consult the operator. No report authorizes action.

## Can I compare these records?

Replace `contrast` in the invocation above with `doctor --for contrast` or `plan --for contrast`. Both return the same
[preflight report](../../schemas/testcapabilities.contrast-readiness.v1.schema.json)
except for `command`. No project directory, config, target, tool probe, receipt scan,
replay, plan digest or behavioral result. The examples in the README use synthetic
filenames; work only with trusted, private local evidence. The report itself includes
sensitive run IDs and file digests.

- Files alone: inspection can explain gaps, but `independent_pins_required` blocks
  readiness. Never use inspected IDs or hashes as pins. A partial set or disagreement
  fails closed without falling back to inspection. `internally_consistent` checks
  format and binding, not authenticity. `matched_supplied` cannot tell who supplied
  the pins or whether they were obtained independently.
- `blocked` (exit 1): read `blockers[].code`, `side` (null if not localized) and
  `action`. A syntax or read failure stops the check with null evidence. Otherwise
  inspect `checks` and each record's `action`, `reach` and `missing` entries. The
  same incompatibilities yield a valid `INCOMPARABLE` report in actual contrast.
  Preserve originals and outstanding locks. An unobserved click may have had effects;
  stop on uncertainty, never retry or supersede.
- `ready` (exit 0): supplied pins match and all recorded comparability checks pass.
  Additional reset samples and companion anchors are optional to include, but every
  declared observation counts. `samples: single` limits repeatability; a larger set
  need not be stable or independently reset. No companion means no evidence about
  other boxes. This preflight does not compare the effects, even for repeats that
  disagree. Independently check scope and provenance. No permission is granted.

Contrast always reopens the inputs with the original independent pins. A previous
`ready` cannot make changed bytes acceptable or substitute for the decision below.

## Decision order

1. Invalid input: exit 1, no comparison, even if some files verified. In JSON, the CLI
   error envelope carries `error.code` (`contrast_usage` for syntax or cardinality, or
   the [witness reader code](witness.md#read-and-interpret) for a failed read) and
   `error.details` with `schemaVersion`, `kind: refusal`, `side` (or null), `effect`,
   `authorization`, null `evidence`, `limits` and `nextStep`. Exit 0 means only that a
   [v1 report](../../schemas/testcapabilities.contrast.v1.schema.json) was produced.
2. Any incompatible check gives `INCOMPARABLE`, no inferred dimension rows. Inspect all
   reasons and original samples, not just the first gap. Require delivered clicks on the
   same exact button hash, same ordered anchor hashes, preconditions digest, browser
   version, initial frame (including viewport) and pre-click exception/rejection counts.
   A matching declared button hash does not establish that either button existed or
   received a click. Check `action` and each witness's `reach` separately. Unobserved
   delivery cannot exclude effects. V1 fixes the stimulus and sensor definitions. Require complete observations: e.g. no
   changed viewport or absent/ambiguous/unavailable box. Missing does not mean hidden.
   Require distinct run IDs and reset IDs throughout, consistent run/digest references
   (including declared reproduction origins), and one revision + artifact pair per side.
   Origins are not dereferenced. Distinct IDs do not prove independent resets. Independently
   check identities, declarations, agreed timing, fixture isolation and sensor adequacy.
3. Among complete matched samples, disagreement **within** a build is `UNSTABLE`, even
   across sides when the builds match. No cherry-picking, majority vote or direction.
   Unstable rows identify disagreements; `withheld` marks other between-build differences
   for which a directional conclusion is withheld. A single sample cannot test stability.
4. Otherwise, at least one changed row gives `DIFFERENT`; all unchanged gives
   `NO_DIFFERENCE_SEEN`. Neither establishes correctness or equivalence. There is no
   check of the implementation, desired values, suite status, causality or other effects.

## How to cite both sides

`evidence.before` and `evidence.after` sort by lower-case run ID then file SHA-256.
`checks[].locators` and each dimension's `startPointer` and `endPointer` are JSON Pointers
relative to **every** original witness (also embedded as `witness`). Cite side, run ID,
file digest and pointer. Values follow that same evidence order on each side. For example,
compare `/sample/before/effects/0` and `/sample/after/effects/0` for both runs; repeat
for index 1 if declared. A requested hidden-to-visible transition can coincide with a
companion visible-to-hidden transition. Check both, even if both suites exited 1.

Rows cover requested then ordered companion box visibility, window errors and unhandled
rejections (separate before/after counts, **not** cumulative), button visibility and
enabled state. Check `/sample/errors/afterClick` and `/sample/errors/rejectionsAfter`
alongside every expected transition. A lower count without a reveal leaves the requested
box hidden; zero cannot exclude caught or suppressed errors. Delivery is not handler
success. These are bounded light-DOM observations, not pixel, content or persistence tests.

Within rows, exact values only. Incidental DOM IDs, implementation text and suite exits
are outside v1. No stripping numeric suffixes or masking IDs from semantic labels. Timing,
run metadata and file digests are retained as evidence, not scored as behavior.
