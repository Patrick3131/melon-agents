import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const sections = {
  agent: ["Mission", "Responsibilities", "Collaboration", "Boundaries", "What good looks like", "References"],
  team: ["Mission", "Objectives", "Collaboration", "References"],
};
const read = file => readFileSync(file, "utf8");
const todo = /^(?:TODO|TBD|FIXME)\b/i;
const workedCases = "references/good.md";

// Keep the worked examples available to evals and file readers, out of the role prompt.
function casesFrom(good) {
  function part(markdown, level, title, label) {
    const headings = [...markdown.matchAll(/^(#{1,3}) (.+)$/gm)].filter(m => m[1].length <= level);
    const matches = headings.filter(m => m[1].length === level && m[2].trim() === title);
    const heading = matches[0];
    const end = headings[headings.indexOf(heading) + 1]?.index;
    const value = heading && markdown.slice(heading.index + heading[0].length, end).trim();
    if (matches.length !== 1 || !value || todo.test(value) || /^(?:placeholder\b|\.{3}$|…$)/i.test(value))
      throw Error(workedCases + ": missing, duplicate or incomplete " + label);
    return value;
  }
  const cases = ["Example", "Contrast"].map(title => {
    const section = part(good, 2, title, title);
    return {
      input: part(section, 3, "Input", title + " / Input"),
      expected: part(section, 3, "Expected", title + " / Expected"),
    };
  });
  if (cases[0].input === cases[1].input) throw Error(workedCases + ": Contrast / Input must differ from Example / Input");
  return cases;
}

function field(line, key) {
  if (!line?.startsWith(key + ": ")) throw Error("expected " + key + " in frontmatter");
  const raw = line.slice(key.length + 2).trim();
  const value = raw.startsWith('"') ? JSON.parse(raw) : raw;
  if (typeof value !== "string" || !value.trim() || /[\r\n]/.test(value) || todo.test(value))
    throw Error("invalid " + key);
  return value.trim();
}

export function parseDefinition(text, kind) {
  const [, header, body] = /^---\n([\s\S]+?)\n---\n([\s\S]+)$/.exec(text.replaceAll("\r\n", "\n")) ?? [];
  if (!header) throw Error("expected frontmatter and instructions");
  const lines = header.split("\n");
  const name = field(lines[0], "name");
  if (lines.length !== 2) throw Error("expected two frontmatter fields");
  const headings = [...body.matchAll(/^#{1,2} (.+)$/gm)];
  if (headings.length !== sections[kind].length || body.slice(0, headings[0]?.index).trim())
    throw Error("expected sections in order: " + sections[kind].join(", "));
  for (const [i, title] of sections[kind].entries()) {
    const heading = headings[i];
    const value = body.slice(heading.index + heading[0].length, headings[i + 1]?.index).trim();
    if (heading[1] !== title || !value || todo.test(value)) throw Error("missing or incomplete " + title);
  }
  const instructions = body.trim();
  if (kind === "agent") return { name, description: field(lines[1], "description"), instructions };
  const members = JSON.parse(field(lines[1], "members"));
  if (!Array.isArray(members) || !members.length || members.some(id => typeof id !== "string") ||
      new Set(members).size !== members.length) throw Error("expected unique member paths");
  return { name, members: members.sort(), instructions };
}

function children(root, dir) {
  const path = join(root, dir);
  if (!existsSync(path)) return [];
  if (lstatSync(path).isSymbolicLink()) throw Error("Unexpected linked directory " + dir);
  return readdirSync(path, { withFileTypes: true })
    .filter(entry => {
      if (entry.isSymbolicLink()) throw Error("Unexpected link under " + dir);
      return entry.isDirectory();
    })
    .map(entry => dir + "/" + entry.name).sort();
}

export function directory(members, roles) {
  return members.map(id => {
    const role = roles.get(id);
    if (!role) throw Error("unknown or unmigrated role " + id);
    return { id, name: role.name, description: role.description };
  });
}

function localFile(base, path) {
  let file = base;
  for (const segment of path.split("/")) {
    file = join(file, segment);
    if (lstatSync(file).isSymbolicLink()) throw Error("unexpected link " + path);
  }
  if (!lstatSync(file).isFile()) throw Error("expected file " + path);
  return file;
}

function definition(load, kind) {
  const data = parseDefinition(load(kind + ".md"), kind);
  let good;
  for (const [, ref] of data.instructions.matchAll(/\]\((references\/[^)#\s]+)/g)) {
    if (!/^references\/(?:[\w.-]+\/)*[\w.-]+$/.test(ref) || ref.split("/").some(part => part === "." || part === ".."))
      throw Error("invalid reference " + ref);
    const content = load(ref);
    if (ref === workedCases) good = content.replaceAll("\r\n", "\n");
  }
  if (kind === "team") return data;
  const references = data.instructions.split(/^#{1,2} References$/m)[1];
  if (good === undefined || !/\]\(references\/good\.md[#)]/.test(references))
    throw Error("link " + workedCases + " from References");
  return { ...data, good, cases: casesFrom(good) };
}

// Only direct, pinned vendor archives and local top-level agents can supply
// specialist mounts. Never execute package code during pre-install checks.
function vendoredRole(root, source) {
  const spec = JSON.parse(read(join(root, "package.json"))).dependencies?.[source];
  if (typeof spec !== "string" || !/^file:vendor\/[\w.-]+\.tgz$/.test(spec))
    throw Error("expected a local agent or vendored role package");
  const archive = localFile(root, spec.slice(5));
  const load = path => execFileSync("tar", ["-xOf", archive, "package/" + path],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return definition(load, "agent");
}

export function checkDefinitions(root, { write = false, warn = console.warn } = {}) {
  const file = join(root, "legacy-agents.json");
  const entries = existsSync(file) ? JSON.parse(read(file)) : [];
  if (!Array.isArray(entries) || new Set(entries).size !== entries.length) throw Error("Invalid legacy-agents.json");
  const legacy = new Set(entries);
  const errors = [];
  const outputs = [];
  const roles = new Map();
  const cache = new Map();
  function local(dir, kind) {
    if (!cache.has(dir)) cache.set(dir, definition(path => {
      try {
        return read(localFile(root, dir + "/" + path));
      } catch {
        throw Error("invalid reference " + path + " in " + dir);
      }
    }, kind));
    return cache.get(dir);
  }
  function shared(dir) {
    const { source, name } = JSON.parse(read(localFile(root, dir + "/agent.source.json")));
    if (typeof source !== "string") throw Error("invalid role source");
    const key = "package:" + source;
    if (/^agents\/[a-z][a-z0-9-]*$/.test(source)) return mounted(local(source, "agent"), name);
    if (!cache.has(key)) cache.set(key, vendoredRole(root, source));
    return mounted(cache.get(key), name);
  }
  function mounted(role, name) {
    if (name === undefined) return role;
    if (typeof name !== "string" || !name.trim() || /[\r\n]/.test(name)) throw Error("invalid mount name");
    return { ...role, name };
  }
  function generated(output, data) {
    const content = JSON.stringify(data, null, 2) + "\n";
    const dest = join(root, output);
    const stat = lstatSync(dest, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw Error("invalid output " + output);
    if (!stat || read(dest) !== content) {
      if (!write) throw Error("run agent-standards definitions --write and commit " + output);
      outputs.push([dest, content]);
    }
  }
  function inspect(dir, kind, messageSamples = false) {
    const path = dir + "/" + kind + ".md";
    const source = join(root, path);
    const ref = join(root, dir, "agent.source.json");
    const linked = kind === "agent" && existsSync(ref);
    if (kind === "agent" && legacy.delete(dir)) {
      if (linked || existsSync(source)) errors.push("Remove migrated " + dir + " from legacy-agents.json");
      else warn("Legacy role: migrate " + path + " and remove its exception");
      return;
    }
    try {
      if (linked && (existsSync(source) || existsSync(join(root, dir, workedCases)) || !dir.includes("/subagents/")))
        throw Error("only a specialist without its own agent.md may reference another role");
      if (!linked && (!existsSync(source) || !lstatSync(source).isFile())) throw Error("missing definition");
      const data = linked ? shared(dir) : local(dir, kind);
      if (kind === "agent") roles.set(dir, data);
      else data.members = directory(data.members, roles);
      generated(dir + "/" + kind + ".generated.json", data);
      if (messageSamples) {
        const samples = dir + "/examples";
        if (!lstatSync(join(root, samples), { throwIfNoEntry: false })?.isDirectory())
          throw Error("expected examples directory");
        generated(samples + "/input.json", { message: data.cases[0].input });
        generated(samples + "/contrast.json", { message: data.cases[1].input });
      }
    } catch (error) {
      errors.push(path + ": " + error.message);
    }
  }
  for (const dir of children(root, "agents")) {
    const manifest = join(root, dir, "package.json");
    const pkg = existsSync(manifest) ? JSON.parse(read(localFile(root, dir + "/package.json"))) : {};
    inspect(dir, "agent", pkg.agentSamples === "message");
    const source = pkg.eve?.extension?.source;
    const folders = new Set(["agent", "standalone"]);
    if (source) {
      const absolute = resolve(root, dir, source);
      if (!absolute.startsWith(resolve(root, dir) + sep)) throw Error("invalid extension source " + dir);
      folders.add(absolute.slice(resolve(root, dir).length + 1).replaceAll(sep, "/"));
    }
    for (const folder of folders)
      for (const sub of children(root, dir + "/" + folder + "/subagents")) inspect(sub, "agent");
  }
  for (const dir of children(root, "teams")) inspect(dir, "team");
  for (const dir of legacy) errors.push("Remove stale exception " + dir);
  if (errors.length) throw Error(errors.join("\n"));
  for (const [dest, content] of outputs) writeFileSync(dest, content);
  return roles;
}

if (import.meta.main) checkDefinitions(process.cwd(), { write: process.argv.includes("--write") });
