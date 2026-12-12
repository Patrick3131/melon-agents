import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The workbench starts authored workflows directly from HTTP routes. These
// routes and the queue worker must use the same compiled workflow bundle.
const cli = new URL("../../../node_modules/eve/bin/eve.js", import.meta.url);
const cliPath = fileURLToPath(cli);
execFileSync(process.execPath, [cliPath, "build", "--skip-sandbox-prewarm"], { stdio: "inherit" });
const port = process.env.PORT || "3211";
process.env.WORKFLOW_LOCAL_BASE_URL ??= "http://127.0.0.1:" + port;
process.argv = [process.execPath, cliPath, "start", "--host", "127.0.0.1", "--port", port];
await import(cli.href);
