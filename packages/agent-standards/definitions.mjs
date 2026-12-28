import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const sections = {
  agent: ["Mission", "Responsibilities", "Collaboration", "Boundaries", "What good looks like", "References"],
  team: ["Mission", "Objectives", "Collaboration", "References"],
};
const read = file => readFileSync(file, "utf8");
const todo = /^(?:TODO|TBD|FIXME)\b/i;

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

export function checkDefinitions(root, { write = false, warn = console.warn } = {}) {
  const file = join(root, "legacy-agents.json");
  const entries = existsSync(file) ? JSON.parse(read(file)) : [];
  if (!Array.isArray(entries) || new Set(entries).size !== entries.length) throw Error("Invalid legacy-agents.json");
  const legacy = new Set(entries);
  const errors = [];
  const outputs = [];
  const roles = new Map();
  function inspect(dir, kind) {
    const path = dir + "/" + kind + ".md";
    const source = join(root, path);
    if (kind === "agent" && legacy.delete(dir)) {
      if (existsSync(source)) errors.push("Remove migrated " + dir + " from legacy-agents.json");
      else warn("Legacy role: migrate " + path + " and remove its exception");
      return;
    }
    try {
      if (!existsSync(source) || !lstatSync(source).isFile()) throw Error("missing definition");
      const data = parseDefinition(read(source), kind);
      for (const [, ref] of data.instructions.matchAll(/\]\((references\/[^)#\s]+)/g)) {
        const target = resolve(root, dir, ref);
        if (!target.startsWith(resolve(root, dir, "references") + sep) ||
            !existsSync(target) || !lstatSync(target).isFile()) throw Error("invalid reference " + ref);
      }
      if (kind === "agent") roles.set(dir, data);
      else data.members = directory(data.members, roles);
      const output = dir + "/" + kind + ".generated.json";
      const content = JSON.stringify(data, null, 2) + "\n";
      const dest = join(root, output);
      if (existsSync(dest) && !lstatSync(dest).isFile()) throw Error("invalid output " + output);
      if (!existsSync(dest) || read(dest) !== content) {
        if (!write) throw Error("run agent-standards definitions --write and commit " + output);
        outputs.push([dest, content]);
      }
    } catch (error) {
      errors.push(path + ": " + error.message);
    }
  }
  for (const dir of children(root, "agents")) {
    inspect(dir, "agent");
    const manifest = join(root, dir, "package.json");
    const source = existsSync(manifest) ? JSON.parse(read(manifest)).eve?.extension?.source : null;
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
