// Internal transport. No launcher, arbitrary endpoint or inherited page discovery.
import assert from "node:assert/strict";
import { readlinkSync } from "node:fs";

// Executed inside the namespace before Chromium. An exclusive, empty tmpfs profile,
// no non-loopback interfaces and a different network namespace are mandatory.
function bootstrap() {
  const fs = require("node:fs");
  const interfaces = require("node:os").networkInterfaces();
  const [outside, profile] = process.argv.slice(1);
  if (
    Object.keys(interfaces).join() !== "lo" ||
    !interfaces.lo.every((i) => i.internal) ||
    fs.readlinkSync("/proc/self/ns/net") === outside ||
    fs.statfsSync(".").type !== 0x01021994 ||
    fs.readdirSync(".").length
  )
    process.exit(1);
  fs.mkdirSync(profile, { mode: 0o700 });
  fs.writeSync(
    1,
    `${JSON.stringify({
      interfaces: Object.keys(interfaces),
      namespace: fs.readlinkSync("/proc/self/ns/net"),
      entries: fs.readdirSync(profile).length,
      profile,
    })}\n`,
  );
}
export function sandbox(resetId) {
  const profile = `/proof/${resetId}`;
  const args = [
    "--die-with-parent",
    "--unshare-all",
    "--new-session",
    "--clearenv",
    "--setenv",
    "PATH",
    "/usr/bin:/bin",
    "--symlink",
    "usr/bin",
    "/bin",
    "--setenv",
    "HOME",
    "/proof",
    "--setenv",
    "TMPDIR",
    "/proof",
    ...[
      "/usr",
      "/lib",
      "/lib64",
      "/etc/fonts",
      "/etc/hosts",
      "/etc/passwd",
      "/etc/group",
      "/etc/ld.so.cache",
    ].flatMap((path) => ["--ro-bind", path, path]),
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--tmpfs",
    "/tmp",
    "--tmpfs",
    "/run",
    "--tmpfs",
    "/proof",
    "--chdir",
    "/proof",
    "--",
    "/bin/sh",
    "-ec",
    '/usr/bin/node -e "$1" "$2" "$3"; shift 3; exec "$@"',
    "reset",
    `(${bootstrap})()`,
    readlinkSync("/proc/self/ns/net"),
    profile,
    "/usr/lib/chromium/chromium",
    "--no-sandbox",
    "--headless",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--disable-background-networking",
    "--no-first-run",
    "--enable-automation",
    "--remote-debugging-pipe",
    `--user-data-dir=${profile}`,
    "about:blank",
  ];
  return { args, profile };
}

// CDP, one request at a time; a malformed or late message poisons this session.
export function transport(child) {
  let serial = 0;
  let sessionId;
  let pending;
  let failed = false;
  let exceptions = 0;
  let buffer = "";
  function fail() {
    failed = true;
    pending?.reject(new Error("pipe lost"));
  }
  child.on("error", fail).on("exit", fail);
  child.stdio[3].on("error", fail);
  child.stdio[4]
    .on("error", fail)
    .on("end", fail)
    .setEncoding("utf8")
    .on("data", (part) => {
      if (failed) return;
      try {
        buffer += part;
        assert.ok(buffer.length < 1024 * 1024);
        const messages = buffer.split("\0");
        buffer = messages.pop();
        for (const raw of messages) {
          const m = JSON.parse(raw);
          if (m.method === "Runtime.exceptionThrown" && m.sessionId === sessionId) exceptions++;
          if (!m.id) continue;
          assert.equal(m.id, serial);
          assert.equal(m.sessionId, sessionId);
          assert.ok(!m.error && !m.result.exceptionDetails);
          pending.resolve(m.result);
          pending = undefined;
        }
      } catch {
        fail();
      }
    });
  function call(method, params = {}) {
    assert.ok(!failed && !pending);
    return new Promise((resolve, reject) => {
      pending = { resolve, reject };
      child.stdio[3].write(`${JSON.stringify({ id: ++serial, sessionId, method, params })}\0`);
    });
  }
  return {
    call,
    attach(id) {
      assert.ok(id);
      sessionId = id;
    },
    exceptions: () => exceptions,
    async evaluate(expression) {
      return (await call("Runtime.evaluate", { expression, returnByValue: true })).result.value;
    },
    async evaluateHandle(expression) {
      const {
        result: { objectId },
      } = await call("Runtime.evaluate", { expression });
      assert.ok(objectId);
      return {
        async evaluate(fn) {
          const { result } = await call("Runtime.callFunctionOn", {
            objectId,
            returnByValue: true,
            functionDeclaration: `function(){return (${fn})(this)}`,
          });
          return result.value;
        },
        dispose: () => call("Runtime.releaseObject", { objectId }),
      };
    },
  };
}
