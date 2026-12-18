import type { Job } from "./store";
import type { Runtime } from "./check";

// Shared by resolution, exploratory calls and the durable queue. Persist the
// reservation before network I/O, including when a request will be retried.
export async function reserve(
  job: Job,
  save: () => Promise<void>,
  ready: number,
  rt: Runtime,
  signal: AbortSignal,
  verify: () => void | Promise<void>,
  exploring = false,
) {
  signal.throwIfAborted();
  const wait = Math.max(job.next, ready) - Date.now();
  if (wait > 65_000) return false;
  if (wait > 0) await rt.pause(wait, signal);
  signal.throwIfAborted();
  await verify();
  const now = Date.now();
  if (exploring) {
    job.explorationStarts = (job.explorationStarts ?? []).filter((t) => t > now - 600_000);
    if (job.explorationStarts.length >= 30)
      throw Error(
        "Exploration limit reached (30 requests per 10 minutes). Use saved observations or try later.",
      );
    job.explorationStarts.push(now);
  }
  job.next = now + rt.gap();
  await save();
  return true;
}

export function failure(e: unknown, cursor?: string) {
  const err = (e ?? {}) as {
    status?: number;
    retryAfterMs?: number;
    code?: string;
    serverCode?: string;
    requestId?: string;
    stage?: string;
    reason?: string;
    retrySameCursor?: boolean;
    candidates?: { page_id: string; page_name?: string }[];
  };
  const code = err.serverCode || err.code || "check failed";
  const repeatable =
    err.reason !== "shape" && (!cursor || code !== "ad_library_upstream" || err.retrySameCursor === true);
  const retry =
    repeatable && (err.status === 429 || (err.status ?? 0) >= 500 || ["transport", "timeout"].includes(code));
  const candidates = err.candidates
    ?.slice(0, 5)
    .filter((c) => /^\d{1,32}$/.test(c.page_id))
    .map((c) => ({ pageId: c.page_id, name: c.page_name?.slice(0, 150) }));
  return {
    code,
    candidates,
    issue: [code, err.stage, err.reason, err.requestId].filter(Boolean).join(" "),
    retry,
    delay: Math.max(
      err.retryAfterMs ?? 0,
      err.status === 429 && code !== "ad_library_queue_full" ? 60000 : 5000,
    ),
  };
}
