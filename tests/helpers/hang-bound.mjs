// The deadline of a spawnSync child whose speed is not the subject. It only turns a hang into a
// failure that names the test: well past any start-up on a starved host, and far enough below the
// runner's own bound (--test-timeout=300000 in scripts/with-test-tmpdir.mjs) that one hang does
// not use up the file: on Node 22 that bound ends the whole file without naming the test. It
// never decides that something was fast enough (AK11343).
export const HANG_BOUND_MS = 120_000;

/** A product budget no run reaches: a process that ends at all did not wait for it. */
export const UNREACHABLE_BUDGET_MS = 3_600_000;
