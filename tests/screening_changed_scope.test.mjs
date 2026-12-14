import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const common = fileURLToPath(new URL("../scripts/screening/ts-quality-common.sh", import.meta.url));
const source = "src/example.ts";
const original = "// first\n// second\nexport const value = 0;\n";
const committed = original.replace("value = 0", "value = 1");

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), "tc-screening-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // Don't inherit the caller's Git index, hooks or diff settings.
  const env = { PATH: process.env.PATH, HOME: root, TMPDIR: tmpdir(), GIT_CONFIG_NOSYSTEM: "1" };
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: root, env, encoding: "utf8" });
  const git = (...args) => run("git", ...args);
  const write = (file, contents) => writeFileSync(path.join(root, file), contents);
  function diff(paths = source) {
    run(
      "bash",
      "-c",
      'source "$1"; TEST_CAPABILITIES_ROOT=$PWD; write_changed_scope_diff "$2" .git/changed.diff',
      "bash",
      common,
      paths,
    );
    return readFileSync(path.join(root, ".git/changed.diff"), "utf8");
  }
  git("init", "-q", "-b", "main");
  git("config", "user.name", "fixture");
  git("config", "user.email", "fixture@example.com");
  mkdirSync(path.join(root, "src"));
  write(source, original);
  git("add", source);
  git("commit", "-qm", "base");
  return { git, write, diff };
}

function branchWithChange(t) {
  const repo = fixture(t);
  repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
  repo.write(source, committed);
  repo.git("commit", "-qam", "change value on line 3");
  return repo;
}

test("screening locates committed changes after staged and unstaged insertions", (t) => {
  const { git, write, diff } = branchWithChange(t);
  write(source, `// staged\n${committed}`);
  git("add", source);
  write(source, `// unstaged\n// staged\n${committed}`);

  const patch = diff();
  assert.match(patch, /^@@ -3 \+5 @@.*\n-export const value = 0;\n\+export const value = 1;$/m);
  assert.equal(patch, git("diff", "--no-ext-diff", "--unified=0", "origin/main", "--", source));
});

test("screening preserves clean base...HEAD bytes", (t) => {
  const { git, diff } = branchWithChange(t);
  assert.equal(
    diff(),
    git("diff", "--no-ext-diff", "--unified=0", "origin/main...HEAD", "--", source),
  );
});

test("screening appends the synthetic untracked hunk after tracked changes", (t) => {
  const { write, diff } = branchWithChange(t);
  const tracked = diff();
  write("src/new.ts", "// new\nexport const added = true;");
  assert.equal(
    diff(`${source},src/new.ts`),
    `${tracked}diff --git a/src/new.ts b/src/new.ts
new file mode 100644
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
`,
  );
});

test("screening still compares against HEAD when there is no remote or parent", (t) => {
  const { git, write, diff } = fixture(t);
  write(source, committed);
  assert.equal(diff(), git("diff", "--no-ext-diff", "--unified=0", "HEAD", "--", source));
});
