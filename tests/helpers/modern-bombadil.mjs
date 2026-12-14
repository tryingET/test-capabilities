#!/usr/bin/env node
// Synthetic framing and decoder replies only. Never copy a real trace or run a target.
import {
  appendFileSync,
  readFileSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import process from "node:process";

const args = process.argv.slice(2);
const log = `${process.argv[1]}.calls`;
appendFileSync(log, `${JSON.stringify(args)}\n`);
const mode = process.env.FAKE_CASE;
if (
  (mode === "probe_stall" && args[0] === "--version") ||
  (mode === "decode_stall" && args[0] === "trace")
)
  await new Promise((resolve) => setTimeout(resolve, 30000));

if (args[0] === "--version") {
  console.log(process.env.FAKE_VERSION ?? "bombadil 0.8.1");
  if (mode === "probe_warning") console.error("error");
  process.exitCode = mode === "probe_error" ? 1 : 0;
} else if (args[0] === "trace") {
  const { terminal, timestamp, origin } = JSON.parse(readFileSync(`${args[2]}.fixture`, "utf8"));
  const state = terminal
    ? {
        scroll_offset: 0,
        cursor: { position: { column: 0, row: 1 }, visible: true, blinking: false },
        exit_status: null,
        actions_available: [],
      }
    : {
        url: mode === "foreign" ? "https://else.invalid" : origin,
        screenshot: "jpeg",
        actions_available: [],
        branches: [],
        resources: {
          js_heap_used: 5,
          js_heap_total: 8,
          dom_nodes: 1,
          documents: 1,
          js_event_listeners: 0,
          layout_objects: 0,
          timestamp: 0,
          thread_time: 0,
          task_duration: 0,
          script_duration: 0,
        },
      };
  const time = mode === "stale_condition" ? 1 : timestamp;
  const violation = {
    name: "property",
    violation: {
      Always: {
        subformula: { Thunk: { function: "private-value", negated: false } },
        start: time,
        time,
        end: null,
        violation: { False: { time, condition: "private-value", snapshots: [] } },
      },
    },
  };
  const action = terminal
    ? { TypeText: { text: "private-value" } }
    : { Click: { point: { x: 1, y: 1 } } };
  function emit(index, violations = []) {
    const metadata = { timestamp, action: index ? action : null, state, snapshots: [], violations };
    if (mode === "unicode" && index) metadata.action = { TypeText: { text: "ü\uFFFD🎨" } };
    if (mode === "forward" && index) metadata.action = "Forward";

    if (mode === "other_unit" && index) metadata.action = "Unrecognized";
    if (mode === "empty_action" && index) metadata.action = {};

    if (mode === "unknown_action" && index) metadata.action = { nonsense: true };
    if (mode === "mixed" && index) metadata.state = {};
    if (mode === "mixed_kind") metadata.state.cursor = {};
    if (mode === "not_initial") metadata.action = action;
    if (mode === "bad_snapshot") metadata.snapshots = [{ time: 1, name: null, index: 0 }];
    if (mode === "bad_encoding") {
      const line = JSON.stringify({ index, metadata, payload_bytes: 32, text: "!" });
      const bytes = Buffer.from(`${line}\n`);
      bytes[bytes.indexOf("!")] = 255;
      process.stdout.write(bytes);
    } else console.log(JSON.stringify({ index, metadata, payload_bytes: 32 }));
  }
  emit(0, mode === "initial_violation" ? [violation] : []);
  if (!["initial", "initial_violation"].includes(mode)) {
    const violations = mode === "untyped" ? [{ name: "bad", violation: {} }] : [violation];
    emit(mode === "gap" ? 2 : 1, process.env.FAKE_PROPERTY ? violations : []);
  }
  if (mode === "more") emit(2);
  if (mode === "changed") truncateSync(args[2], 16);
  if (mode === "partial") console.log("{");
  if (mode === "incomplete_utf8") process.stdout.write(Buffer.from([0xe2]));

  if (mode === "oversize") process.stdout.write(" ".repeat(9 * 1024 * 1024));
  if (mode === "warn") console.error("WARN: trace unfinished private-value");
  if (mode === "decode_error") process.exitCode = 1;
} else {
  const terminal = args[0] === "terminal";
  const output = args.indexOf("--output-path");
  if (mode !== "silent") console.error("starting test; property violation! private-value");
  if (mode === "stall") await new Promise((resolve) => setTimeout(resolve, 30000));
  if (output >= 0 && !["banner", "silent"].includes(mode)) {
    const file = args[output + 1];
    const timestamp = mode === "stale" ? 1 : Date.now() * 1000;
    const head = Buffer.alloc(16);
    head.write("BMBDTRC");
    head[8] = 1;
    head[10] = terminal ? 1 : 2;
    const body = Buffer.alloc(48);
    body[0] = 6;
    body[4] = 32;
    body[16] = 64;
    const end = Buffer.alloc(16);
    end[0] = 5;
    const data = Buffer.concat([head, body, end]);
    if (mode === "bad_header") data[0] = 0;
    if (mode === "expanded") data[35] = 255;
    if (mode === "bad_tag") data[16] = 7;
    if (mode === "no_records") data[16] = 5;

    if (mode === "wrong_kind") data[10] = 3;
    if (mode === "link") symlinkSync(log, file);
    else
      writeFileSync(file, mode === "header" ? head : mode === "cut" ? data.subarray(0, -1) : data, {
        flag: "wx",
      });
    if (mode === "old_mtime") utimesSync(file, 1, 1);
    if (mode === "large_file") truncateSync(file, 65 * 1024 * 1024);
    writeFileSync(`${file}.fixture`, JSON.stringify({ terminal, timestamp, origin: args.at(-1) }));
  }
  process.exitCode = Number(process.env.FAKE_EXIT ?? 0);
}
