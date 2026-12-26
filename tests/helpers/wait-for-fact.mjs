// Wait for a fact another party establishes: a peer socket that closes, a page that answers, a
// server that sees a request. The cap counts turns of this process's event loop, never elapsed
// time: a starved host makes each turn longer, and the peer's events are still delivered between
// turns. The cap only detects a miss (a fact that never comes takes at least a minute to fail);
// it never decides that something was fast enough (AK11343).
const realSetTimeout = globalThis.setTimeout; // captured at import, before any test freezes it
const TURN_MS = 5;
const TURNS = 12_000;

/** Resolves with whether `fact()` held; assert on the result or on the fact itself. */
export async function waitForFact(fact) {
  for (let turn = 0; turn < TURNS && !fact(); turn += 1) {
    await new Promise((resolve) => realSetTimeout(resolve, TURN_MS));
  }
  return Boolean(fact());
}
