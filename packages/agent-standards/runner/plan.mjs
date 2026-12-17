import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { dirname, matchesGlob } from "node:path";
import { comparison } from "./preflight.mjs";
import { z } from "zod";
import input from "./policy.mjs";

const actions = z.enum([
  "standards.owner",
  "lint.owner",
  "types.owner",
  "tests.owner",
  "consumers.affected",
  "standards.registration",
  "tests.boundaries",
  "tests.catalog",
  "eve.inspectMount",
  "tests.access",
  "smoke.workflow",
  "tests.configAccess",
  "evals.discoverOwner",
  "evals.recommend",
  "smoke.signedSlack",
  "verify.standalone",
  "tests.backend",
  "tests.deploymentConsumers",
  "tests.view",
  "full",
  "tests.isolatedChanged",
  "tests.scheduleAccess",
  "tests.selectedHost",
  "docs.links",
]);
const list = z.array(z.string().min(1));
const paths = z
  .array(
    z
      .string()
      .regex(/^[\w./*-]+$/)
      .refine((p) => !p.startsWith("/") && !p.includes("..")),
  )
  .nonempty();
const tasks = z.array(actions).nonempty();
const schema = z
  .strictObject({
    schemaVersion: z.literal(1),
    unknownPath: z.literal("full"),
    merge: z.literal("union"),
    workspaceDefaults: z.strictObject({ agent: tasks, package: tasks }),
    ownerOnlyPaths: paths,
    full: list.nonempty(),
    targets: z.record(z.string(), list.nonempty()),
    buildDependencies: list,
    eve: z.strictObject({
      host: z.string().optional(),
      stage: z.string().optional(),
      command: list.nonempty().optional(),
    }),
    ci: z.strictObject({
      docs: paths,
      focused: paths,
      gates: z.array(
        z.strictObject({
          task: z.enum(["smoke.signedSlack", "smoke.workflow", "verify.standalone", "scaffold.smoke"]),
          target: z.string(),
          paths: list,
          exclude: list.optional(),
        }),
      ),
    }),
    routes: z
      .array(
        z
          .strictObject({
            id: z.string().min(1),
            paths: paths.optional(),
            add: tasks,
            whenFact: z
              .enum(["workflowEntryChanged", "slackAuthorizationChanged", "unverifiedRegistryChange"])
              .optional(),
            unlessFact: z.literal("onlyNewWorkspaceAndLink").optional(),
          })
          .refine((r) => !!r.paths !== !!r.whenFact),
      )
      .nonempty(),
    boundaries: z.strictObject({
      sharedTools: list,
      standalone: z.boolean(),
      allowBackendTools: z.boolean(),
      exclude: list,
      packageDependencies: z.record(z.string(), list).optional(),
      generated: list.optional(),
    }),
    integrations: z.record(
      z.string(),
      z.strictObject({ slack: z.string().optional(), workflow: z.string().optional() }),
    ),
  })
  .refine((c) => new Set(c.routes.map((r) => r.id)).size === c.routes.length, "Duplicate route");
export function validate(data) {
  const config = schema.parse(data);
  if (!config.routes.some((route) => route.add.includes("tests.isolatedChanged")))
    throw Error("The independence standard requires a changed-case route");
  for (const [kind, defaults] of Object.entries(config.workspaceDefaults)) {
    for (const task of ["standards.owner", "lint.owner", "types.owner", "tests.owner"])
      if (!defaults.includes(task)) throw Error("Missing " + kind + " default " + task);
  }
  return config;
}
export const policy = validate(input);

export function workspaces() {
  const { workspaces } = JSON.parse(readFileSync("package.json", "utf8"));
  return globSync(workspaces.map((w) => w + "/package.json")).map((file) => {
    const pkg = JSON.parse(readFileSync(file, "utf8"));
    return {
      dir: dirname(file),
      name: pkg.name,
      scripts: pkg.scripts ?? {},
      deps: Object.keys({
        ...pkg.dependencies,
        ...pkg.devDependencies,
        ...pkg.peerDependencies,
      }),
    };
  });
}

export function onlyWorkspaceLinks(before, after, added) {
  if (!added.length || !before?.packages || !after?.packages) return false;
  const previous = structuredClone(after);
  for (const dir of added) {
    const name = previous.packages[dir]?.name;
    const link = "node_modules/" + name;
    if (
      before.packages[dir] ||
      before.packages[link] ||
      !name ||
      !isDeepStrictEqual(previous.packages[link], { resolved: dir, link: true })
    )
      return false;
    if (
      previous.packages.deployment?.dependencies?.[name] === "*" &&
      !before.packages.deployment?.dependencies?.[name]
    )
      delete previous.packages.deployment.dependencies[name];
    delete previous.packages[dir];
    delete previous.packages[link];
  }
  return isDeepStrictEqual(previous, before);
}

// Narrow only a simple addition to the existing list. Any other edit to
// install(), including removing or reordering an old entry, needs full coverage.
export function additiveRegistry(before, after, added) {
  if (!added.length || !before) return false;
  for (const dir of added) {
    if (!/^agents\/[a-z][a-z0-9-]*$/.test(dir)) return false;
    const line = after.split("\n").find((l) => l.includes('"../' + dir + '/host"'));
    const match = line?.match(/^import \{ (installation|install) as (\w+) \} from "[^"]+";$/);
    if (!match) return false;
    const entry = match[2] + (match[1] === "install" ? "(query)" : "");
    const list = after.match(/return \[([^\]]*)\];/);
    if (!list) return false;
    const items = list[1]
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    if (items.filter((x) => x === entry).length !== 1) return false;
    after = after
      .replace(line + "\n", "")
      .replace(list[0], "return [" + items.filter((x) => x !== entry).join(", ") + "];");
  }
  return after === before;
}

function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });
}
export function changes(base, pathsOnly = false, ci = false) {
  if (base?.startsWith("-")) throw Error("Invalid base");
  const committed = ci ? comparison(base) : undefined;
  const revision =
    committed?.revision ?? (base ? git("merge-base", "HEAD", base).trim() : git("rev-parse", "HEAD").trim());
  const files = committed?.files ?? [
    ...new Set(
      [
        ...git("diff", "--no-renames", "--name-only", "-z", revision, "--").split("\0"),
        ...git("ls-files", "--others", "--exclude-standard", "-z").split("\0"),
      ].filter(Boolean),
    ),
  ];
  if (pathsOnly) return { files };
  const facts = new Map();
  const old = (file) => {
    try {
      return git("show", revision + ":" + file);
    } catch {
      return "";
    }
  };
  const added = files
    .filter((p) => /^agents\/[^/]+\/package\.json$/.test(p) && !old(p) && existsSync(p))
    .map(dirname);
  const registry = "deployment/agents.config.ts";
  if (files.includes(registry) && !additiveRegistry(old(registry), readFileSync(registry, "utf8"), added))
    facts.set(registry, ["unverifiedRegistryChange"]);
  const manifest = "deployment/package.json";
  if (added.length && files.includes(manifest)) {
    const deps = JSON.parse(readFileSync(manifest, "utf8"));
    for (const dir of added) {
      const { name } = JSON.parse(readFileSync(dir + "/package.json", "utf8"));
      if (deps.dependencies[name] === "*") delete deps.dependencies[name];
    }
    if (isDeepStrictEqual(deps, JSON.parse(old(manifest)))) facts.set(manifest, ["onlyNewWorkspaceAndLink"]);
  }
  if (files.includes("package-lock.json")) {
    if (
      onlyWorkspaceLinks(
        JSON.parse(old("package-lock.json")),
        JSON.parse(readFileSync("package-lock.json", "utf8")),
        added,
      )
    )
      facts.set("package-lock.json", ["onlyNewWorkspaceAndLink"]);
  }
  for (const file of files.filter((p) => /^agents\/[^/]+\/.*\.tsx?$/.test(p))) {
    const text = old(file) + "\n" + (existsSync(file) ? readFileSync(file, "utf8") : "");
    const flags = [];
    if (!file.includes("/tests/") && /["']use workflow["']|defineWorkflowTool/.test(text))
      flags.push("workflowEntryChanged");
    if (/\/(host\/.*(access|auth|workspace)|config)\.ts$/.test(file) && /slack/i.test(text))
      flags.push("slackAuthorizationChanged");
    facts.set(file, flags);
  }
  return { files, facts };
}

export function plan({
  files = [],
  facts = new Map(),
  owner,
  standards = false,
  all = false,
  work = workspaces(),
}) {
  const jobs = new Map();
  function add(task, target, reason) {
    const script = { "lint.owner": "lint", "types.owner": "typecheck", "tests.owner": "test" }[task];
    const pkg = work.find((w) => w.dir === target);
    if (script && target.startsWith("packages/") && pkg?.scripts && !pkg.scripts[script]) return;
    const id = task + ":" + target;
    if (!jobs.has(id)) jobs.set(id, { task, target, reasons: [] });
    const { reasons } = jobs.get(id);
    if (!reasons.includes(reason)) reasons.push(reason);
  }
  function select(dir, reason) {
    const kind = dir.startsWith("agents/") ? "agent" : "package";
    for (const task of policy.workspaceDefaults[kind]) {
      if (task !== "consumers.affected") add(task, dir, reason);
      else {
        const seen = new Set([dir]);
        for (const parent of seen) {
          const dep = work.find((w) => w.dir === parent);
          for (const consumer of work.filter((w) => w.deps.includes(dep.name) && !seen.has(w.dir))) {
            seen.add(consumer.dir);
            if (consumer.dir.startsWith("agents/") || consumer.dir.startsWith("packages/"))
              for (const check of policy.workspaceDefaults.agent) add(check, consumer.dir, "uses " + parent);
            else add("consumer", consumer.dir, "uses " + parent);
          }
        }
      }
    }
  }
  if (standards) {
    add("standards.owner", owner ?? "", "explicit standards");
    add("lint.owner", owner ?? "", "explicit standards");
    if (!owner) add("standards.registration", "", "all registrations");
  } else if (all) add("full", "", "repository verification");
  else if (owner) select(owner, "explicit scope");
  else
    for (const path of files) {
      const match = work.find((w) => path.startsWith(w.dir + "/"));
      const dir = match?.dir ?? "";
      const agent = dir.startsWith("agents/");
      const flags = facts.get(path) ?? [];
      const docs = path.endsWith(".md") && !path.includes("/agent/");
      const ordinary = policy.ownerOnlyPaths.some((g) => matchesGlob(path, g));
      const routes = policy.routes.filter((r) =>
        r.whenFact ? flags.includes(r.whenFact) : r.paths.some((g) => matchesGlob(path, g)),
      );
      if ((!ordinary && !routes.length) || (!match && /^(agents|packages)\//.test(path)))
        add(policy.unknownPath, "", "unknown or removed owner: " + path);
      if (!match && path.startsWith("agents/")) continue;
      if (!docs && (agent || dir.startsWith("packages/"))) select(dir, path);
      for (const route of routes) {
        if (route.unlessFact && flags.includes(route.unlessFact)) continue;
        for (const task of route.add) {
          const target = ["tests.isolatedChanged", "docs.links"].includes(task)
            ? path
            : [
                  "full",
                  "standards.registration",
                  "tests.backend",
                  "tests.deploymentConsumers",
                  "tests.view",
                  "tests.selectedHost",
                ].includes(task)
              ? ""
              : agent
                ? dir
                : "";
          add(task, target, route.id);
        }
      }
    }
  // An isolated registration delta can inspect only the changed mounts.
  // A registry-only edit requires a full check to resolve removed or reordered entries.
  for (const task of ["tests.boundaries", "tests.catalog", "eve.inspectMount"]) {
    if (jobs.has(task + ":") && [...jobs.values()].some((j) => j.task === task && j.target))
      jobs.delete(task + ":");
  }
  if (jobs.has("eve.inspectMount:")) add("full", "", "unresolved registry change");
  if (jobs.has("full:")) {
    // Drop redundant work before reporting. Full verification covers every
    // workspace but does not execute external integration fixtures.
    const extra = [
      "smoke.signedSlack",
      "smoke.workflow",
      "verify.standalone",
      "tests.selectedHost",
      "tests.isolatedChanged",
      "evals.recommend",
      "docs.links",
    ];
    return [jobs.get("full:"), ...[...jobs.values()].filter((job) => extra.includes(job.task))];
  }
  return [...jobs.values()];
}

// A change must match both the path allowlist and supported job types.
// Everything else keeps full CI, including ambiguous registration or access changes.
export function eligible(files, jobs) {
  const allowed = [
    ...policy.workspaceDefaults.agent,
    "tests.isolatedChanged",
    "evals.discoverOwner",
    "evals.recommend",
    "tests.catalog",
    "eve.inspectMount",
    "tests.access",
    "smoke.workflow",
  ];
  return (
    !!files?.length &&
    jobs.length > 0 &&
    files.every((file) => policy.ci.focused.some((pattern) => matchesGlob(file, pattern))) &&
    jobs.every((job) => job.target.startsWith("agents/") && allowed.includes(job.task))
  );
}

export function ciJobs(files, selected) {
  const focused = eligible(files, selected);
  const jobs = focused
    ? [...selected]
    : [
        { task: "full", target: "", reasons: ["full CI"] },
        ...selected.filter((job) =>
          [
            "tests.isolatedChanged",
            "smoke.workflow",
            "smoke.signedSlack",
            "tests.selectedHost",
            "verify.standalone",
          ].includes(job.task),
        ),
      ];
  for (const { task, target, paths, exclude = [] } of policy.ci.gates) {
    if (
      focused &&
      !files.some(
        (file) => paths.some((p) => matchesGlob(file, p)) && !exclude.some((p) => matchesGlob(file, p)),
      )
    )
      continue;
    if (!jobs.some((job) => job.task === task && (!job.target || job.target === target)))
      jobs.push({ task, target, reasons: [focused ? "affected integration" : "full CI"] });
  }
  return jobs;
}

export function options(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      agent: { type: "string" },
      package: { type: "string" },
      changed: { type: "boolean" },
      ci: { type: "boolean" },
      base: { type: "string" },
      isolate: { type: "boolean" },
      plan: { type: "boolean" },
      json: { type: "boolean" },
    },
  });
  if (
    [values.agent, values.package, values.changed, values.ci].filter((x) => x !== undefined).length > 1 ||
    (values.base && !values.changed && !values.ci) ||
    (values.isolate && !values.changed)
  )
    throw Error("Use one scope: --agent, --package or --changed [--base ref]");
  return values;
}
