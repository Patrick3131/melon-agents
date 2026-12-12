import { pipeline } from "@melon/agent-contract/pipeline";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { redact, type Item, type Json, type RunContext } from "@melon/agent-contract";
import { assessWithTools, checkModel } from "@melon/agent-runtime";
import { auditResult, failedReview } from "../../contracts/audit-result";
import audit from "../../definition";

// Keep raw creatives and crawl evidence out of the final model request.
export async function runAgentAudit(request: { domains: string[] }) {
  const runId = randomUUID();
  const report = await runAudit(request, false, runId);
  const directory = resolve("audit-evidence", runId);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = resolve(directory, "report.json");
  await writeFile(file, JSON.stringify(report, null, 2), { mode: 0o600 });
  const rows = report.advertisers.flatMap(group => group.findings);
  return {
    reportFile: file,
    coverage: report.coverage?.map(({ domain, status, complete, reasons, adsReturned, destinationsSelected,
      confirmedBroken, healthy, unverified, destinationsFailed }) => ({
      domain, status, complete, reasons, adsReturned, destinationsSelected,
      confirmedBroken, healthy, unverified, destinationsFailed,
    })),
    failedReviews: report.failedReviews?.length ?? 0,
    totalFindings: rows.length,
    findingsPreview: rows.sort((a,b) => Number(a.status === "healthy") - Number(b.status === "healthy"))
      .slice(0, 25).map(({ advertiser, url, status, evidence }) => ({
        advertiser, url, status, evidence: evidence.slice(0, 360),
      })),
  };
}

export async function runAudit(value: unknown, retry = false, runId = randomUUID()) {
  const failed = retry
    ? failedReview.array().min(1).parse(auditResult.parse(value).failedReviews)
    : undefined;
  const input = failed ?? audit.validate(value);
  if (JSON.stringify(redact(input)) !== JSON.stringify(input))
    throw new Error("Remove credentials from run inputs.");

  checkModel();
  const pages = new Map<string, Promise<Json>>();
  const report: RunContext["report"] = async () => {};
  const context: RunContext = {
    report,
    inspectPage(key, fetch) {
      const existing = pages.get(key);
      if (existing) return existing;
      const pending = fetch()
        .then((result) => {
          if (
            !result ||
            typeof result !== "object" ||
            !("fresh" in result) ||
            !result.fresh ||
            !result.navigationSucceeded
          )
            pages.delete(key);
          return result;
        })
        .catch((error) => {
          pages.delete(key);
          throw error;
        });
      pages.set(key, pending);
      return pending;
    },
    assessWithTools: assessWithTools(runId, report, async () => true),
    async saveScreenshot(_key, base64) {
      const directory = resolve("audit-evidence", runId);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const image = Buffer.from(base64, "base64");
      const extension = image[0] === 0xff ? ".jpg" : ".png";
      const path = resolve(directory, randomUUID() + extension);
      await writeFile(path, image, { mode: 0o600 });
      return pathToFileURL(path).href;
    },
  };
  const queue: Item[] = [];
  if (failed) {
    for (const row of failed) queue.push({ label: row.ad, input: row });
  } else {
    for (const domain of audit.prepare(input)) queue.push(...(await audit.expand!(domain, context)));
  }
  const results = await pipeline(
    queue.length,
    audit.definition.concurrency ?? 1,
    (index) => audit.inspect!(queue[index].input, context).catch(() => null),
    async (index, inspection) => {
      const item = queue[index];
      try {
        return await audit.run(item.input, { ...context, inspection });
      } catch {
        return audit.failedItem!(item.input);
      }
    },
  );
  if (!results) throw new Error("The audit stopped before all reviews finished.");
  return auditResult.parse(redact(audit.finish(results)));
}
