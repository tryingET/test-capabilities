import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  opendirSync,
  openSync,
  readSync,
  type Stats,
} from "node:fs";
import { FrameworkError } from "./runtime-contract.js";

export const limits = Object.freeze({
  depth: 4,
  directories: 64,
  entries: 1024,
  fileBytes: 32768,
  totalBytes: 262144,
  hints: 128,
});

type Gap =
  | "tree_limit"
  | "byte_limit"
  | "unreadable"
  | "unsafe_entry"
  | "invalid_manifest"
  | "unsafe_declaration"
  | "hint_limit"
  | "no_cli_candidate"
  | "no_web_candidate"
  | "no_test_framework"
  | "no_config";

export interface Scan {
  gaps: Set<Gap>;
  counts: { directories: number; entries: number; bytes: number };
}

export interface LocalFile {
  name: string;
  locator: string;
  executable: boolean;
  manifest?: string;
}

const skipped = new Set(["node_modules", "vendor", "dist", "build", "target", "coverage"]);
const publicDirectories = new Set([
  "apps",
  "packages",
  "bin",
  "src",
  "cmd",
  "test",
  "tests",
  "public",
  "web",
  "cli",
]);
const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const directoryFlags = flags | constants.O_DIRECTORY;
const pinned = (fd: number) => `/proc/self/fd/${fd}`;

// Neither manifest paths nor realpath results become inputs to open(). Resolve each
// component relative to a held parent, never via an unchecked intermediate link.
function withRoot(directory: string, visit: (fd: number, dev: number) => void) {
  if (typeof directory !== "string" || directory.length > 1033) throw new Error();
  const parts = directory === "." ? [] : directory.replace(/^\.\//, "").split("/");
  if (process.platform !== "linux" || parts.length > 8 || parts.some((p) => !safeName(p)))
    throw new Error();
  const descend = (path: string, index: number, device?: number) => {
    const fd = openSync(path, directoryFlags);
    try {
      const { dev } = fstatSync(fd);
      if (device !== undefined && device !== dev) throw new Error();
      if (index === parts.length) visit(fd, dev);
      else descend(`${pinned(fd)}/${parts[index]}`, index + 1, dev);
    } finally {
      closeSync(fd);
    }
  };
  descend(".", 0);
}

function safeName(name: string) {
  return /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(name) && !skipped.has(name);
}

// Sort before selecting. A partial batch would depend on filesystem enumeration
// order; with one-entry buffering even a huge directory only costs the budget + EOF probe.
function list(fd: number, scan: Scan) {
  const dir = opendirSync(pinned(fd), { bufferSize: 1 });
  try {
    const names: string[] = [];
    for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
      if (scan.counts.entries >= limits.entries) {
        scan.gaps.add("tree_limit");
        return [];
      }
      scan.counts.entries++;
      names.push(entry.name);
    }
    return names.sort();
  } finally {
    dir.closeSync();
  }
}

function sameFile(expected: Stats, current: Stats) {
  return expected.dev === current.dev && expected.ino === current.ino;
}

function readManifest(path: string, expected: Stats, scan: Scan) {
  const { size } = expected;
  if (size > limits.fileBytes || size > limits.totalBytes - scan.counts.bytes) {
    scan.gaps.add("byte_limit");
    return undefined;
  }
  const fd = openSync(path, flags);
  try {
    const stat = fstatSync(fd);
    if (!sameFile(expected, stat) || !stat.isFile() || stat.nlink !== 1 || stat.size !== size)
      throw new Error();
    const data = Buffer.alloc(size);
    const read = readSync(fd, data, 0, size, 0);
    scan.counts.bytes += read;
    if (read !== size) throw new Error();
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } finally {
    closeSync(fd);
  }
}

export function scanProject(directory: string, scan: Scan, report: (file: LocalFile) => void) {
  function walk(fd: number, dev: number, root: string, depth: number) {
    scan.counts.directories++;
    const children = [];
    for (const [i, name] of list(fd, scan).entries()) {
      if (name.startsWith(".") || skipped.has(name)) continue;
      if (!safeName(name)) {
        scan.gaps.add("unsafe_entry");
        continue;
      }
      const path = `${pinned(fd)}/${name}`;
      const locator = `${root}/@${i + 1}`;
      try {
        const stat = lstatSync(path);
        if (stat.dev !== dev) scan.gaps.add("unsafe_entry");
        else if (stat.isDirectory()) {
          children.push({
            path,
            stat,
            label: publicDirectories.has(name) ? `${root}/${name}` : locator,
          });
        } else if (stat.isFile() && stat.nlink === 1) {
          const manifest = name === "package.json" ? readManifest(path, stat, scan) : undefined;
          report({ name, locator, executable: (stat.mode & 0o111) !== 0, manifest });
        } else scan.gaps.add("unsafe_entry");
      } catch {
        scan.gaps.add("unreadable");
      }
    }
    for (const { path, stat, label } of children) {
      if (
        depth >= limits.depth ||
        scan.counts.directories >= limits.directories ||
        scan.counts.entries >= limits.entries
      ) {
        scan.gaps.add("tree_limit");
        break;
      }
      try {
        const child = openSync(path, directoryFlags);
        try {
          if (!sameFile(stat, fstatSync(child))) throw new Error();
          walk(child, dev, label, depth + 1);
        } finally {
          closeSync(child);
        }
      } catch {
        scan.gaps.add("unreadable");
      }
    }
  }
  try {
    withRoot(directory, (fd, dev) => walk(fd, dev, ".", 0));
  } catch {
    throw new FrameworkError(
      "inspect_root_invalid",
      "Expected a readable local directory at or below . without links (Linux with /proc required).",
    );
  }
}
