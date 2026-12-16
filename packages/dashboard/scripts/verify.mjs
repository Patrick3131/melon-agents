import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Build outside either workspace so missing exports or undeclared dependencies fail.
const cwd = mkdtempSync(join(tmpdir(), "dashboard-consumer-"));
try {
  const packed = ["agent-contract", "dashboard"].map((name) =>
    execFileSync(
      "npm",
      ["pack", join(import.meta.dirname, "../..", name), "--silent", "--pack-destination", cwd],
      { encoding: "utf8" },
    ).trim(),
  );
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({
      name: "dashboard-consumer",
      private: true,
      type: "module",
    }),
  );
  execFileSync(
    "npm",
    [
      "install",
      "--prefer-offline",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      ...packed.map((file) => "./" + file),
      "next@16.5.1",
      "react@19.3.1",
      "react-dom@19.3.1",
    ],
    { cwd, stdio: "inherit" },
  );
  mkdirSync(join(cwd, "app"));
  writeFileSync(
    join(cwd, "next.config.mjs"),
    'export default {transpilePackages:["@melon/dashboard","@melon/agent-contract"]};',
  );
  writeFileSync(
    join(cwd, "app/layout.jsx"),
    'import "@melon/dashboard/styles.css";import "@melon/dashboard/chat.css";export default function Layout({children}){return <html lang="en"><body>{children}</body></html>}',
  );
  writeFileSync(
    join(cwd, "app/page.jsx"),
    'import {SessionChat} from "@melon/dashboard/chat";import Workbench from "@melon/dashboard/workbench";export default function Page(){return <><SessionChat recipient={{name:"Fixture"}}/><Workbench section="agents"/></>}',
  );
  execFileSync(join(cwd, "node_modules/.bin/next"), ["build"], {
    cwd,
    stdio: "inherit",
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
}
