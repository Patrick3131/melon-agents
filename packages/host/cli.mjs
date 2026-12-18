#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { env, port, ui } from "./config.mjs";

const [, , command, ...args] = process.argv;
const backend = resolve(".melon/backend");
const dashboard = resolve(".melon/dashboard");
function run(cwd, script, options = {}) {
  execFileSync("npm", ["run", script, "--", ...args], { cwd, stdio: "inherit", ...options });
}

if (command === "prepare") {
  await import("./prepare.mjs");
} else if (command === "build") {
  run(backend, "build", { env });
  run(dashboard, "build");
} else if (command === "eval") {
  run(backend, "eval", { env });
} else if (command === "start") {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Set a valid PORT");
  Object.assign(process.env, env, { PORT: String(port), WORKFLOW_LOCAL_BASE_URL: "http://127.0.0.1:" + port });
  process.chdir(backend);
  await import("tsx");
  process.argv.push("--built");
  await import(pathToFileURL(resolve(backend, "scripts/dev.mjs")).href);
} else if (command === "dev") {
  const { default: concurrently } = await import("concurrently");
  if (![port, ui].every(n => Number.isInteger(n) && n > 0 && n <= 65535) || port === ui)
    throw Error("Set distinct PORT and DASHBOARD_PORT values");
  const { result } = concurrently([
    { name: "backend", cwd: backend, command: "npm run dev", env: { ...env, PORT: String(port) } },
    { name: "dashboard", cwd: dashboard, command: "npm run dev -- -p " + ui,
      env: { BACKEND_URL: "http://127.0.0.1:" + port } },
  ], { killOthersOn: ["failure", "success"] });
  await result.catch(() => { process.exitCode = 1; });
} else {
  throw Error("Usage: melon-host prepare|dev|build|start|eval");
}
