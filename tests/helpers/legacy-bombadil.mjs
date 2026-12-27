// v0.5.0 TraceEntry, not the trace dialect of later binaries. Stamp at write time: a
// freshly copied old observation must not prove that the configured origin ran today.
export function legacyTrace({ violation = false, ...overrides } = {}) {
  const timestamp = "NOW_US";
  const row = {
    timestamp,
    url: "https://example.com/landing",
    hash_previous: null,
    hash_current: 12,
    action: null,
    screenshot: "screen.png",
    snapshots: [],
    violations: violation
      ? [
          {
            name: "invariant",
            violation: { False: { time: timestamp, condition: "ok", snapshots: [] } },
          },
        ]
      : [],
    resources: {
      js_heap_used: 100,
      js_heap_total: 250,
      dom_nodes: 18,
      documents: 1,
      js_event_listeners: 2,
      layout_objects: 8,
      timestamp: 1,
      thread_time: 2,
      task_duration: 0,
      script_duration: 0,
    },
    ...overrides,
  };
  // Not %6N: uutils date, which Ubuntu 26.04 ships, drops the leading zeros of a fraction, so in
  // the first tenth of every second it stamps the future (AK11908).
  return JSON.stringify(row).replaceAll('"NOW_US"', () => "$(($(date +%s%N) / 1000))");
}

export function writeTrace(row, destination = '"$TRACE_PATH"') {
  return `cat > ${destination} <<EOF\n${row}\nEOF`;
}

/** Identify the fixture without executing its simulated action. */
export function legacyScript(script) {
  return script.replace(
    /^#![^\n]*\n/,
    `$&if [ "$#" = 1 ] && [ "$1" = --version ]; then echo 'bombadil 0.5.0'; exit 0; fi\n`,
  );
}
