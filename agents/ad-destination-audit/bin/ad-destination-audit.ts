#!/usr/bin/env node
import { cp, mkdir, readFile, mkdtemp, rm, symlink } from "node:fs/promises";
import { execFileSync, spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkModel } from "@melon/agent-runtime";
import { mcpToken, serverPort } from "../agent/lib/config";
import demo from "../examples/output.json";
import audit from "../definition";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import type { runAudit } from "../agent/lib/run";

const usage =
  "Usage: ad-destination-audit serve | --demo | --example | <input.json> | --retry <report.json>";
const args = process.argv.slice(2);
try {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log(usage);
  } else if (args.length === 1 && args[0] === "serve") {
    await serve(resolve(".ad-destination-audit"));
  } else if (args.length === 1 && args[0] === "--demo") {
    console.log(JSON.stringify(demo, null, 2));
  } else {
    const retry = args.length === 2 && args[0] === "--retry";
    if (!retry && (args.length !== 1 || (args[0].startsWith("-") && args[0] !== "--example")))
      throw new Error(usage);
    const input =
      args[0] === "--example" ? audit.definition.example : JSON.parse(await readFile(args.at(-1)!, "utf8"));
    const result = await runLocal(input, retry);
    console.log(JSON.stringify(result, null, 2));
    if (result.failedReviews?.length) process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Audit failed");
  process.exitCode = 1;
}

async function runLocal(input: unknown, retry: boolean) {
  checkModel();
  const cwd = await mkdtemp(resolve(".audit-run-"));
  try {
    const socket = createServer();
    socket.listen(0, "127.0.0.1");
    await once(socket, "listening");
    const address = socket.address();
    socket.close();
    if (!address || typeof address === "string") throw Error("No local port");
    return await serve(cwd, { port: String(address.port), input, retry });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function serve(
  cwd: string,
  cli?: { port: string; input: unknown; retry: boolean },
): ReturnType<typeof runAudit> {
  if (!cli) mcpToken();
  checkModel();
  const root = resolve(import.meta.dirname, "..");
  const eveRoot = dirname(fileURLToPath(import.meta.resolve("eve/package.json")));
  const eve = join(eveRoot, "bin/eve.js");
  const port = cli?.port ?? serverPort();
  const origin = "http://127.0.0.1:" + port;
  const key = crypto.randomUUID();
  await mkdir(cwd, { recursive: true, mode: 0o700 });
  if (cli) await symlink(dirname(eveRoot), join(cwd, "node_modules"), "dir");
  for (const file of ["package.json", "agent", "contracts", "lib"]) {
    await cp(join(root, file), join(cwd, file), { recursive: true });
  }
  const env = {
    ...process.env,
    PORT: port,
    WORKFLOW_LOCAL_BASE_URL: origin,
    AUDIT_CLI_KEY: cli ? key : "",
    AUDIT_EVIDENCE_ROOT: resolve(cli ? "." : cwd, "audit-evidence"),
  };
  execFileSync(process.execPath, [eve, "build"], {
    cwd,
    env,
    stdio: ["ignore", 2, 2],
  });
  const server = spawn(process.execPath, [eve, "start", "--host", "127.0.0.1", "--port", port], {
    cwd,
    env,
    stdio: ["ignore", 2, 2],
  });
  const exit = once(server, "exit");
  const stop = () => server.kill("SIGTERM");
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    if (!cli) {
      const [code] = await exit;
      process.exit(code ?? 1);
    }
    for (let i = 0; i < 200; i++) {
      if (server.exitCode !== null || server.signalCode) break;
      try {
        await fetch(origin + "/internal/audit");
        break;
      } catch {
        await delay(150);
      }
    }
    const response = await fetch(origin + "/internal/audit", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + key },
      body: JSON.stringify(cli),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "Eve audit failed");
    return result;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    stop();
    await exit;
  }
}
