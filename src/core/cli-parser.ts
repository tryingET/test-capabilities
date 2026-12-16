import { Command } from "commander";

function collectRepeated(value: string, previous: string[] = []) {
  return [...previous, value];
}

const inputs = [
  ["--before <file>", "Before witness leaf (required; repeat for reset samples)"],
  ["--after <file>", "After witness leaf (required; repeat for reset samples)"],
  ["--before-run-id <uuid>", "Trusted run ID for each before file, in order"],
  ["--before-sha256 <hex>", "Trusted file SHA-256 for each before file, in order"],
  ["--after-run-id <uuid>", "Trusted run ID for each after file, in order"],
  ["--after-sha256 <hex>", "Trusted file SHA-256 for each after file, in order"],
];
export const contrastFlag = (flag: string | undefined) =>
  inputs.some(([syntax]) => syntax.split(" ")[0] === flag);
function addInputs(command: Command, preflight = false) {
  for (const [syntax, description] of inputs) {
    // Absent flags must not become extra keys on a generic operation.
    command.option(
      syntax,
      (preflight ? "Only --for contrast: " : "") + description,
      collectRepeated,
    );
  }
  return command;
}

/** Parser declarations only. Both the executable and the library project these same flags. */
export function declareCli(version: string) {
  const program = new Command()
    .name("test-capabilities")
    .description("Fail-closed testing capability framework")
    .version(version);
  const once = (pin: string, previous: string | undefined) => {
    if (previous !== undefined) program.error("Supply one identity per flag.");
    return pin;
  };
  program
    .command("challenge <spec>")
    .allowExcessArguments(false)
    .description("Check data-only assertions against pinned historical browser observations")
    .option("--against <file>", "Before witness leaf, repeat in spec pin order", collectRepeated)
    .option(
      "--candidate <file>",
      "Candidate witness leaf, repeat in spec pin order",
      collectRepeated,
    )
    .option("--json", "Print a versioned assertion report, never a suite verdict");
  addInputs(
    program
      .command("contrast")
      .allowExcessArguments(false)
      .description("Compare pinned browser observations offline, never judge correctness"),
  ).option("--json", "Print a versioned contrast report");
  program
    .command("witness <action> <file>")
    .allowExcessArguments(false)
    .description("Offline browser witness: inspect content or verify against independent pins")
    .option("--run-id <uuid>", "Trusted original witness run ID (verify only, required)", once)
    .option("--sha256 <hex>", "Trusted original file SHA-256 (verify only, required)", once)
    .option("--json", "Print a versioned historical report, never a behavioral verdict");
  program
    .command("explain [file]")
    .allowExcessArguments(false)
    .description("Explain one saved test result offline; never retry or consult receipts")
    .option(
      "--last",
      "With --json, use only the private project slot instead of FILE and pins",
      (_value, previous) => {
        if (previous) program.error("Supply --last only once.");
        return true;
      },
    )
    .option("--run-id <uuid>", "Expected original test run ID (required for FILE)", once)
    .option("--sha256 <digest>", "Expected original saved bytes digest (required for FILE)", once)
    .option("--json", "Print a versioned historical explanation, not a new verdict");
  program
    .command("plan [directory]")
    .allowExcessArguments(false)
    .description(
      "Plan a test or contrast without running tools, granting permission or touching targets",
    )
    .option(
      "--for <operation>",
      "contrast: offline prerequisites only; no config or directory",
      (operation) => {
        if (operation !== "contrast") program.error("Unsupported plan operation.");
        return operation;
      },
    )
    .option(
      "-c, --config <file>",
      "Use an explicit trusted configuration instead of project hints",
      (file, previous) => {
        if (previous !== undefined) program.error("Select exactly one config.");
        return file;
      },
    )
    .option("--json", "Print a versioned plan");
  program
    .command("inspect [directory]")
    .allowExcessArguments(false)
    .description("Read bounded static project hints under . without running project code")
    .option("--json", "Print the versioned project inspection report");
  program
    .command("capabilities")
    .description("List static support, effects and limits without probing")
    .option("--json", "Print the versioned static capability catalog");

  program
    .command("doctor")
    .description("Run zero-external-dependency package and environment diagnostics")
    .option(
      "-c, --config <file>",
      "Validate a config and inspect its effective mutation receipt store",
    )
    .option(
      "-t, --target <target>",
      "Resolve a CLI command/path or validate a web URL without executing it",
    )
    .option(
      "--for <operation>",
      "test with --config, or contrast offline with --before and --after (no probes)",
    )
    .option("--json", "Print machine-readable diagnostics");

  program
    .command("init")
    .description("Generate a minimal fail-closed test-capabilities.yaml config")
    .option("-o, --output <file>", "Config file to write", "test-capabilities.yaml")
    .option(
      "-t, --target <command>",
      "CLI command/path for the generated cli-tester target",
      "node",
    )
    .option("--force", "Overwrite an existing output file")
    .option("--print", "Print the generated YAML instead of writing a file")
    .option("--json", "Print a machine-readable init envelope");

  program
    .command("demo")
    .description("Run the built-in zero-external-dependency demo fixture")
    .option("--json", "Print machine-readable demo results");

  program
    .command("test")
    .description("Run capability-backed testing suite")
    .option(
      "-t, --target <target>",
      "CLI command/path or URL for enabled bombadil/surf; parked quantum accepts a URL but never tests it",
    )
    .option("-c, --config <file>", "Configuration file", "test-capabilities.yaml")
    .option(
      "--expect-plan <sha256>",
      "Recheck a conditional plan against this exact suite; refuses overrides and drift, never grants permission",
    )
    .option("-a, --autonomous", "Autonomous mode")
    .option("--self-heal", "Self-healing")
    .option(
      "--supersede-receipt <receipt_id>",
      "Explicit operator override only after inspection; never retry an unknown outcome automatically",
    )
    .option("--predict", "Failure prediction")
    .option("--quick", "Disable quantum and prediction overlays; enabled sensors still run")
    .option("--fail-threshold <level>", "Fail threshold (low|medium|high|critical)")
    .option("--upload-artifacts", "Cloud artifact upload")
    .option("--report <dir>", "Report output directory")
    .option(
      "--capture",
      "With --json, emit a redacted saved result instead; retain runId and sha256 from stderr separately. No supersession.",
    )
    .option(
      "--retain-last",
      "With --json, emit and privately retain one redacted result here (Linux, 24h read limit). No --capture or supersession.",
    )
    .option(
      "--json",
      "Print the full machine-readable operation envelope unless capturing or retaining",
    );

  program
    .command("surf")
    .description("Browser actions in an owned tab; see surf --help")
    .argument("<action>", "See action support below")
    .option("-u, --url <url>", "Target URL")
    .option(
      "--depth <n>",
      "Explore same-origin links to bounded depth 1-3 with graded probe coverage",
    )
    .option(
      "--ready-selector <css>",
      "surf explore: a visible CSS selector the readiness gate waits for; a selector it cannot reach is diagnosed against the page's frames",
    )
    .option(
      "--frame-hint <kind=value>",
      "surf explore: 'urlPrefix=<prefix>' or 'selector=<css>' asserting which frame the --ready-selector target lives in; a unique reachable match confirms a boundary (alternative: --frame-probe)",
    )
    .option(
      "--frame-probe",
      "surf explore: with --ready-selector and no --frame-hint, look for the selector inside each top-level candidate frame (frame.switch, wait.element, frame.main); one hit with every candidate answering confirms the frame",
    )
    .option(
      "--a11y-snapshot [mode]",
      "surf explore: attach the read-only accessibility observation channel (Chromium's accessibility tree of the owned tab over the loopback CDP endpoint); 'optional' (default) records an unavailable channel and continues, 'required' fails the page",
    )
    .option(
      "--field <locator=value>",
      "surf plan: a field to fill, as '<label|selector|name>:<locator>=<value>'; label and name also search open shadow roots, a selector enters one as 'host >>> field' (closed roots cannot be read); repeatable",
      collectRepeated,
      [],
    )
    .option(
      "--submit-text <text>",
      "surf plan: narrow the submit candidates by visible button text",
    )
    .option(
      "--submit-selector <css>",
      "surf plan: narrow the submit candidates by CSS selector; 'host >>> button' enters an open shadow root",
    )
    .option(
      "--frame <url>",
      "surf plan: address one frame by exact HTTP(S) origin+path, ignoring query and fragment; ambiguous matches refuse. Apply pins that frame and its full per-run URL over DevTools; its origin must be allowlisted",
    )
    .option("--out <file>", "surf plan: write the reviewable plan artifact here (mode 0600)")
    .option("--plan <file>", "surf apply: the plan artifact to carry out")
    .option(
      "--submit",
      "surf apply/flow: open the submit gate; needs --confirm-plan (apply) or --confirm-flow (flow) and an allowlisted origin",
    )
    .option("--confirm-plan <token>", "surf apply: the approval token printed by surf plan")
    .option("--until-url-prefix <prefix>", "surf apply: post-condition, the URL starts with this")
    .option("--until-text <text>", "surf apply: post-condition, the page contains this text")
    .option(
      "--receipt-out <file>",
      "surf apply/flow: export this run's mutation receipts as one JSON",
    )
    .option(
      "-c, --config <file>",
      "Config for plan/apply/flow; ignored by explore",
      "test-capabilities.yaml",
    )
    .option("--record", "Reserved flag; fails closed")
    .option("--validate", "Reserved flag; fails closed")
    .option("--baseline <dir>", "Reserved flag; fails closed")
    .option("--ai-diff", "Reserved flag; fails closed")
    .option(
      "-f, --file <path>",
      "surf flow: the flow file (JSON or YAML) - start URL and steps: wait, assert, fill, select, check, uncheck, click, press",
    )
    .option(
      "--confirm-flow <token>",
      "surf flow: the approval token a flow run prints; with --submit it authorizes the flow's declared submit steps",
    )
    .option("--json", "Print the full machine-readable operation envelope");

  program
    .command("predict")
    .description("Prediction is not implemented")
    .option("-t, --target <url>", "Target URL")
    .option("--history <dir>", "Historical test data directory")
    .option("--horizon <hours>", "Prediction horizon in hours", "24");

  program
    .command("quantum")
    .description("Local simulation only; no target evidence")
    .option("-t, --target <url>", "Target URL")
    .option("-b, --branches <n>", "Positive integer branch count", "100")
    .option("--collapse", "Collapse results to significant findings");

  program
    .command("heal")
    .description("Propose selector repairs with --dry-run; running without --dry-run selects apply")
    .option("-d, --dir <path>", "Tests directory", "./tests")
    .option("--dry-run", "Check proposals in memory; no test files changed or tests run")
    .option(
      "--proposal-output <file>",
      "Write a dry-run healing proposal artifact as JSON for review or replay-ledger follow-through",
    )
    .option(
      "--verification-output <file>",
      "Write a dry-run healing verification artifact as JSON after checking proposals in memory",
    )
    .option(
      "--proposal-input <file>",
      "Apply proposals from a previously emitted healing proposal artifact; requires --checkpoint-ref",
    )
    .option(
      "--checkpoint-ref <ref>",
      "External checkpoint identity required before applying healing proposals",
    )
    .option(
      "--findings-input <file>",
      "Read diagnostic findings JSON so proposals can cite triggeringFindingId evidence",
    )
    .option(
      "--receipt-output <file>",
      "Apply mode only: export this run's mutation receipts as one JSON artifact (the per-receipt files under receipts.dir are written either way)",
    )
    .option(
      "--supersede-receipt <receipt_id>",
      "Apply only: explicit operator override after inspection; never retry an unknown outcome automatically",
    );

  program
    .command("replacement-validation")
    .description("Plan dependency replacement validation from an explicit dep-surgeon request")
    .argument("<action>", "Only plan; does not execute selected commands")
    .requiredOption(
      "--request <file>",
      "testcapabilities.replacement-validation-request.v1 JSON file",
    )
    .option("--out <file>", "Write testcapabilities.replacement-validation-result.v1 JSON")
    .option("--json", "Print machine-readable validation planning envelope");

  program
    .command("visualize")
    .description("Visualization is not implemented")
    .option("-o, --output <file>", "Output HTML file", "test-capabilities-viz.html")
    .option("--real-time", "Real-time updates")
    .option("--port <n>", "Port for real-time dashboard", "3001");

  program
    .command("report")
    .description("Report generation is not implemented")
    .option("-i, --input <dir>", "Input data directory", "./reports")
    .option("-o, --output <dir>", "Output directory", "./reports")
    .option("-f, --format <formats>", "Formats (json,html,md)", "html,json")
    .option("--upload", "Upload destination");
  for (const command of program.commands) {
    if (["doctor", "plan"].includes(command.name())) addInputs(command, true);
  }
  return program;
}
