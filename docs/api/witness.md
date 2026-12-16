---
summary: "Produce, transfer and read a private v1 browser witness without target access by readers."
read_when:
  - "You need to record one disposable browser click or inspect its scoped evidence offline"
  - "You need to interpret witness gaps, bindings or refusals"
type: "reference"
---

# One browser observation, not a verdict

Use the [packed example](../../examples/demo/witness.mjs) and [setup](../../README.md#hand-off-one-disposable-browser-observation).
This is a new, explicit opt-in. No existing command exports a witness. Do not feed saved
results, browser recordings or CLI output to this producer. Do not use real accounts,
private data or arbitrary pages. Never send input unless separately authorized. Do not
retry on error, disconnection, missing observations or uncertain outcome.

## Producer boundary

`beginBrowserWitness(request: BrowserWitnessRequest)` in the package root performs no
file or target I/O. It generates a UUIDv4 and an `expression` for evaluation by the caller
once, via `page.evaluateHandle`, in one fresh, fully loaded top-level `about:blank`
Chromium fixture. Isolate the browser and disable network access externally. Use a
trusted fixture with no other automation, event interception, frames or shadow trees.
The producer does not discover a target, authorize or send a click, wait for stability,
export files or register history. Dispose of the handle and entire fixture even on failure.

1. Supply `declared` from the owner. Use a full lowercase Git revision and SHA-256 of
   the exact artifact bytes. Agree on a deterministic preconditions document (reset,
   viewport, timing and input recipe); hash the exact same bytes on each machine.
   Supply a unique reset UUID, four-part browser version and `origin`. A fresh run is
   distinct from a new reproduction of a named run and file digest. Never reuse a reset,
   re-label an old file as fresh or infer independence from different UUIDs alone.
2. Select `button` by exact native button `aria-label`, `requested` plus zero to four
   distinct ordered `companions` by exact `data-witness`. Use public ASCII labels only:
   1–64 letters, digits, spaces, `_` or `-`, starting with a letter and ending with an
   alphanumeric. Maximum 256 candidates per selector. No CSS input or fuzzy fallback.
   Tokens enter the page expression; the witness retains only their UTF-8 SHA-256 hashes.
   Hashes are guessable; even the metadata, timing and observations can be sensitive.
3. Evaluate the handle's `ready` field. If false, do **not** act. Otherwise an authorized
   caller may send one primary mouse click and wait its declared interval. Window capture
   checks a trusted unmodified detail-1 mouse click passing through the same still-unique
   button with unchanged initial snapshot. `delivered` means that observation only, not
   default activation, handler success or causation. `mismatch`, `multiple` and
   `not_observed` do not establish reach; even no observed click cannot exclude effects.
4. Return the handle's `finish()` string to the original run's single-use `finish(text)`.
   Keep the whole operation under 30 seconds; bound waits in the caller too. Use
   `bytes` verbatim, not parsed and reprinted. Only if expressly requested, create a new
   private file exclusively in a trusted directory. Protect and transmit `pins.runId` and
   `pins.sha256` independently of the bytes. Do not save raw traces, labels or errors.

## Read and interpret

```bash
test-capabilities witness inspect sample.json --json
test-capabilities witness verify sample.json --run-id "${run_id:?}" --sha256 "${sha256:?}"
```

Use a trusted local inbox. Supply one regular, single-link file in the current directory
on a filesystem supporting no-follow opens; no directory, symlink, URI, stdin, config,
receipt, sidecar or lookup. Leaf name: ASCII alphanumeric then up to 119 alphanumeric,
`_`, `-` or `.` characters. Maximum 16 KiB. No writes by readers. [Wire shape](../../schemas/testcapabilities.witness.v1.schema.json)
plus runtime checks: canonical UTF-8 JSON with no trailing newline, `sample.scopeDigest`
over `scope`, and `contentDigest` over the entire document except itself, both using
`canonicalDigest` (JCS, `sha256:` plus lowercase hex). The separate file pin is bare
lowercase SHA-256 of **all** bytes. Unsupported versions and inconsistent records fail.

Inspection checks internal consistency. Anyone can recompute hashes. Verification also
checks both supplied pins; never use values from the same file or report as trust anchors.
Validate the pin source, observer, revision, artifact and recipe independently. The report
cannot authenticate them. A compromised fixture or producer can fabricate a consistent file.
Wall clocks, origin and browser version are not trusted. Both modes are historical only.

Exit 0 returns a human summary or a [v1 JSON report](../../schemas/testcapabilities.witness-report.v1.schema.json),
even for gaps and exceptions. `references` are JSON Pointers relative to the embedded
`witness`, never external paths. Read both `sample.before` and `sample.after`:

- Light DOM `visible` requires Chromium `checkVisibility` with opacity, CSS visibility and
  auto content visibility checks plus a nonempty bounding box intersecting the viewport.
  This is not pixel, stacking, accessibility or text evidence. `enabled` checks `:disabled`.
  Requested state is index 0; companions follow in declared order. No other effects sampled.
- `sample.errors` counts trusted window error and unhandled rejection events before and
  after the first observed click through the end of sampling. No click means before only.
  No messages, stack traces or payloads. Zero does not exclude caught, suppressed, delayed
  or out-of-scope errors. `null` is unavailable, not zero.
- Check `missing`, `reach`, timestamps, elapsed and click milliseconds. Absent, ambiguous
  and unavailable states are **not** hidden. A gap is not a negative finding. Matching pins,
  visibility, lack of exceptions or exit status never prove behavior or grant permission.

Exit 1 refuses the read. `--json` uses the CLI error envelope with `error.code` and
versioned `error.details`: `witness_usage` (syntax or pins), `witness_file` (unsafe,
unreadable, unstable or out of bounds), `witness_schema` (wrong document/version),
`witness_invalid` (malformed or noncanonical), `witness_integrity` (inconsistent fields or
bindings), `witness_identity` (pin mismatch). The library refuses bad requests and samples
with `witness_scope` and `witness_sample`; browser evaluation errors can also terminate
collection. Preserve originals, stop and refer uncertainty to the operator. No automatic
repair, comparison or replay.

For maintainers only, `bash scripts/witness-browser-proof.sh` explicitly opts into a
local disposable packed proof (Linux, scratch `TMPDIR` outside checkout, cached offline
npm dependencies, Bubblewrap, system Node and Chromium). It is not part of a reader.
