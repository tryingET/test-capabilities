// Budgets of helper processes are plain global setTimeout calls in src/core/spawn-step.ts. A test
// that runs the product in its own process freezes that clock: a starved host can then delay a
// fake helper for any length of time without expiring its budget, and a watchdog test expires a
// budget by advancing the clock by exactly that budget. Date.now(), AbortSignal.timeout, child
// I/O and the runner's --test-timeout stay real. Runs in a child process (the CLI under
// spawnSync) are out of reach. Rule: never sleep, retry or lengthen a budget instead (AK11249).
// It also serves the CDP close deadline, the same kind of timer in src/core/cdp-close.ts.
// An in-process fake shares this clock: its own timers freeze too.
import assert from "node:assert/strict";

const realSetTimeout = globalThis.setTimeout; // captured at import, before any test freezes it
const turn = (ms) => new Promise((resolve) => realSetTimeout(resolve, ms));

function watch(run) {
  let settled = false;
  const mark = () => {
    settled = true;
  };
  run.then(mark, mark);
  return () => settled;
}

/** Call once per test, before the fixture registers its own cleanup. Tests in a file run serially. */
export function freezeBudgets(t) {
  const timers = t.mock.timers;
  timers.enable({ apis: ["setTimeout"] }); // node:test restores it when the test ends
  // A test that ends with a run still pending (failed assertion, runner bound) must not leave a
  // helper alive: expire what is armed. First the budget, then the SIGKILL grace it arms.
  t.after(() => {
    timers.runAll();
    timers.runAll();
  });
  return {
    /** Advances the frozen clock, e.g. by the 1000 ms SIGKILL grace after an ignored SIGTERM. */
    tick: (ms) => timers.tick(ms),
    /** Waits for a fact a helper wrote, never for a duration, while `run` is still pending. */
    async until(fact, run) {
      const settled = watch(run);
      while (!fact()) {
        assert.equal(settled(), false, "the run settled before the awaited fact");
        await turn(5);
      }
    },
    /** Expires one budget: pending one millisecond short of it, fired by the last millisecond. */
    async expire(run, budgetMs) {
      const settled = watch(run);
      timers.tick(budgetMs - 1);
      await turn(20); // under load this can only pass falsely, never fail falsely
      assert.equal(settled(), false, `the run settled before its ${budgetMs} ms budget`);
      timers.tick(1); // the 0 ms kill deferral of spawn-step.ts runs inside this tick
    },
  };
}
