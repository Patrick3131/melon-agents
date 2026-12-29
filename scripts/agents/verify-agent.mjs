import { execFileSync } from "node:child_process";
import { existsSync, globSync, mkdtempSync, renameSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function verifyAgent(name) {
  if (!/^[a-z]+(?:-[a-z0-9]+)*$/.test(name ?? "")) throw new Error("Expected an agent ID");
  const dir = mkdtempSync(join(tmpdir(), "melon-install-"));
  const workspace = "agents/" + name;
  try {
    execFileSync("turbo", ["run", "build", "--filter=@melon/" + name], { stdio: "inherit" });
    const file = execFileSync(
      "npm",
      ["pack", "./" + workspace + "/dist/standalone", "--silent", "--pack-destination", dir],
      { encoding: "utf8" },
    ).trim();
    execFileSync("npm", ["install", "./" + file, "--no-fund", "--no-audit"], {
      cwd: dir,
      stdio: "inherit",
    });
    const pkg = "@melon/" + name;
    const cli = join(dir, "node_modules/.bin", name);
    const installed = join(dir, "node_modules", pkg);
    const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
    const readme = readFileSync(join(installed, "README.md"), "utf8");
    for (const [, target] of readme.matchAll(/\]\(([^\s)#]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/i.test(target)) continue;
      if (!existsSync(join(installed, target))) throw new Error("Missing packaged README target: " + target);
    }
    if (
      manifest.license !== "Apache-2.0" ||
      !readFileSync(join(installed, "LICENSE"), "utf8").includes("Apache License")
    )
      throw new Error("Missing package license");
    const check = join(dir, "consumer.mts");
    writeFileSync(
      check,
      [
        'import agent from "' + pkg + '";',
        "const id: string = agent.definition.id;",
        'if (id !== "' + name + '") throw new Error("Unexpected agent ID");',
        "agent.validate(agent.definition.example);",
      ].join("\n"),
    );
    execFileSync(
      "tsc",
      ["--noEmit", "--esModuleInterop", "--module", "NodeNext", "--strict", "--target", "ES2023", check,
        ...globSync("contract/*.d.ts", { cwd: installed }).map(file => join(installed, file))],
      { cwd: dir, stdio: "inherit" },
    );
    execFileSync("node", [check], { cwd: dir, stdio: "inherit" });
    const usage = execFileSync(cli, ["--help"], { cwd: dir, encoding: "utf8" });
    if (!usage.includes(name)) throw new Error("CLI help does not identify this agent");
    if (usage.includes("--demo")) JSON.parse(execFileSync(cli, ["--demo"], { cwd: dir, encoding: "utf8" }));
    const eve = join(dir, "node_modules/.bin/eve");
    if (usage.includes("serve")) {
      // Eve skips workflow transforms inside node_modules. Compile outside it, as serve does.
      const app = join(dir, "app");
      renameSync(installed, app);
      execFileSync(eve, ["build"], { cwd: app, stdio: ["ignore", "ignore", "inherit"] });
    } else {
      execFileSync(eve, ["info"], { cwd: installed, stdio: "inherit" });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
verifyAgent(process.argv[2]);
