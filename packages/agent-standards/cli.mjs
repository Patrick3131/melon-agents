#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const [, , command, ...args] = process.argv;
const helpers = { "guidance-length": "guidance", case: "case", guide: "guide", preflight: "preflight" };
if (command === "definitions") {
  const { checkDefinitions } = await import("./definitions.mjs");
  checkDefinitions(process.cwd(), { write: args.includes("--write") });
} else if (Object.hasOwn(helpers, command)) {
  execFileSync(process.execPath, [join(import.meta.dirname, "runner", helpers[command] + ".mjs"), ...args], {
    stdio: "inherit",
  });
} else if (["host", "evals"].includes(command)) {
  if (!args[0] || args[0].startsWith("-")) throw Error("Supply an agent ID");
  await import("./runner/index.mjs");
} else if (["check", "lint", "ci"].includes(command)) {
  process.argv.splice(2, 1, ...(command === "check" ? [] : [command === "ci" ? "--ci" : "standards"]));
  await import("./runner/index.mjs");
} else {
  console.log("Usage: agent-standards <definitions|check|lint|ci|case|guide|host|evals|preflight|guidance-length> [options]");
  if (command && command !== "--help") process.exitCode = 1;
}
