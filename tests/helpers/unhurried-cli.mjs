import { UNREACHABLE_BUDGET_MS } from "./hang-bound.mjs";

// Node options for a CLI child whose subject is not a budget. The frozen clock of
// frozen-budgets.mjs cannot reach a child process; this preload can. The product's budgets are
// `setTimeout` calls of a second or more (spawn-step.ts), and here they never expire: a fake that
// a stalled host starts minutes late is waited for, not killed and reported as in doubt
// (AK11850). A hang still fails, by the caller's HANG_BOUND_MS or the runner's bound. The
// budgets' values, and that they are enforced, are pinned in-process on the frozen clock.
// Never use it where a budget has to expire: the 1000 ms kill grace would not end either.
const source = `const set = globalThis.setTimeout;
globalThis.setTimeout = Object.assign(
  (fn, ms, ...rest) => set(fn, ms >= 1000 ? ${UNREACHABLE_BUDGET_MS} : ms, ...rest),
  { [Symbol.for("nodejs.util.promisify.custom")]: set[Symbol.for("nodejs.util.promisify.custom")] },
);`;

const url = `data:text/javascript,${encodeURIComponent(source)}`;

/** Put before the script: `spawnSync(process.execPath, [...UNHURRIED_CLI, bin, ...args])`. */
export const UNHURRIED_CLI = ["--import", url];

/** For a script that starts the CLI itself: the value of its NODE_OPTIONS. */
export const UNHURRIED_NODE_OPTIONS = `--import=${url}`;
