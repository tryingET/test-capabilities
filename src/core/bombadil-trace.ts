import type { Stats } from "node:fs";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

// Evidence-bearing fields of v0.5.0's bombadil-schema TraceEntry. This is a deliberately
// narrow reader, not dialect negotiation. Neither a log line nor a nonempty file is a page.
const counter = z.number().int().nonnegative();
const time = counter.safe(); // epoch microseconds
const text = z.string().trim().min(1);
const snapshots = z.array(z.object({ index: counter, time, name: z.string().nullable() }));
const falsified = z.object({ False: z.object({ time, condition: text, snapshots }) }).strict();
const violation = z.union([
  falsified,
  z
    .object({
      Always: z.object({
        violation: falsified,
        subformula: z.record(z.string(), z.unknown()),
        start: time,
        end: time.nullable(),
        time,
      }),
    })
    .strict(),
]);
export const page = z.object({
  timestamp: time,
  url: text,
  hash_previous: counter.nullable(),
  hash_current: counter.nullable(),
  action: z.union([z.null(), text, z.record(z.string(), z.unknown())]),
  screenshot: text,
  snapshots,
  violations: z.array(z.object({ name: text, violation })),
  resources: z.object({
    js_heap_used: counter,
    js_heap_total: counter,
    dom_nodes: counter.positive(),
    documents: counter.positive(),
    js_event_listeners: counter,
    layout_objects: counter,
    timestamp: z.number().finite(),
    thread_time: z.number().finite(),
    task_duration: z.number().finite(),
    script_duration: z.number().finite(),
  }),
});

type Observation = "clean" | "violation";

function observedTrace(data: Buffer, origin: string, startedAt: number): Observation | undefined {
  const target = new URL(origin);
  if (target.protocol !== "https:" && target.protocol !== "http:") return;
  const end = (Date.now() + 1) * 1000;
  const current = (us: number) => us >= startedAt * 1000 && us < end;
  let previous = startedAt * 1000;
  let observed: Observation | undefined;
  // The writer appends. Reject a mixed, stale or partial trace rather than cherry-picking
  // one convenient row. With --exit-on-violation a violation must be the final observation.
  for (const line of new TextDecoder("utf-8", { fatal: true }).decode(data).trimEnd().split("\n")) {
    const row = page.parse(JSON.parse(line));
    if (
      observed === "violation" ||
      row.timestamp < previous ||
      row.timestamp >= end ||
      new URL(row.url).origin !== target.origin ||
      row.violations.some(({ violation: reason }) =>
        "False" in reason
          ? !current(reason.False.time)
          : !current(reason.Always.time) || !current(reason.Always.violation.False.time),
      )
    )
      return;
    previous = row.timestamp;
    observed = row.violations.length ? "violation" : "clean";
  }
  return observed;
}

export interface TraceEvidence {
  checkbox?: {
    traceSha256: string;
    checkedStates: number;
    firstToggle: [boolean, string];
    violation: "checkboxMatchesReady" | null;
  };

  traceSummary?: { states: number; actions: number; violations: number };
  tracePath?: string;
  /** Fresh bytes count towards the attempt receipt even if their contents prove nothing. */
  traceBytes?: number;
  observed?: Observation;
}

const MAX_TRACE_BYTES = 8 * 1024 * 1024;

function traceFile(location: string): string {
  // Legacy Bombadil announces a directory. Some runners announce the file itself.
  return lstatSync(location).isDirectory() ? path.join(location, "trace.jsonl") : location;
}

// A configured output can survive a previous invocation. Even within filesystem clock
// slack, an untouched file must not settle an otherwise silent step as applied.
export function priorTrace(location?: string): Stats | undefined {
  if (!location) return;
  try {
    return lstatSync(traceFile(location));
  } catch {
    return;
  }
}

export function traceEvidence(
  location: string | undefined,
  startedAt: number,
  origin: string,
  prior?: Stats,
): TraceEvidence {
  if (!location) return {};
  const result: TraceEvidence = { tracePath: location };
  try {
    const file = traceFile(location);
    if (!lstatSync(file).isFile()) return result;
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.mtimeMs + 1000 < startedAt) return result;
      if (
        prior &&
        prior.ino === stat.ino &&
        prior.size === stat.size &&
        prior.mtimeMs === stat.mtimeMs &&
        prior.ctimeMs === stat.ctimeMs
      )
        return result;
      result.tracePath = file;
      result.traceBytes = stat.size;
      if (stat.size > 0 && stat.size <= MAX_TRACE_BYTES) {
        const data = Buffer.alloc(stat.size);
        if (readSync(fd, data) === stat.size && fstatSync(fd).size === stat.size) {
          result.observed = observedTrace(data, origin, startedAt);
        }
      }
    } finally {
      closeSync(fd);
    }
  } catch {
    // Missing, unreadable or malformed artifacts are not target evidence.
  }
  return result;
}
