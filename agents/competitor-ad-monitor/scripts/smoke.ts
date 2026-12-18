import { Bash } from "just-bash";
import { script } from "../agent/lib/analysis";
// Explicit operator smoke. Uses public ads and an ephemeral installation, no Slack or persisted settings.
import { strict as assert } from "node:assert";
import { service } from "../host/service";
import { memory, operator } from "../tests/fixture";
import type { checkReport } from "../agent/lib/evidence";

const host = service(memory());
const signal = AbortSignal.timeout(240000);
await host.manage(
  operator,
  {
    action: "edit",
    country: "US",
    add: [
      { platform: "meta", company: "hubspot.com" },
      { platform: "linkedin", company: "https://www.linkedin.com/company/hubspot" },
    ],
  },
  signal,
);
const baseline = (await host.manage(operator, { action: "check" }, signal)) as ReturnType<typeof checkReport>;
console.log({
  calls: baseline.calls,
  changes: baseline.changes,
  checks: baseline.coverage.map((c) => [c.watch, c.status, c.issue]),
});
assert.equal(baseline.coverage.length, 2);
assert.equal(baseline.changes, 0);
assert.ok(baseline.coverage.every((c) => c.responses > 0));
const data = await host.exportRuns(operator, { section: "export" });
const shell = new Bash({ files: { "/data": data.body, "/analyze.sh": script } });
const result = await shell.exec("bash /analyze.sh /data");
assert.equal(result.exitCode, 0, result.stderr);
const [period] = JSON.parse(result.stdout).periods;
const count = data.body.trim().split("\n").length - 1;
assert.ok(count > 0);
assert.equal(
  period.groups.reduce((n: number, g: { ads: number }) => n + g.ads, period.unattributed),
  count,
);
console.log({ unique: count, groups: period.groups.length, gaps: period.gaps.length });
