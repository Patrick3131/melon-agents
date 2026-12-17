import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { reviewFailure, redact, type Item, type Json, type RunContext } from "@melon/agent-contract";
import { evidenceRoot } from "../../config";
import { eveAssessment, checkModel } from "@melon/agent-runtime";
import { auditResult, retryDestination } from "../../contracts/audit-result";
import { exampleDomain } from "../../examples/pages";
import audit from "../../definition";

// Keep raw creatives and crawl evidence out of the final model request.
export async function runAgentAudit(request: { domains: string[]; country?: string }) {
  const runId = randomUUID();
  const report = await runAudit(request, false, runId);
  const directory = resolve(evidenceRoot(), runId);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = resolve(directory, "report.json");
  await writeFile(file, JSON.stringify(report, null, 2), { mode: 0o600 });
  const rows = report.advertisers.flatMap((group) => group.findings);
  return {
    reportFile: file,
    coverage: report.coverage?.map(
      ({
        domain,
        country,
        status,
        complete,
        reasons,
        adsReturned,
        destinationsSelected,
        confirmedBroken,
        healthy,
        unverified,
        destinationsFailed,
      }) => ({
        domain,
        country,
        status,
        complete,
        reasons,
        adsReturned,
        destinationsSelected,
        confirmedBroken,
        healthy,
        unverified,
        destinationsFailed,
      }),
    ),
    failedReviews: report.failedReviews?.length ?? 0,
    totalFindings: rows.length,
    findingsPreview: rows
      .sort((a, b) => Number(a.status === "healthy") - Number(b.status === "healthy"))
      .slice(0, 25)
      .map(({ advertiser, url, status, evidence }) => ({
        advertiser,
        url,
        status,
        evidence: evidence.slice(0, 360),
      })),
  };
}

export async function runAudit(value: unknown, retry = false, runId = randomUUID(), assess?: RunContext["assessWithTools"]) {
  const reviews = retry ? auditResult.parse(value).failedReviews : undefined;
  if (retry && !reviews?.length) throw new Error("No failed reviews to retry.");
  const failed = reviews && retryDestination.strip().array().parse(reviews);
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
    assessWithTools: assess ?? eveAssessment(report, async () => true),
    async saveScreenshot(_key, base64) {
      const directory = resolve(evidenceRoot(), runId);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const image = Buffer.from(base64, "base64");
      const extension = image[0] === 0xff ? ".jpg" : ".png";
      const path = resolve(directory, randomUUID() + extension);
      await writeFile(path, image, { mode: 0o600 });
      return pathToFileURL(path).href;
    },
  };
  const saved = new Map<string, Json>();
  const queue: Item[] = [];
  let started = false;
  try {
    const request = failed
      ? {
          retry: true,
          ...(failed.every((row) => row.domain === exampleDomain) && { domains: [exampleDomain] }),
        }
      : input;
    await audit.coordinate!(request, {
      async discover() {
        if (!started) {
          if (failed) {
            for (const row of failed) queue.push({ label: row.ad, input: row });
          } else {
            for (const domain of audit.prepare(input)) queue.push(...(await audit.expand!(domain, context)));
          }
          started = true;
        }
        return queue;
      },
      scope: () => context,
      task: () => context,
      restored: async (item) => saved.get(audit.itemKey!(item.input)),
      async commit(item, output) {
        const key = audit.itemKey!(item.input);
        if (key !== audit.itemKey!(output)) throw new Error("Result does not match the assigned target.");
        if (!saved.has(key)) saved.set(key, output);
        return saved.get(key)!;
      },
    });
  } catch (error) {
    if (!started || !queue.length) throw error;
    for (const item of queue) {
      const key = audit.itemKey!(item.input);
      if (!saved.has(key)) saved.set(key, audit.failedItem!(item.input, reviewFailure(error)));
    }
  }
  return auditResult.parse(redact(audit.finish(queue.map((item) => saved.get(audit.itemKey!(item.input))!))));
}
