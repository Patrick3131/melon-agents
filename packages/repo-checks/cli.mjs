#!/usr/bin/env node
import { execFileSync } from "node:child_process";

function run(...args) {
  execFileSync("npm", ["run", ...args], { stdio: "inherit" });
}

const [command = "check", ...args] = process.argv.slice(2);
if (command === "verify-agent" && args.length === 1) {
  const { verifyAgent } = await import("./verify-agent.mjs");
  verifyAgent(args[0]);
} else if (["check", "evals"].includes(command) && !args.length) {
  if (command === "check") {
    for (const script of ["lint", "typecheck", "test", "build"]) run(script);
  }
  run("eval", "--workspace", "apps/backend", "--", "--list");
} else {
  throw Error("Usage: repo-checks [check | evals | verify-agent <id>]");
}
