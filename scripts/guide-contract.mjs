// Closed vocabulary. These are literal argument tokens, NOT shell commands or text from a guide.
// Only the packed runner substitutes pins (from the run) and a digest (from the checked plan).
export const cli = {
  catalog: "capabilities --json",
  inspect: "inspect . --json",
  project: "plan . --json",
  doctor: "doctor --json",
  demo: "demo --json",
  preview: "init --target node --print",
  init: "init --output cli.yaml --target node",
  preflight: "doctor --for test --config cli.yaml --json",
  plan: "plan --config cli.yaml --json",
  capture: "test --config=cli.yaml --expect-plan=DIGEST --json --capture",
  challenge: "challenge checks.json --against left.json --candidate right.json --json",
  contrastInspect: "doctor --for contrast --before left.json --after right.json --json",
  contrast:
    "contrast --before left.json --after right.json --before-run-id LEFT_ID --before-sha256 LEFT_HASH --after-run-id RIGHT_ID --after-sha256 RIGHT_HASH --json",
  witnessInspect: "witness inspect sample.json",
  witnessVerify: "witness verify sample.json --run-id ID --sha256 HASH --json",
  explain: "explain cli.json --run-id ID --sha256 HASH --json",
  webPlan: "plan --config web.yaml --json",
  webDoctor: "doctor --for test --config web.yaml --json",
  webCapture: "test --config web.yaml --json --capture",
  webExplain: "explain surf.json --run-id ID --sha256 HASH --json",
  explore: "surf explore --url http://127.0.0.1:4173/ --depth 1 --json",
  heal: "heal --dir ./tests --dry-run",
  quick: "test --quick --config test-capabilities.yaml",
  last: "explain --last --json",
};
cli.contrastPlan = `plan --for ${cli.contrast}`;
cli.blocked = `${cli.preflight} --target ./absent`;
cli.propose = `${cli.heal} --proposal-output proposals.json --verification-output verification.json`;

export const webSuite = `# web.yaml
version: '2.0'
name: Fixture page
targets: {web: 'http://127.0.0.1:4173/'}
agents: {page: {type: surf}}
`;
export const quickSuite = `# test-capabilities.yaml
version: '2.0'
name: 'CLI Smoke'

targets:
  cli: 'node'

agents:
  cli:
    enabled: true
    type: cli-tester
    intensity: normal

intelligence:
  self_healing: false
  prediction: false
  correlation: true
  collective: false

quantum:
  enabled: false

chaos:
  enabled: false
`;

const tc = (args) => `"$tc" ${args}`;
const start = [tc(cli.catalog), tc("test --help")];
const generate = [tc(cli.init), tc(cli.blocked)];
const diagnose = [tc(cli.preflight), tc(cli.plan)];
const guarded = cli.capture.replace("DIGEST", `"\${digest:?}"`);
const capture = `${tc(guarded)} >cli.json 2>"\${pins:?}"`;
const explain = tc(cli.explain.replace("ID", '"$run_id"').replace("HASH", '"$sha256"'));
const doctor = cli.preflight.replace("cli.yaml", "FILE");
const plan = cli.plan.replace("cli.yaml", "FILE");
const surfDoctor = "surf doctor --browser chromium --json";
const flow = "surf flow --file FILE";
const trace = "trace --json FILE";
const terminal = "bombadil terminal test … -- COMMAND ARGS…";
const dialects = ["bombadil 0.5.0", "bombadil 0.8.1"];
const drill = "bash ./scripts/capability-drill.sh";
const bombadil = "bash ./scripts/bombadil-rich-smoke.sh";
const fuzz =
  "test-capabilities test --config test-capabilities.yaml --target http://127.0.0.1:3000 --quick";
const noRetry = "Never retry or supersede.";

// In order, including duplicates. Keep setup and redirection guards: checking only the
// command prefix would accept a new flag, dropped pin, second run or different target.
export const pairsCommand =
  "node node_modules/test-capabilities/examples/demo/pairs.mjs correction --authorize-disposable-series --json";
export const guides = {
  "README.md": {
    shell: [
      "umask 077",
      "npm install --offline --ignore-scripts --no-save /absolute/path/to/approved.tgz",
      'tc="$PWD/node_modules/.bin/test-capabilities"',
      ...start,
      ...generate,
      ...diagnose,
      `(set -C; ${capture})`,
      `node -e 'require("node:http").createServer((_,r)=>{r.setHeader("Content-Type","text/html");r.end("<title>Fixture</title><main>Ready</main>")}).listen(4173,"127.0.0.1")'`,
      tc(cli.webPlan),
      tc(cli.webDoctor),
      `(set -C; ${tc(cli.webCapture)} >surf.json 2>"\${pins:?}")`,
      explain,
      tc(cli.witnessInspect),
      tc(cli.witnessVerify.replace("ID", `"\${run_id:?}"`).replace("HASH", `"\${sha256:?}"`)),
      tc(cli.contrastInspect),
      ...[cli.contrastPlan, cli.contrast].map((args) =>
        tc(
          args.replace(
            /LEFT_ID|LEFT_HASH|RIGHT_ID|RIGHT_HASH/g,
            (name) => `"\${${name.toLowerCase()}:?}"`,
          ),
        ),
      ),
      tc(cli.challenge),
      pairsCommand,
    ],
    inline: [
      "npm ci",
      "npm run build",
      cli.inspect,
      cli.project,
      tc(cli.doctor),
      tc(cli.demo),
      "preflight.status: blocked",
      "preflight.status: ready",
      surfDoctor,
      "test --config web.yaml --json",
      cli.explore,
      "--retain-last --json",
      cli.last,
      "test --json",
      "surf plan",
      "surf apply",
      flow,
      cli.heal,
      ...dialects,
      "bombadil test",
      "bombadil terminal test -- COMMAND ARGS…",
      "bombadil browser test",
      "browser test-external",
      terminal,
      trace,
    ],
    require: [
      "A checkout says `0.5.0` before that version is published. Published npm 0.4.0 does **not** have all these commands or contracts.",
      "Node.js 22+",
      "recommend 2.20.0+",
      "Require `wait.ready` and `extract`",
      "Neither step proves behavior or grants permission.",
      "A mismatch refuses; don't drop the check.",
      "`unknown`, `web_unprobed`, no candidate",
      "Never retry, clear or supersede to recover evidence.",
      "Neither a plan nor an applied receipt proves a target.",
      "Omitting `--dry-run` selects apply.",
      "Surf `assert`, `compare`, `replay` are unsupported.",
      "a fuzzer alone cannot verify a run",
      "`api-fuzzer`, autonomous flags and prediction config are unsupported.",
      "Real browser proof is isolated opt-in work, not CI.",
      "sandboxed browser profile, no account, credentials or other tabs, and loopback-only traffic.",
      "Neither compares outcomes or grants permission.",
      "Never copy pins from a report.",
      "A difference can still be broken.",
      "Silence cannot show a reveal.",
      "Never retry a series.",
      "No difference seen is not equivalence.",
      "fake Surf",
    ],
  },
  "examples/demo/README.md": {
    shell: [tc(cli.demo)],
    inline: ["doctor --for test"],
    require: [
      "not an assumed registry version",
      "Do not retry an uncertain act.",
      "`observation.v1` smoke signal",
    ],
  },
  "docs/adoption/minimal-cli-smoke-walkthrough.md": {
    shell: [...start, ...generate, ...diagnose, `(umask 077; set -C; ${capture})`, explain],
    inline: [
      cli.inspect,
      cli.preview,
      "preflight.status: blocked",
      "saved.determination.value: verified",
    ],
    require: [
      "Node.js 22+",
      "**not** a claim about npm 0.4.0",
      "No candidate, no run.",
      "neither `ready` nor exit 0 grants it.",
      "preserve the lock and records",
      noRetry,
    ],
  },
  "docs/api/getting-started.md": {
    shell: [
      "npm ci",
      "npm run build",
      `node ./bin/test-capabilities ${cli.catalog}`,
      `node ./bin/test-capabilities ${cli.demo}`,
    ],
    inline: [
      `test-capabilities ${cli.init}`,
      cli.inspect,
      doctor,
      plan,
      "surf explore",
      "surf plan",
      "surf apply",
      "surf flow --file",
      "browser test",
      cli.heal,
    ],
    require: [
      "Node.js 22+",
      "not a published npm 0.4.0 guarantee",
      "recommend 2.20.0+",
      "Bombadil 0.5.0 `test` vs 0.8.1 `browser test`",
      "No candidate means no planned run.",
      "Never retry or supersede an uncertain act.",
      "are unsupported Surf actions.",
      "autonomous flags and prediction config refuse.",
    ],
  },
  "src/TEST-CAPABILITIES-AGENTS.md": {
    inline: [
      cli.catalog,
      cli.inspect,
      doctor,
      plan,
      "test-capabilities test --config <file>",
      "--capture --json",
      "surf flow",
      cli.heal,
    ],
    require: [
      "not a registry version assumption",
      "Never turn a plan, receipt or exit code into proof or permission.",
      "Only with authorization run the exact candidate once.",
      "Stop on unknown outcomes, preserving locks.",
      noRetry,
      "may already act before stopping at submit",
      "`replay` are unsupported.",
      "Quantum and prediction are parked.",
      "Omitting `--dry-run` selects apply.",
      "require separate authorization and an external checkpoint.",
    ],
  },
  "docs/LLM-TESTING-GUIDE.md": {
    shell: [`test-capabilities ${cli.propose}`],
    inline: [
      "surf explore",
      cli.catalog,
      cli.inspect,
      cli.project,
      doctor,
      "preflight.status: ready",
      plan,
      cli.explain.replace("cli.json", "FILE"),
      cli.last,
      "test --json",
      "surf plan",
      "surf apply",
      flow,
      "bombadil test",
      "bombadil browser test",
      terminal,
    ],
    require: [
      "not published npm 0.4.0",
      "exact 0.5.0 `bombadil test` vs 0.8.1 `bombadil browser test`",
      "Quantum and the prediction library are parked.",
      "`authorization_required` still applies to ready plans.",
      "Keep `--expect-plan`",
      "Never rerun to obtain another format.",
      "Exit 0 from `explain` means a report, not a pass.",
      "Preserve artifacts and locks. No retry, clearing, supersession or alternative execution.",
      "Omitting `--dry-run` selects apply.",
    ],
  },
  "prompts/web-tester.md": {
    inline: [
      cli.catalog,
      cli.inspect,
      cli.webPlan,
      cli.webDoctor,
      surfDoctor,
      cli.webCapture,
      cli.webExplain,
      "test --json",
      "surf explore --url URL --depth 1 --json",
      "surf explore",
      "surf explore",
      "{role, name}",
      flow,
      "surf plan",
      "surf apply",
      dialects[0],
      "bombadil test",
      dialects[1],
      "bombadil browser test",
      "browser test-external",
      trace,
    ],
    require: [
      "Don't assume the same behavior in published npm 0.4.0",
      "recommend 2.20.0+, `wait.ready` and `extract`",
      "`web_unprobed` and no candidate",
      "Neither preflight nor plan grants permission.",
      "**separately approved direct test**",
      "Never clear, replay or supersede.",
      "earlier acts may already have occurred before a submit stop.",
      "`surf apply` can fill without submitting.",
      "Surf `assert`, `compare` and `replay` are unsupported.",
      "Neither output nor an applied receipt proves a property.",
      "Fuzzing alone supplies no coverage denominator and cannot verify a run.",
    ],
  },
  "docs/TEST-CAPABILITIES-README.md": {
    inline: ["surf plan", "surf apply", "surf flow", cli.heal, cli.catalog],
    require: [
      "Don't infer features in published npm 0.4.0",
      "Bombadil 0.5.0 or 0.8.1",
      "Neither fuzzer verifies a suite alone.",
      "Quantum and prediction APIs are parked.",
      "Preflight, plans, receipts and process exits are not proof or permission.",
      "Preserve unknown-state locks and stop; never retry an uncertain act.",
    ],
  },
  "docs/api/examples.md": {
    shell: [
      "test-capabilities doctor",
      "test-capabilities doctor --target node",
      "test-capabilities demo",
      `test-capabilities ${cli.demo}`,
      `test-capabilities ${cli.quick}`,
      `test-capabilities ${cli.quick} --json`,
      "TEST_CAPABILITIES_BOMBADIL_BIN=/path/to/bombadil \\",
      fuzz,
      "TEST_CAPABILITIES_BOMBADIL_REPO=/path/to/bombadil-source \\",
      fuzz,
      "export TEST_CAPABILITIES_BOMBADIL_BIN=/path/to/bombadil",
      "npm run bombadil:smoke",
      `${bombadil} --direct-only`,
      `${bombadil} --tc-only`,
      "test-capabilities surf explore --url https://example.com",
      "npm run consumer:smoke",
      "npm run capability:drill -- --surf-mode shim",
      `${drill} --surf-mode shim`,
      `${drill} --surf-mode real`,
      `${drill} --json --surf-mode shim --skip-build`,
    ],
    inline: [
      "coreUseCase.id = 'cli-smoke-observation'",
      "npm run check",
      "just ci",
      "surf doctor --browser chromium",
      "--surf-mode shim",
      "surf doctor",
    ],
    require: [
      "not published npm 0.4.0",
      "Quantum and prediction are parked, not target tests.",
      "# Syntax fixture only; use the approved loopback example from the README.",
      "Legacy 0.5.0 replay shape only, not a recovery path or fresh evidence:",
      "For 0.8.1 use a matching binary trace file instead.",
      "Separate authorization and isolated browser required for real mode",
    ],
  },
};

export const sketch = {
  inline: [],
  require: [
    "Checkout-only design sketch, not a test-capabilities command or sensor.",
    "Do not execute these snippets",
    "`api-fuzzer` is unsupported.",
    "never retry an unknown act.",
  ],
};
guides["prompts/api-tester.md"] = sketch;
guides["prompts/cli-tester.md"] = sketch;

// Standalone switches and references also carry meaning: e.g. confirmation tokens
// are action-specific. They are not runnable examples.
export const references = {
  "README.md":
    "test-capabilities --help --help surf --expect-plan= --capture --target --quick --help-full --version --config --file test cli surf --target surf --quick --quick --submit --confirm-plan --confirm-flow assert compare replay --proposal-output --verification-output --dry-run --checkpoint-ref --proposal-input --version --time-limit --exit-on-violation",
  "examples/demo/README.md": "test-capabilities init plan test explain --help",
  "docs/adoption/minimal-cli-smoke-walkthrough.md":
    "--help doctor demo --expect-plan= --capture --target --quick cli",
  "docs/api/getting-started.md": "--help doctor explain assert compare replay --quick test",
  "src/TEST-CAPABILITIES-AGENTS.md": "--quick explain assert compare replay --dry-run",
  "docs/LLM-TESTING-GUIDE.md":
    "--help surf test doctor --expect-plan --capture --retain-last --json --target surf --quick --quick explain plan --findings-input --dry-run --proposal-input --checkpoint-ref",
  "prompts/web-tester.md":
    "--quick surf --config --file test --a11y-snapshot=required --submit --confirm-flow --confirm-plan assert compare replay --version --time-limit --exit-on-violation",
  "docs/TEST-CAPABILITIES-README.md":
    "--quick --dry-run predict visualize report assert compare replay",
  "docs/api/examples.md": "doctor demo --exit-on-violation --time-limit surf surf",
};

// External examples are checked as data only, never dispatched, even on loopback.
export const externalSuites = [
  `version: '2.0'
name: 'Bombadil Web Exploration'

targets:
  web: 'http://127.0.0.1:3000'
mutation:
  allow_origins: ['http://127.0.0.1:3000']

agents:
  web:
    enabled: true
    type: bombadil
    intensity: normal
    duration: 10s
    bombadil:
      # Leave output_path unset for a private 0.8.1 trace file.
      headers:
        X-Test-Suite: smoke
      instrument_javascript: [files, inline]

intelligence:
  self_healing: false
  prediction: false
  correlation: true
  collective: false

quantum:
  enabled: false

chaos:
  enabled: false
`,
  `agents:
  web:
    type: bombadil
    bombadil:
      reproduce_trace: .tmp/bombadil-traces/smoke/trace.jsonl
`,
];

export const checkoutShell = [
  ...[
    "check",
    "lint",
    "fix",
    "structure:check",
    "contract:sync",
    "coverage:ratchet",
    "consumer:smoke",
    "truth:gate",
    "release:check",
  ].map((script) => `npm run ${script}`),
  "npm test",
  ...[
    "test:property",
    "test:behavior",
    "test:ci-targeted",
    "capability:drill -- --surf-mode shim",
    "root-cause:corpus",
    "runtime-diagnostic:corpus",
    "bombadil:smoke",
    "docs:list",
    "docs:list:workspace",
  ].map((script) => `npm run ${script}`),
  `${drill} --surf-mode shim`,
  `${drill} --json --surf-mode shim --skip-build`,
  "npm run root-cause:corpus",
  "npm run runtime-diagnostic:corpus",
  "npm run --silent root-cause:corpus -- --json",
  "npm run --silent runtime-diagnostic:corpus -- --json",
  "npm run bombadil:smoke",
  ...["--skip-build", "--direct-only", "--tc-only", "--keep-temp"].map(
    (flag) => `${bombadil} ${flag}`,
  ),
];

export const refusedOptions = [
  "--autonomous",
  "--self-heal",
  "--predict",
  "--fail-threshold high",
  "--upload-artifacts",
  "--report dir",
];
