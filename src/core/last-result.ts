/**
 * One CLI test slot in the physical cwd, never in the ledger. A pending file is
 * both a writer exclusion and a crash barrier. Never time it out or fall back.
 * Like inspect, pin the directory beneath cwd and address its children via /proc.
 */
import { createHash } from "node:crypto";
import fs, { type BigIntStats, constants } from "node:fs";
import path from "node:path";
import { FrameworkError } from "./runtime-contract.js";
import { type captureResult, explainBytes, rejected, savedByteLimit } from "./saved-result.js";

const folder = ".test-capabilities-last";
const flags = constants.O_NOFOLLOW | constants.O_NONBLOCK;
const stat = (name: string) => fs.lstatSync(name, { bigint: true, throwIfNoEntry: false });
const identity = (s: BigIntStats) => `${s.dev}:${s.ino}:${s.birthtimeNs}`;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const maxAgeSeconds = 86400;
const headerSize = 170; // v1, UUID, SHA-256, binding, separators and LF
const uid = () => BigInt(process.getuid?.() ?? -1);

function check(ok: unknown): asserts ok {
  if (!ok) throw rejected("last_result_unsafe", "Unsafe or invalid project slot.");
}

function busy(): never {
  throw rejected("last_result_pending", "Test in progress or interrupted. Preserve the slot.");
}

function local<T>(action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (error instanceof FrameworkError) throw error;
    throw rejected("last_result_unsafe", "Cannot safely access this project's private slot.");
  }
}

function opened<T>(name: string, access: number, use: (fd: number) => T): T {
  const fd = fs.openSync(name, flags | access, 0o600);
  try {
    return use(fd);
  } finally {
    fs.closeSync(fd);
  }
}

interface Slot {
  scope: string;
  pending: string;
  current: string;
  sync: () => void;
}

function withSlot<T>(create: boolean, visit: (slot: Slot) => T): T | undefined {
  if (!create && !stat(folder)) return undefined;
  const root = fs.statSync(".", { bigint: true });
  check(process.platform === "linux" && root.uid === uid() && !(root.mode & 0o022n));
  if (create && !stat(folder)) {
    fs.mkdirSync(folder, { mode: 0o700 });
    opened(".", constants.O_DIRECTORY, fs.fsyncSync);
  }
  return opened(folder, constants.O_DIRECTORY, (fd) => {
    const dir = fs.fstatSync(fd, { bigint: true });
    check(dir.uid === root.uid && dir.dev === root.dev && (dir.mode & 0o7777n) === 0o700n);
    const base = `/proc/self/fd/${fd}`;
    const scope = digest(`${fs.realpathSync.native(".")}\0${identity(root)}\0${identity(dir)}`);
    const result = visit({
      scope,
      pending: `${base}/pending`,
      current: `${base}/current`,
      sync: () => fs.fsyncSync(fd),
    });
    check(
      identity(fs.fstatSync(fd, { bigint: true })) ===
        identity(fs.lstatSync(folder, { bigint: true })),
    );
    return result;
  });
}

function privateFile(s: BigIntStats) {
  check(s.isFile() && s.nlink === 1n && s.uid === uid() && (s.mode & 0o7777n) === 0o600n);
  return identity(s);
}

// Pin both the run and its bytes to this file incarnation in this directory.
// This rejects accidental copying/replay, not forgery by the trusted local owner.
function binding(slot: Slot, file: string, runId: string, sha256: string) {
  return digest(`last.v1:${slot.scope}:${file}:${runId}:${sha256}`);
}

function readCurrent(slot: Slot, version: string) {
  if (stat(slot.pending)) busy();
  const initial = stat(slot.current);
  if (!initial) return;
  const file = privateFile(initial);
  return opened(slot.current, constants.O_RDONLY, (fd) => {
    const s = fs.fstatSync(fd, { bigint: true });
    check(privateFile(s) === file && s.size > 0 && s.size <= savedByteLimit + headerSize);
    const data = Buffer.alloc(Number(s.size));
    check(fs.readSync(fd, data, 0, data.length, 0) === data.length);
    const end = data.indexOf(10);
    const match = /^v1 ([a-f0-9-]{36}) ([a-f0-9]{64}) ([a-f0-9]{64})$/.exec(
      data.subarray(0, end).toString(),
    );
    check(match);
    const [, runId, sha256, token] = match;
    check(token === binding(slot, file, runId, sha256));
    const report = explainBytes(data.subarray(end + 1), { runId, sha256 }, version);
    const after = stat(slot.current);
    check(after && privateFile(after) === file && after.ctimeNs === s.ctimeNs);
    if (stat(slot.pending)) busy();
    return { file, report };
  });
}

export function explainLast(version: string) {
  const entry = local(() => withSlot(false, (slot) => readCurrent(slot, version)));
  if (!entry) throw rejected("last_result_missing", "No retained result in this project.");
  if (entry.report.ageSeconds >= maxAgeSeconds)
    throw rejected("last_result_expired", "Retained result is at least 24 hours old.");
  entry.report.uncertainty.push(
    "Local project slot, not independently authenticated. Compare the original run ID and digest.",
  );
  return entry.report;
}

function checkReceipts(receipts: string) {
  // Resolve the existing prefix too, including a symlink to the private folder.
  let parent = receipts;
  while (!stat(parent)) parent = path.dirname(parent);
  const resolved = path.resolve(fs.realpathSync.native(parent), path.relative(parent, receipts));
  const here = path.resolve(folder);
  for (const dir of [receipts, resolved])
    check(dir !== here && !dir.startsWith(`${here}/`) && !here.startsWith(`${dir}/`));
}

function reserve(slot: Slot, version: string, receiptsDir: string) {
  checkReceipts(receiptsDir);
  const previous = readCurrent(slot, version);
  // O_EXCL is the serialization point. Recheck our snapshot after claiming it.
  const file = opened(
    slot.pending,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
    (fd) => {
      const id = privateFile(fs.fstatSync(fd, { bigint: true }));
      fs.fsyncSync(fd);
      return id;
    },
  );
  slot.sync();
  const current = stat(slot.current);
  check((current && privateFile(current)) === previous?.file);
  if (current) fs.unlinkSync(slot.current);
  slot.sync();
  return { scope: slot.scope, file };
}

type Capture = ReturnType<typeof captureResult>;

/** No directory creation on opt-out. Once present, invalidate before *every* CLI test. */
export function lastResult(config: string, retain: boolean, version: string) {
  if (retain)
    local(() => {
      check(
        path.dirname(fs.realpathSync.native(path.resolve(config))) === fs.realpathSync.native("."),
      );
    });
  let claim: { scope: string; file: string; runId: string } | undefined;
  return {
    onTestBound(runId: string, receiptsDir: string) {
      claim = local(() =>
        withSlot(retain, (slot) => ({ ...reserve(slot, version, receiptsDir), runId })),
      );
    },
    finish(runId: string, capture?: Capture) {
      if (!retain && !claim) return;
      try {
        const owner = claim;
        check(owner && owner.runId === runId);
        const done = withSlot(false, (slot) => {
          check(owner.scope === slot.scope && !stat(slot.current));
          const pending = stat(slot.pending);
          check(pending && privateFile(pending) === owner.file && pending.size === 0n);
          if (retain) {
            check(capture && capture.pins.runId === runId);
            const {
              bytes,
              pins: { sha256 },
            } = capture;
            const token = binding(slot, owner.file, runId, sha256);
            opened(slot.pending, constants.O_WRONLY, (fd) => {
              check(privateFile(fs.fstatSync(fd, { bigint: true })) === owner.file);
              fs.writeFileSync(fd, `v1 ${runId} ${sha256} ${token}\n${bytes}`);
              fs.fsyncSync(fd);
            });
            fs.renameSync(slot.pending, slot.current);
          } else fs.unlinkSync(slot.pending);
          slot.sync();
          return true;
        });
        check(done);
      } catch {
        throw rejected(
          "last_result_write_failed",
          "Execution started; last result not confirmed.",
          "runtime_fault",
        );
      }
    },
  };
}
