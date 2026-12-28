import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { roleFiles, scaffold, teamFile } from "../../packages/agent-scaffold/index.ts";
import { parseDefinition, checkDefinitions, directory } from "../../packages/agent-standards/definitions.mjs";

const [kind, file, parent] = process.argv.slice(2);
if (!file || !["agent", "team"].includes(kind)) throw Error("Supply agent or team and a JSON spec path");
const input = JSON.parse(readFileSync(file, "utf8"));
const team = kind === "team";
const id = team ? input.id : input.name;
if (typeof id !== "string" || !/^[a-z]+(-[a-z0-9]+)*$/.test(id)) throw Error("Use a kebab-case ID");
let dir = (team ? "teams/" : "agents/") + id;
if (parent) {
  if (team || !/^[a-z]+(-[a-z0-9]+)*$/.test(parent)) throw Error("Supply an agent parent ID");
  const pkg = JSON.parse(readFileSync("agents/" + parent + "/package.json", "utf8"));
  if (pkg.eve?.extension?.source !== "./agent") throw Error("Expected an Eve ./agent extension");
  dir = "agents/" + parent + "/agent/subagents/" + id.replaceAll("-", "_");
}
const files = team ? { "team.md": teamFile(input) } : parent ? roleFiles(input) : scaffold(input);
if (parent) {
  files["instructions.ts"] = `import { defineInstructions } from "eve/instructions";
import { roleContext } from "@melon/agent-contract";
import role from "./agent.generated.json";
export default defineInstructions({ content: roleContext(role).systemInstructions });
`;
}
const definition = parseDefinition(files[kind + ".md"], kind);
if (team) {
  definition.members = directory(definition.members, checkDefinitions(process.cwd()));
  files["team.generated.json"] = JSON.stringify(definition, null, 2) + "\n";
}
mkdirSync(dirname(dir), { recursive: true });
mkdirSync(dir);
for (const [path, content] of Object.entries(files)) {
  const target = join(dir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, { flag: "wx" });
}
console.log("Created " + dir + ". Register the implementation and verify the role before use.");
