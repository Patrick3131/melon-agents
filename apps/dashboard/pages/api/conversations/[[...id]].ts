import type { NextApiRequest, NextApiResponse } from "next";
import { backendHeaders, backendOrigin } from "@melon/dashboard/backend";
import { operatorAccess } from "../../../operator";

export default async function conversations(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  const { id } = req.query;
  if (
    (req.method !== "GET" && req.method !== "POST") ||
    (id &&
      (!Array.isArray(id) ||
        id.length !== 1 ||
        !/^[a-f0-9-]{36}$/.test(id[0]!)))
  )
    return res.status(404).end();
  const url = new URL(
    "/api/conversations" + (id ? "/" + id[0] : ""),
    backendOrigin,
  );
  url.search = new URL(req.url!, "http://localhost").search;
  const { local, sameSite } = operatorAccess(req);
  if (req.method === "POST" && !(local && sameSite && req.headers.origin &&
      req.headers["x-melon-workbench"] === "dashboard")) return res.status(403).end();
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  try {
    const response = await fetch(url, {
      method: req.method, signal: abort.signal,
      body: req.method === "POST" && req.body ? JSON.stringify(req.body) : undefined,
      redirect: "error",
      cache: "no-store",
      headers:
        local && sameSite
          ? { ...backendHeaders(), origin: url.origin, "x-melon-workbench": "dashboard", "content-type": "application/json" }
          : {},
    });
    if (response.body && response.headers.get("content-type")?.startsWith("text/event-stream")) {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "private, no-store, no-transform");
      res.setHeader("X-Accel-Buffering", "no");
      const timing = response.headers.get("server-timing");
      if (timing) res.setHeader("Server-Timing", timing);
      res.flushHeaders();
      const reader = response.body.getReader();
      while (!abort.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
      return res.end();
    }
    res.status(response.status).json(await response.json().catch(() => ({})));
  } catch {
    if (res.headersSent || abort.signal.aborted) return res.end();
    res.status(503).json({ error: "Conversations unavailable" });
  }
}
