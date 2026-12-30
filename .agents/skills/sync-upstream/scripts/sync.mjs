import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const git = (cwd, ...args) =>
  NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
// The main checkout, also when this file runs from the sync worktree.
const root = NodePath.dirname(NodePath.resolve(here, git(here, "rev-parse", "--git-common-dir")));
const tree = NodePath.join(NodePath.dirname(root), "t3code-sync");
const branch = "sync/upstream";
const budget = "apps/server/src/provider/agentContextBudget.json";
const catalogs = "apps/*/src/i18n/translations/*.json";
const settledByScript = /\/i18n\/translations\/|agentContextBudget\.json$/;
const signature = "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>";

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const run = (cwd, command, args, { quiet = false } = {}) => {
  const started = Date.now();
  const bin = `${NodePath.join(cwd, "node_modules/.bin")}:${NodePath.join(root, "node_modules/.bin")}`;
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (!quiet) {
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(
      `${result.status === 0 ? "ok  " : "FAIL"} ${command} ${args.join(" ").slice(0, 80)} (${seconds}s)`,
    );
  }
  return { ok: result.status === 0, output };
};

const mustRun = (cwd, command, args) => {
  const result = run(cwd, command, args);
  if (!result.ok) fail(result.output.slice(-6000));
};

const conflictsIn = (cwd) =>
  git(cwd, "diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean);
const count = (range) => git(root, "rev-list", "--count", range);
const requireTree = () => NodeFS.existsSync(tree) || fail("No sync in progress. Run start first.");

function status() {
  git(root, "fetch", "--quiet", "upstream", "main");
  console.log(`upstream has ${count("dev..upstream/main")} commits dev lacks`);
  const merge = NodeChildProcess.spawnSync(
    "git",
    ["merge-tree", "--write-tree", "--name-only", "--no-messages", "dev", "upstream/main"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  const files = merge.stdout.trim().split("\n").slice(1).filter(Boolean);
  const left = files.filter((file) => !settledByScript.test(file));
  console.log(
    `${files.length} files conflict, ${files.length - left.length} settled by the script`,
  );
  for (const file of left) console.log(`  ${file}`);
}

function start(target = "upstream/main", from = "dev") {
  if (NodeFS.existsSync(tree)) fail(`${tree} exists. Finish or abort that sync first.`);
  if (from === "dev" && git(root, "status", "--porcelain")) {
    fail(
      "The main checkout has uncommitted changes. Commit them first, so the sync includes them.",
    );
  }
  if (target === "upstream/main") git(root, "fetch", "--quiet", "upstream", "main");
  if (count(`${from}..${target}`) === "0") return console.log("Already up to date.");
  git(root, "worktree", "add", "--quiet", tree, "-b", branch, from);

  const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-sync-"));
  const attributes = NodePath.join(scratch, "attributes");
  NodeFS.writeFileSync(attributes, `${catalogs} merge=t3-catalog\n${budget} merge=t3-theirs\n`);
  const driver = `"${process.execPath}" "${NodePath.join(here, "merge-json.mjs")}" %O %A %B %P`;
  const merge = NodeChildProcess.spawnSync(
    "git",
    [
      "-c",
      `core.attributesFile=${attributes}`,
      "-c",
      `merge.t3-catalog.driver=${driver}`,
      "-c",
      "merge.t3-theirs.driver=cp %B %A",
      "-c",
      "rerere.enabled=true",
      "-c",
      "merge.conflictStyle=diff3",
      "merge",
      "--no-commit",
      "--no-ff",
      target,
    ],
    { cwd: tree, encoding: "utf8" },
  );
  NodeFS.rmSync(scratch, { recursive: true });
  const notes = `${merge.stdout}${merge.stderr}`.split("\n");
  for (const line of notes)
    if (/both sides changed|Resolved '|^fatal|^error/.test(line)) console.log(line);
  if (
    !NodeFS.existsSync(git(tree, "rev-parse", "--path-format=absolute", "--git-path", "MERGE_HEAD"))
  ) {
    abort();
    fail("The merge did not start. Nothing was changed.");
  }

  const conflicts = conflictsIn(tree);
  console.log(`Merging ${count(`${from}..${target}`)} commits in ${tree}`);
  console.log(
    conflicts.length === 0 ? "No conflict left." : `${conflicts.length} files to resolve:`,
  );
  for (const file of conflicts) console.log(`  ${file}`);
  if (conflicts.length > 0) console.log(git(tree, "diff"));
}

function recordBudget() {
  const test = ["test", "run", "apps/server/src/provider/AgentContextBudget.test.ts"];
  const first = run(tree, "vp", test, { quiet: true });
  if (first.ok) return;
  const plain = first.output.replace(/\u001B\[[0-9;]*m/g, "");
  let text = NodeFS.readFileSync(NodePath.join(tree, budget), "utf8");
  for (const [, key, bytes] of plain.matchAll(/^\s*\+\s+"(\w+Bytes)": (\d+)/gm)) {
    text = text.replace(new RegExp(`("${key}": )\\d+`), `$1${bytes}`);
  }
  NodeFS.writeFileSync(NodePath.join(tree, budget), text);
  mustRun(tree, "vp", test);
}

function verify(installOnly) {
  requireTree();
  mustRun(tree, "vp", ["i"]);
  if (installOnly) return;
  const marked = NodeChildProcess.spawnSync(
    "git",
    ["grep", "-lE", "^(<<<<<<<|>>>>>>>|\\|\\|\\|\\|\\|\\|\\|) "],
    {
      cwd: tree,
      encoding: "utf8",
    },
  ).stdout.trim();
  if (marked) fail(`Conflict markers left in:\n${marked}`);

  const mergeHead = git(tree, "rev-parse", "--path-format=absolute", "--git-path", "MERGE_HEAD");
  if (!NodeFS.existsSync(mergeHead) && count(`${branch}..upstream/main`) !== "0") {
    console.log("Note: upstream has moved on since start. The next sync brings the rest.");
  }

  recordBudget();
  const changed = git(tree, "diff", "--name-only", "--diff-filter=AM", "upstream/main").split("\n");
  mustRun(tree, "vp", ["fmt", "--no-error-on-unmatched-pattern", ...changed]);
  git(tree, "add", "--all");
  if (git(tree, "status", "--porcelain")) {
    const message = ["-m", "chore: merge upstream T3 Code main", "-m", signature];
    mustRun(tree, "git", ["-c", "rerere.enabled=true", "commit", "--quiet", ...message]);
  }

  const checks = run(tree, "vp", ["run", "check:changed", "upstream/main"]);
  const lines = checks.output.split("\n");
  if (!checks.ok)
    fail(
      lines
        .filter((line) => /FAIL|Error|^ {2}x |fail /.test(line))
        .slice(0, 80)
        .join("\n"),
    );
  console.log("Ready. Run finish.");
}

function finish() {
  requireTree();
  if (git(tree, "status", "--porcelain")) fail("The sync has uncommitted changes. Run verify.");
  if (git(root, "branch", "--show-current") !== "dev") fail("The main checkout is not on dev.");
  mustRun(root, "git", ["merge", "--ff-only", "--quiet", branch]);
  mustRun(root, "vp", ["i"]);
  git(root, "worktree", "remove", tree);
  git(root, "branch", "--delete", branch);
  console.log(`dev is at ${git(root, "log", "-1", "--format=%h %s")}. Not pushed.`);
}

function abort() {
  requireTree();
  git(root, "worktree", "remove", "--force", tree);
  git(root, "branch", "--delete", "--force", branch);
}

const [command, ...rest] = process.argv.slice(2);
if (command === "status") status();
else if (command === "start") start(...rest);
else if (command === "verify") verify(rest.includes("--install-only"));
else if (command === "finish") finish();
else if (command === "abort") abort();
else fail("Usage: sync.mjs status | start | verify [--install-only] | finish | abort");
