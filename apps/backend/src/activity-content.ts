import { createHash } from "node:crypto";
import type { ActivityInspection, InspectionDetail } from "@melon/agent-contract";

// Only page through the same authorized, redacted projection used for the list.
// No session ID, file path or arbitrary Eve reference comes from the client.
export function activityContent(report: ActivityInspection, url: URL) {
  const key = url.searchParams.get("detail");
  const offset = Number(url.searchParams.get("offset") ?? 0);
  let page: { text: string } | undefined;
  function preview(value: string | undefined, limit: number, set: (detail: InspectionDetail) => void) {
    if (!value || value.length <= limit) return value;
    const part = url.searchParams.get("part");
    const digest = (part ? part + "/" : "") + createHash("sha256").update(value).digest("hex");
    if (key === digest && Number.isSafeInteger(offset) && offset >= 0 && offset < value.length)
      page = { text: value.slice(offset, offset + 65536) };
    let lead: string | undefined;
    if (value.startsWith("{")) {
      try {
        const data = JSON.parse(value);
        const body = data.text ?? data.content;
        if (typeof body === "string" && body.trim()) lead = body.slice(0, limit);
      } catch { /* Plain text starting with a brace. */ }
    }
    set({ key: digest, length: value.length, lead });
    return value.slice(0, limit);
  }
  for (const agent of report.agents) {
    for (const tool of agent.tools) {
      tool.request = preview(tool.request, 1400, d => tool.requestDetail = d);
      tool.result = preview(tool.result, 2400, d => tool.resultDetail = d);
    }
    for (const task of agent.assignments) {
      task.question = preview(task.question, 2400, d => task.questionDetail = d);
      task.answer = preview(task.answer, 4000, d => task.answerDetail = d);
      task.original = preview(task.original, 600, d => task.originalDetail = d);
    }
  }
  return key === null ? report : page;
}
