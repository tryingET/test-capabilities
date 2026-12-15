import { lstatSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BombadilRunOptions } from "./bombadil-runtime.js";

export type BombadilDialect = "0.5.0" | "0.8.1";

export function appendBombadilOptionArgs(args: string[], options: BombadilRunOptions): void {
  if (options.outputPath) {
    args.push("--output-path", options.outputPath);
  }

  for (const [key, value] of Object.entries(options.headers ?? {})) {
    args.push("--header", `${key}=${value}`);
  }

  if (options.width !== undefined) {
    args.push("--width", String(options.width));
  }

  if (options.height !== undefined) {
    args.push("--height", String(options.height));
  }

  if (options.deviceScaleFactor !== undefined) {
    args.push("--device-scale-factor", String(options.deviceScaleFactor));
  }

  if (options.instrumentJavaScript?.length) {
    args.push("--instrument-javascript", options.instrumentJavaScript.join(","));
  }

  if (options.chromeGrantPermissions?.length) {
    args.push("--chrome-grant-permissions", options.chromeGrantPermissions.join(","));
  }

  if (options.reproduceTracePath) {
    args.push("--reproduce", options.reproduceTracePath);
  }
}

export function outputFile(configured?: string, env?: NodeJS.ProcessEnv): string {
  // The writer uses exclusive creation. Never pass --output-path-overwrite, reuse a
  // directory, or infer ownership from a path in the child's text.
  if (configured === undefined) {
    return path.join(mkdtempSync(path.resolve(env?.TMPDIR || tmpdir(), "bombadil-")), "trace.bin");
  }
  const file = path.resolve(configured);
  if (
    !configured.trim() ||
    !statSync(path.dirname(file)).isDirectory() ||
    lstatSync(file, { throwIfNoEntry: false })
  ) {
    throw new Error("Bombadil --output-path must be a new file under an existing directory.");
  }
  return file;
}

function httpUrl(value: string) {
  return /^https?:\/\//i.test(value) && !/[\0\r\n]/.test(value) && URL.canParse(value);
}

export function checkWebOptions(origin: string, options: BombadilRunOptions): void {
  if (!httpUrl(origin)) throw new Error("Bombadil requires an HTTP(S) target.");
  if (
    [options.width, options.height].some(
      (n) => n !== undefined && (!Number.isSafeInteger(n) || n <= 0),
    ) ||
    (options.deviceScaleFactor !== undefined &&
      (!Number.isFinite(options.deviceScaleFactor) || options.deviceScaleFactor <= 0)) ||
    options.instrumentJavaScript?.some((part) => part !== "files" && part !== "inline") ||
    options.chromeGrantPermissions?.some((name) => !/^[a-z][a-zA-Z0-9-]*$/.test(name)) ||
    [options.outputPath, options.reproduceTracePath].some(
      (file) => file !== undefined && (!file.trim() || /^-|[\0\r\n]/.test(file)),
    )
  )
    throw new Error("Invalid Bombadil dimensions, instrumentation, permissions or trace path.");

  if (options.command === "test-external") {
    if (
      !options.remoteDebugger ||
      !httpUrl(options.remoteDebugger) ||
      options.headless !== undefined ||
      options.noSandbox !== undefined
    ) {
      throw new Error(
        "test-external requires an HTTP(S) remoteDebugger URL and excludes managed headless/sandbox options.",
      );
    }
  } else if (
    (options.command !== undefined && options.command !== "test") ||
    options.remoteDebugger !== undefined ||
    options.createTarget !== undefined
  ) {
    throw new Error("Use test-external for remoteDebugger and createTarget options.");
  }
  for (const [key, value] of Object.entries(options.headers ?? {})) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(key) || /[\0\r\n]/.test(value))
      throw new Error("Invalid Bombadil header.");
  }
}

export function checkBombadilDuration(durationMs: number, modern: boolean, replay: boolean): void {
  if (
    !Number.isSafeInteger(durationMs) ||
    durationMs <= 0 ||
    durationMs > 2147478647 ||
    (modern && !replay && durationMs < 1000)
  ) {
    throw new Error("Use a bounded Bombadil duration (at least 1s for 0.8.1 exploration).");
  }
}
