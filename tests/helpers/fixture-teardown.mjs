// Teardown that a bound on a test cannot skip (AK11337). node:test ends a test at its bound
// without settling the body, so teardown behind the body's `finally` alone runs late, under a
// later test, or never. A fixture registers here; its teardown then runs once when the test ends,
// also when a bound ended it, and restores the runtime environment only while the fixture still
// owns it. (On Node 22 the runner bound ends the whole file; no hook runs then.)
// Import from node:test files only: the import registers a file-level afterEach hook. That hook
// also runs after each subtest, so do not run subtests while a fixture is open.
import process from "node:process";
import { afterEach } from "node:test";
import { RUNTIME_ENV_KEYS } from "./fake-surf.mjs";

const pending = new Set();
afterEach(async () => {
  let failure;
  for (const teardown of [...pending].reverse()) {
    try {
      await teardown();
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
});

/**
 * Points the product at one fixture's fakes. `release` lists the steps that free the fixture's
 * own resources; none may wait on the test body. Returns the teardown, safe to call again.
 * Nested fixtures are torn down inner first.
 */
export function ownFixture({ surfBin, cdpEndpoint, release }) {
  const previous = Object.fromEntries(RUNTIME_ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.TEST_CAPABILITIES_SURF_BIN = surfBin;
  process.env.TEST_CAPABILITIES_CDP_ENDPOINT = cdpEndpoint;
  delete process.env.TEST_CAPABILITIES_SURF_GO_BIN;
  delete process.env.TEST_CAPABILITIES_SURF_GO_REPO;
  let torn;
  const teardown = () => {
    torn ??= (async () => {
      pending.delete(teardown);
      // only while this fixture still owns the environment: never undo a later fixture's values
      if (process.env.TEST_CAPABILITIES_SURF_BIN === surfBin) {
        for (const key of RUNTIME_ENV_KEYS) {
          if (previous[key] === undefined) delete process.env[key];
          else process.env[key] = previous[key];
        }
      }
      let failure;
      for (const step of release) {
        try {
          await step();
        } catch (error) {
          failure ??= { error };
        }
      }
      if (failure) throw failure.error;
    })();
    return torn;
  };
  pending.add(teardown);
  return teardown;
}
