---
summary: "js-yaml 4.1.0 and 4.3.3 to 5.6.1 in semantic-code-intelligence and test-capabilities: what changed, what was kept, what was checked."
read_when:
  - "You touch how test-capabilities or semantic-code-intelligence reads YAML."
  - "You land, revert or repeat the js-yaml 5 move."
type: "project"
---

# Dependency update dossier: js-yaml 4 to 5.6.1

- Run `20261227-js-yaml-5.6.1`, task AK11966, 27.12.2026. Status: ready for operator review, nothing landed.
- Commits, in both repositories under `refs/dep-runs/20261227-js-yaml-5.6.1/work`:
  - semantic-code-intelligence `7d9bdb48` (lockfile host) and `d51a00ac` (the move)
  - test-capabilities `839807d` (the move)
- Film: `~/Videos/Abhaengigkeiten/20261227-js-yaml-5.6.1/film.mp4`, script `film.json` beside this file.
- Everything of the new version was installed, built and tested in the VM, nothing on the host.

## Inventory

| Repository | Before | After | Also gone |
|---|---|---|---|
| semantic-code-intelligence | 4.1.0 (`bun.lock`) | 5.6.1 | `@types/js-yaml` 4.0.9 |
| test-capabilities | 4.3.3 (`package-lock.json`) | 5.6.1 | `src/types/js-yaml.d.ts` |

The only other package that moves is `argparse`, to 3.0.5, a dependency of js-yaml. Not moved:
`vscode-client/package-lock.json` in semantic-code-intelligence holds js-yaml 4.1.0 once and 3.14.1 twice, all three
development-only and pulled in by mocha, eslint and others.

## Changelog digest

340 commits lie between 4.1.0 and 5.6.1 (19.12.2026). Read: the changelog of every release, the 4-to-5 migration guide,
the safety, schema and tag pages, and the loader source.

| Change | For us | Class |
|---|---|---|
| No default export | 10 files import by name now | adapt |
| `<<` ("as above") is an ordinary key unless the schema has `mergeTag`; nothing reports it | no tracked file of ours uses it, but both tools accept it in a user's file: both loaders name the tag; a test in each repository | adapt |
| `load` throws on an empty file or one with only comments | both loaders use `loadAll` and refuse a second document | adapt |
| `0b11`, `+0x1F` are text; since 4.2 or 4.3 also `300_000` | both loaders keep every number form their old version read | adapt |
| A further line of a `[ ]`, `{ }` or quoted value must stand deeper than its key or list item | kept as it is upstream, documented; test-capabilities names the line and the way out | adapt |
| A date is text; `!!binary`, `!!set` and a list or mapping as a key are refused; `-.5` and `+.5` are numbers | documented; no tracked file uses them | ignore |
| Own types | the type package and the hand-written types go | adopt |
| Five published weaknesses of 4.1.0, three of them high | closed in semantic-code-intelligence; 4.3.3 had none of them | adopt |
| `parseEvents` gives the position of every value | proposal below | later |
| `maxAliases` | proposal below; alias bombs are refused in under 0.2 s today | later |

The five: GHSA-mh29-5h37-fv8m, GHSA-h67p-54hq-rp68 (moderate), GHSA-52cp-r559-cp3m, GHSA-5p4m-2wfm-xmqj,
GHSA-2883-xcg3-v3hh (high).

## Security

- `npm audit signatures`: all 6 packages of the comparison install have registry signatures, js-yaml 5.6.1 and argparse
  3.0.5 also have provenance.
- js-yaml entries in `bun audit`, semantic-code-intelligence: 5 before, 0 after. Its other 38 entries are unchanged and not part of this run.
- `depviz` does not read `bun.lock`: its comparison of semantic-code-intelligence shows no difference and proves nothing.

## Old against new

- 212.250 different spellings of a value through the old and the new loader of each repository.
  - test-capabilities, against 4.3.3: 28.677 were numbers, 0 of them lost.
  - semantic-code-intelligence, against 4.1.0: 38.847 were numbers. 293 are text now; all of them were "not a number" or infinite.
    A few odd spellings such as `0_x1F` were text and are numbers now.
- 38 YAML files (all tracked ones of both repositories and one of ak-cockpit) through both loaders: 37 give the same value, 1 is refused,
  `config/grafana/provisioning/datasources.yml`, which only Grafana reads.
- Red controls: without the merge tag, without the number tags, or with the plain `load`, a test fails.
- Rollback: `git revert` of the move commit gives back exactly the old tree.

## Checks in the VM

| Repository | Version | Checks | Result |
|---|---|---|---|
| semantic-code-intelligence | 4.1.0 | 9 gates, Bun 1.3.12 | pass, 1504 tests |
| semantic-code-intelligence `d51a00ac` | 5.6.1 | the same 9 gates | pass, 1505 of 1505 tests pass |
| test-capabilities | 4.3.3 | `release:check`, Node 22 | pass, 1374 of 1375, 1 skipped |
| test-capabilities `839807d` | 5.6.1 | `release:check`, Node 22.24.0 | pass, 1376 of 1377 tests pass, the same 1 skipped |
| test-capabilities `839807d` | 5.6.1 | `release:check`, Node 26.15.1 | pass, 1376 of 1377 tests pass, the same 1 skipped |

The 9 gates: portable CI script, typecheck, lint, command surface, public surface, runtime config, production candidate,
alpha MVP, test suite. The skipped test needs a Convex endpoint.
`release:check` ran with `NODE_OPTIONS=--max-old-space-size=6144`, before and after; without it the old version already failed in the VM.

## Reviews

Two independent reviewers read the diffs. Both said "fix first". Found and repaired: number forms such as `300_000` were
silently text. Measured with that repair taken out: `cache.ttlMs: 900_000` gives the default of 300 seconds without a
word, with it 900 seconds. Numbers such as `0b11` were text in both tools. Also repaired: the message for a wrong indentation blamed brackets
only; errors in flow files gave no advice. A second look at the repaired version found nothing that must be fixed.

## Obstacles

`bun.lock` named the mirror registry.npmmirror.com for 201 packages. It redirects to a host the VM refuses, and the
install hung. Solved: the entries name registry.npmjs.org, every integrity hash is the same, own commit `7d9bdb48`.
`vscode-client/package-lock.json` still names the mirror.

Two hosts were allowed for this VM beyond the list: `registry.npmmirror.com`, withdrawn again, and
`tuf-repo-cdn.sigstore.dev`, which `npm audit signatures` needs for the provenance check.

## Not checked

- An installed release of either tool, and the VS Code extension.
- Grafana with its own file `config/grafana/provisioning/datasources.yml`: js-yaml 5 refuses it, our tools never read it.
- The GitHub CI, because nothing is pushed.
- The AK part of the truth gate, because the VM has no AK: `npm run truth:gate:local` in test-capabilities.

## Requested operator actions

- [ ] Land the commits on the local `main` of both repositories
- [ ] Push both repositories

## Follow-ups

1. test-capabilities: name file and line of a wrong value. Today only a broken file gets a line; a wrong value gets its
   name. `parseEvents` in js-yaml 5 gives the position of each value.
2. semantic-code-intelligence: `vscode-client/package-lock.json`, mirror host and old development packages.
3. `maxAliases` as a second limit beside the one of 256 merged keys.
