---
summary: "Checkout-only Bombadil 0.8.1 checkbox proof, not a shipped CLI replay capability."
read_when:
  - "You need to distinguish the local Bombadil fixture's trace evidence from general replay support."
type: "how-to"
---

# Reproduce the checkbox regression

This checkout-only experiment exercises the product's Bombadil adapter, not the
published CLI. It needs the repo's build dependencies, Linux x86-64, `bwrap`
with unprivileged user namespaces, Chromium at `/usr/lib/chromium/chromium`,
the system CA bundle, and an external Bombadil **0.8.1** executable (SHA-256
`5a776ff47bf7408dda3878abd13b8e7757bdf05ec3a7249fcb95b9764181023f`).
From the repository root, with `BOMBADIL` set to its absolute path:

```sh
npm run build
TEST_CAPABILITIES_BOMBADIL_BIN="$BOMBADIL" bash scripts/bombadil-checkbox-proof.sh
```

The launcher checks the binary before use. It runs only in a disposable,
loopback-only namespace with a read-only fixture and a fresh home per attempt.
There is no unsandboxed fallback. The in-memory fault freezes `#confirm-output`
at `Ready: false` while `#confirm-box` still toggles. The server then restores
the unmodified `site/index.html` bytes at the same URL.

| Phase | Input | Required first toggle | Expected exit |
| --- | --- | --- | --- |
| Fault | 1 s exploration | checked, `Ready: false`, `checkboxMatchesReady` | 2 |
| Fault replay | fault trace | same named violation and values | 2 |
| Restored replay | same fault trace | checked, `Ready: true`, no violation | 0 |
| Fresh | 1 s exploration | checked, `Ready: true`, no violation | 0 |

Every phase must start unchecked with `Ready: false`. All later observations
must match the toggles; an empty run or an unrelated failure cannot pass. The
JSON receipt records SHA-256 digests, counts and first-toggle values. Trace
bytes and profiles disappear with the namespace. This checks one property of
this fixture, not coverage, general replay support or an adoption decision.
