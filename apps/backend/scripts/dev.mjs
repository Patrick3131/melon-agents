import "./internal-key.mjs";
import { localRecoveryOptions } from "./local-recovery.mjs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The workbench starts authored workflows directly from HTTP routes. These
// routes and the queue worker must use the same compiled workflow bundle.
const cli = new URL("../../../node_modules/eve/bin/eve.js", import.meta.url);
const cliPath = fileURLToPath(cli);
const built = process.argv.includes("--built");
if (!built) {
  execFileSync(process.execPath, ["--import", "tsx", "scripts/compose.ts", "build"], { stdio: "inherit" });
  process.env.MELON_WORKBENCH = "local";
}
const owner = built && process.env.MELON_WORKBENCH === "owner";
if (owner && (process.env.MELON_DASHBOARD_KEY?.length ?? 0) < 32)
  throw Error("Set a strong MELON_DASHBOARD_KEY for the owner deployment");
const port = process.env.PORT || "3211";
process.env.WORKFLOW_LOCAL_BASE_URL ??= "http://127.0.0.1:" + port;
process.env.NODE_OPTIONS = localRecoveryOptions(process.env);
const { installations } = await import("../src/installation.ts");
if (!built) for (const entry of installations) void entry.dev?.(port);
// Only one development backend should consume this installation's Slack events.
const slackPort = process.env.MELON_SLACK_DEV_PORT || "3211";
if ((built || port === slackPort) && installations.some(entry => entry.slack?.().appToken))
  void import("./slack.mjs").catch(() => console.warn("Slack is offline. Check local credentials."));
process.argv = [process.execPath, cliPath, "start", "--host", owner ? "0.0.0.0" : "127.0.0.1", "--port", port];
await import(cli.href);
