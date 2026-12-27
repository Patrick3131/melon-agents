import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error The CI selector runs before workspace compilation.
import { dashboardOnly } from "../../scripts/agents/dashboard-only.mjs";

test("only rendering edits use the dashboard checks", () => {
  const view = "packages/dashboard/components/chat/chat.tsx";
  assert.ok(dashboardOnly([view, "apps/dashboard/components/header.tsx", "packages/dashboard/chat.css"]));
  assert.ok(!dashboardOnly([]));
  for (const other of ["package-lock.json", "packages/dashboard/proxy.ts", "apps/dashboard/app/api/auth/route.ts",
    "deployment/agents.config.ts", "agents/brand-partner/agent/instructions.ts"])
    assert.ok(!dashboardOnly([view, other]));
});
