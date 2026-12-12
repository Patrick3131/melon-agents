#!/usr/bin/env node
import { cp, mkdir, readFile } from "node:fs/promises";
import { execFileSync, spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkModel } from "@melon/agent-runtime";
import { mcpToken } from "../agent/lib/config";
import demo from "../examples/output.json";
import audit from "../definition";
import { runAudit } from "../agent/lib/run";

const usage = "Usage: ad-destination-audit serve | --demo | --example | <input.json> | --retry <report.json>";
const args = process.argv.slice(2);
try {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log(usage);
  } else if (args.length === 1 && args[0] === "serve") {
    await serve();
  } else if (args.length === 1 && args[0] === "--demo") {
    console.log(JSON.stringify(demo, null, 2));
  } else {
    const retry = args.length === 2 && args[0] === "--retry";
    if (!retry && (args.length !== 1 || (args[0].startsWith("-") && args[0] !== "--example")))
      throw new Error(usage);
    const input = args[0] === "--example"
      ? audit.definition.example
      : JSON.parse(await readFile(args.at(-1)!, "utf8"));
    const result = await runAudit(input, retry);
    console.log(JSON.stringify(result, null, 2));
    if (result.failedReviews?.length) process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Audit failed");
  process.exitCode = 1;
}

async function serve() {
  mcpToken();
  checkModel();
  const root = resolve(import.meta.dirname, "..");
  const eve = join(dirname(fileURLToPath(import.meta.resolve("eve/package.json"))), "bin/eve.js");
  // Eve writes build artifacts and local invocation state. Keep them out of node_modules.
  const cwd = resolve(".ad-destination-audit");
  await mkdir(cwd, { recursive: true, mode: 0o700 });
  for (const file of ["package.json", "agent", "contracts", "lib"]) {
    await cp(join(root, file), join(cwd, file), { recursive: true });
  }
  execFileSync(process.execPath, [eve, "build", "--skip-sandbox-prewarm"], { cwd, stdio: "inherit" });
  const server = spawn(process.execPath, [eve, "start", "--host", "127.0.0.1"], { cwd, stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => server.kill(signal));
  }
  server.on("exit", (code) => { process.exitCode = code ?? 1; });
}
