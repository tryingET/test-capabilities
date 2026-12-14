import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  type Stats,
} from "node:fs";
import { z } from "zod";
import { page, type TraceEvidence } from "./bombadil-trace.js";
import type { RawResult } from "./result-classification.js";

export const MAX_JSON_CHARS = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 64 * 1024 * 1024;

// 0.8.1's decoder can return 0 after reading a prefix. Check the version and sensor,
// walk bounded compressed records and require an explicit end, not just EOF. The
// official reader remains responsible for checksums, decompression and semantics.
function completeFile(fd: number, size: number, kind: number): boolean {
  const header = Buffer.alloc(16);
  function read(offset: number) {
    return readSync(fd, header, 0, 16, offset) === 16;
  }
  if (
    size > MAX_FILE_BYTES ||
    !read(0) ||
    header.toString("latin1", 0, 8) !== "BMBDTRC\0" ||
    header.readUInt16LE(8) !== 1 ||
    header.readUInt16LE(10) !== kind
  )
    return false;
  let offset = 16;
  let expanded = 0;
  for (let n = 0; n < 16384 && read(offset); n++) {
    const tag = header.readUInt32LE(0);
    const bytes = header.readUInt32LE(4);
    offset += 16;
    if (tag === 5) return n > 0 && bytes === 0 && offset === size;
    if (tag !== 6 || bytes < 4 || !read(offset)) return false;
    expanded += header.readUInt32LE(0);
    if (expanded > MAX_FILE_BYTES * 4) return false;
    offset += bytes;
  }
  return false;
}

const uint = z.number().int().safe().nonnegative();
const available = z.array(z.tuple([z.string().min(1), z.number().finite().nonnegative()]));
const webState = z.object({
  cursor: z.never().optional(),
  url: page.shape.url,
  screenshot: page.shape.screenshot,
  resources: page.shape.resources,
  branches: z.array(uint),
  actions_available: available,
});
const terminalState = z.object({
  url: z.never().optional(),
  cursor: z.object({
    position: z.object({ column: uint, row: uint }),
    visible: z.boolean(),
    blinking: z.boolean(),
  }),
  scroll_offset: uint,
  exit_status: z.number().int().nullable(),
  actions_available: available,
});
const point = z.object({ x: z.number().finite(), y: z.number().finite() });
const scroll = z.object({ origin: point, distance: z.number().finite() });
const typing = z.object({ TypeText: z.object({ text: z.string().min(1) }) }).strict();
const webAction = z.union([
  typing,
  z.enum(["Back", "Forward", "Reload", "Wait"]),
  z.object({ Click: z.object({ point }) }).strict(),
  z.object({ PressKey: z.object({ code: uint }) }).strict(),
  z.object({ ScrollUp: scroll }).strict(),
  z.object({ ScrollDown: scroll }).strict(),
]);
const entry = z.object({
  index: uint,
  payload_bytes: uint,
  metadata: z.object({
    timestamp: page.shape.timestamp,
    snapshots: page.shape.snapshots,
    violations: page.shape.violations,
    action: z.unknown(),
    state: z.unknown(),
  }),
});

function observations(
  json: string,
  origin: string | undefined,
  start: number,
  end: number,
): TraceEvidence {
  const target = origin === undefined ? undefined : new URL(origin);
  if (target && !["http:", "https:"].includes(target.protocol)) return {};
  const current = (us: number) => us >= start && us < end;
  let previous = start;
  const summary = { states: 0, actions: 0, violations: 0 };
  for (const line of json.trimEnd().split("\n")) {
    const { index, metadata: row } = entry.parse(JSON.parse(line));
    if (
      index !== summary.states ||
      summary.violations ||
      row.timestamp < previous ||
      !current(row.timestamp)
    )
      return {};
    if (target) {
      if (new URL(webState.parse(row.state).url).origin !== target.origin) return {};
    } else terminalState.parse(row.state);
    if (index === 0) {
      if (row.action !== null) return {};
    } else {
      (target ? webAction : typing).parse(row.action);
      summary.actions++;
    }
    for (const { violation: reason } of row.violations) {
      const failure = "Always" in reason ? reason.Always.violation.False : reason.False;
      if (!current(failure.time) || failure.snapshots.some((s) => !current(s.time))) return {};
      if ("Always" in reason) {
        const { time, start: since, end: until, subformula } = reason.Always;
        if (
          !current(time) ||
          !current(since) ||
          (until !== null && !current(until)) ||
          !Object.keys(subformula).length
        )
          return {};
      }
    }
    if (row.snapshots.some((s) => !current(s.time))) return {};
    summary.violations += row.violations.length;
    summary.states++;
    previous = row.timestamp;
  }
  return {
    traceSummary: summary,
    observed: summary.violations ? "violation" : summary.actions ? "clean" : undefined,
  };
}

function unchanged(before: Stats, after: Stats): boolean {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.size === after.size &&
    before.ctimeMs === after.ctimeMs &&
    before.mtimeMs === after.mtimeMs
  );
}

export async function binaryEvidence(
  file: string,
  startedAt: number,
  origin: string | undefined,
  decode?: () => Promise<RawResult>,
): Promise<TraceEvidence> {
  const result: TraceEvidence = { tracePath: file };
  const end = Date.now() + 1;
  try {
    if (!lstatSync(file).isFile()) return result;
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.mtimeMs + 1000 < startedAt ||
        stat.mtimeMs > end + 1000
      )
        return result;
      result.traceBytes = stat.size;
      if (!decode || !completeFile(fd, stat.size, origin === undefined ? 1 : 2)) return result;
      const raw = await decode();
      if (
        raw.exitCode !== 0 ||
        raw.signal ||
        raw.timedOut ||
        raw.spawnFailure ||
        raw.stderr ||
        raw.stdout.length >= MAX_JSON_CHARS ||
        !raw.stdout ||
        !unchanged(stat, lstatSync(file)) ||
        !unchanged(stat, fstatSync(fd))
      )
        return result;
      Object.assign(result, observations(raw.stdout, origin, startedAt * 1000, end * 1000));
    } finally {
      closeSync(fd);
    }
  } catch {
    // Missing, malformed, raced or unsupported data never proves an observation.
    // Retain known attempt bytes, never the decoder output or parse errors.
  }
  return result;
}
