import { checkDefinitions } from "../definitions.mjs";
import { checkGuidance } from "./guidance.mjs";
import { join } from "node:path";
import { summaryFile } from "./config.mjs";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { checkLinks } from "./preflight.mjs";
import { changes, ciJobs, eligible, options, plan, policy, workspaces } from "./plan.mjs";
import { rules } from "@melon/agent-standards/rules";
import { isolate } from "./case.mjs";
import assert from "node:assert/strict";

const directMode = ["host", "evals"].includes(process.argv[2]) ? process.argv[2] : undefined;
if (directMode) process.argv.splice(2, 1, "--agent");
const standards = process.argv[2] === "standards";
const flags = options(process.argv.slice(standards ? 3 : 2));
if (standards && flags.changed) throw Error("Use standards with an explicit workspace or the repository");
const work = workspaces();
const id = flags.agent ?? flags.package;
const owner = id === undefined ? undefined : (flags.agent !== undefined ? "agents/" : "packages/") + id;
if (owner && !work.some((w) => w.dir === owner)) throw Error("Unknown workspace " + owner);
let delta = {};
let fallback;
if (flags.changed || flags.ci) {
  try {
    delta = changes(flags.base, false, flags.ci);
  } catch (error) {
    fallback = "Could not determine impact. Running all checks. " + error.message;
  }
}
const selected = plan({
  owner,
  standards,
  work,
  ...delta,
  all: !!fallback || (!owner && !flags.changed && !flags.ci),
});
const jobs = directMode
  ? [
      {
        task: directMode === "host" ? "eve.inspectMount" : "evals.discoverOwner",
        target: owner,
        reasons: ["explicit scope"],
      },
    ]
  : flags.ci
    ? ciJobs(delta.files, selected)
    : flags.isolate && !fallback
      ? selected.filter((job) => job.task === "tests.isolatedChanged")
      : selected;
const review = rules
  .filter((r) => r.enforcement === "review")
  .map((r) => ({ id: r.id, question: r.question }));
const outsideScope = owner
  ? (() => {
      try {
        return changes(undefined, true).files.filter((file) => !file.startsWith(owner + "/"));
      } catch {
        return undefined;
      }
    })()
  : undefined;
const report = {
  outsideScope,
  eligible: eligible(delta.files, selected),
  rules: rules.map((r) => r.id),
  executed: [],
  scope: owner ?? (flags.ci ? "ci" : flags.changed ? "changed" : "all"),
  fallback,
  jobs,
  review,
  results: [],
};
const log = (...args) => {
  if (!flags.json) console.log(...args);
};
if (outsideScope?.length) log("Outside explicit scope:", outsideScope.join(", "));
if (fallback) log(fallback);
for (const { task, target, reasons } of jobs) log(task, target, "—", reasons.join(", "));
if (!jobs.length) log("No matching changes");
if (flags.ci && !flags.plan && !flags.json && summaryFile) {
  const title = report.eligible ? "Focused verification" : "Full verification";
  const tasks = [...new Set(jobs.map((job) => job.task))];
  appendFileSync(summaryFile, "### " + title + "\n" + tasks.join(", ") + "\n");
}
const run = (binary, ...args) =>
  execFileSync(binary, args, { stdio: flags.json ? ["ignore", 2, 2] : "inherit" });
const npm = (...args) => run("npm", "run", ...args);

const seen = new Set();
let checks;
async function standardsFor(dir) {
  if (!checks) {
    const { workspaceChecks } = await import("@melon/agent-standards");
    checks = workspaceChecks(process.cwd(), policy.boundaries);
  }
  if (dir === "registration") return checks.checkMounts();
  for (const w of work.filter((w) => w.dir.startsWith("agents/") && (!dir || dir === w.dir)))
    checks.checkLayout(w.dir);
  if (dir) checks.checkOwner(dir);
  else checks.checkAll();
}
function once(key, fn) {
  if (seen.has(key)) return { status: "included", group: key };
  seen.add(key);
  return fn();
}
function verifyWorkspace(dir) {
  const pkg = work.find((w) => w.dir === dir);
  const scripts = ["lint", "typecheck", "test"].filter((k) => pkg.scripts[k]);
  assert.ok(
    scripts.length && (!dir.startsWith("agents/") || scripts.length === 3),
    "Missing workspace checks in " + dir,
  );
  // Only tasks that exist in the owner. Turbo runs these concurrently.
  // Deployment type checks consume the built extension declarations.
  if (policy.buildDependencies.includes(dir))
    run("node_modules/.bin/turbo", "run", "build", "--filter=" + pkg.name + "^...");
  const args = ["run", ...scripts, "--only", "--filter=" + pkg.name];
  // App tasks with --only lack the graph edges to their installed extensions.
  if (dir.startsWith("apps/") || dir === "deployment") args.push("--force");
  if (!flags.json) return run("node_modules/.bin/turbo", ...args);
  let output;
  try {
    output = execFileSync("node_modules/.bin/turbo", [...args, "--summarize"], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (error) {
    console.error(error.stdout);
    throw error;
  }
  const summary = output.match(/Summary:\s+(.+\.json)/)?.[1];
  assert.ok(summary, "Missing Turbo summary");
  const { tasks } = JSON.parse(readFileSync(summary, "utf8"));
  assert.deepEqual(tasks.map((t) => t.taskId).sort(), scripts.map((s) => pkg.name + "#" + s).sort());
  for (const t of tasks) report.executed.push({ id: t.taskId, cache: t.cache.status });
  return { group: "workspace:" + dir };
}
function fullCheck() {
  for (const step of policy.full) npm(step);
  if (!policy.eve.stage) return;
  for (const { dir } of work.filter(
    (w) => w.dir.startsWith("agents/") && !existsSync(w.dir + "/host/eve/evals"),
  ))
    inspect(dir, "evals");
}
function inspect(dir, mode) {
  const args =
    mode === "info" && policy.eve.host
      ? [policy.eve.host, dir.slice(7)]
      : [
          "--import",
          "tsx",
          join(import.meta.dirname, "inspect.mjs"),
          dir.slice(7),
          mode,
          policy.eve.stage ?? "",
          ...(policy.eve.command ?? []),
        ];
  const result = JSON.parse(
    execFileSync(process.execPath, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }),
  );
  log(result);
  return result;
}
async function execute({ task, target }) {
  if (task === "full") {
    await standardsFor("");
    await standardsFor("registration");
    return fullCheck();
  }
  switch (task) {
    case "standards.owner":
      return once("structural:" + target, () => standardsFor(target));
    case "standards.registration":
      await standardsFor("registration");
      break;
    case "lint.owner":
      if (standards) return npm("lint", ...(target ? ["-w", target] : []));
      return once("workspace:" + target, () => verifyWorkspace(target));
    case "types.owner":
    case "tests.owner":
    case "tests.configAccess":
    case "tests.access":
    case "tests.scheduleAccess":
      return once("workspace:" + target, () => verifyWorkspace(target));
    case "tests.boundaries":
      if (target) return once("structural:" + target, () => standardsFor(target));
      return standardsFor("");
    case "tests.catalog":
    case "eve.inspectMount":
      if (target) return once("inspect:" + target, () => inspect(target, "info"));
      throw Error("Missing inspection target");
    case "tests.selectedHost":
      for (const { dir } of work.filter((w) => w.dir.startsWith("agents/"))) inspect(dir, "info");
      break;
    case "tests.isolatedChanged":
      if (existsSync(target)) return { isolated: isolate(target) };
      return { status: "deleted" };
    case "evals.discoverOwner": {
      const result = inspect(target, "evals");
      if (
        result.status !== "discovered" &&
        delta.files?.some((file) => file.startsWith(target + "/") && file.endsWith(".eval.ts"))
      )
        throw Error("No evaluation cases found for " + target);
      return result;
    }
    case "evals.recommend":
      log("Review affected judgments separately. No live model calls.");
      return { status: "review" };
    case "consumer":
      return once("workspace:" + target, () => verifyWorkspace(target));
    case "tests.backend":
    case "tests.deploymentConsumers":
    case "tests.view": {
      const targets = policy.targets[task];
      assert.ok(targets?.length, "Missing workspace targets for " + task);
      for (const dir of targets) once("workspace:" + dir, () => verifyWorkspace(dir));
      break;
    }
    case "smoke.signedSlack":
    case "smoke.workflow": {
      const field = task === "smoke.workflow" ? "workflow" : "slack";
      const names = Object.entries(policy.integrations)
        .filter(([dir, v]) => (!target || dir === target) && v[field])
        .map(([, v]) => v[field]);
      assert.ok(names.length, "No local " + field + " fixture for " + target);
      for (const name of names) once(name, () => npm(name));
      break;
    }
    case "verify.standalone":
      return npm("verify:agent", "--", target.slice(7));
    case "scaffold.smoke":
      return npm("check:benchmark", "--", "--smoke");
    case "docs.links":
      return checkLinks(target);
    default:
      throw Error("Unimplemented task " + task);
  }
}

if (!flags.plan) {
  checkDefinitions(process.cwd());
  if (!directMode) checkGuidance();
  for (const job of jobs) {
    const start = performance.now();
    const result = { task: job.task, target: job.target, status: "passed" };
    try {
      Object.assign(result, await execute(job));
    } catch (error) {
      result.status = "failed";
      result.message = error.message;
      console.error(error.message);
      process.exitCode = 1;
    }
    report.results.push({ ...result, durationMs: Math.round(performance.now() - start) });
    if (process.exitCode) break;
  }
}
if (flags.json) console.log(JSON.stringify(report));
