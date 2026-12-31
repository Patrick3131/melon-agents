import { once } from "node:events";
import { Readable } from "node:stream";
import { privateWorkbench } from "../../../config";
import { operatorAccess } from "../../../operator";
import type { NextApiRequest, NextApiResponse } from "next";
import { backendHeaders, backendOrigin } from "@melon/dashboard/backend";

// Use the socket peer, never a client-supplied forwarding header. The app
// router's Web Request does not expose the peer on the dev server.
export const config = { api: { responseLimit: "256mb", bodyParser: { sizeLimit: "6mb" } } };
export default async function workspace(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  const { agent } = req.query;
  if (
    typeof agent !== "string" ||
    !/^[a-z][a-z-]*$/.test(agent) ||
    !["GET", "POST"].includes(req.method || "")
  )
    return res.status(404).end();
  const { local, sameSite } = operatorAccess(req);
  if (
    (!local && !privateWorkbench()) || !sameSite ||
    (req.method === "POST" &&
      (!req.headers.origin || req.headers["content-type"] !== "application/json"))
  )
    return res.status(403).json({ error: "Workspace access denied" });
  const url = new URL("/api/workspaces/" + agent, backendOrigin);
  url.search = new URL(req.url!, "http://localhost").search;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (req.method === "GET" || url.searchParams.has("download")) res.once("close", cancel);
  try {
    const response = await fetch(url, {
      method: req.method,
      signal: controller.signal,
      redirect: "error",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        ...backendHeaders(),
        origin: url.origin,
        "x-melon-workbench": "dashboard",
      },
      body: req.method === "POST" ? JSON.stringify(req.body) : undefined,
    });
    const disposition = response.headers.get("content-disposition");
    if (response.ok && response.body && disposition?.startsWith("attachment;")) {
      res.setHeader("Content-Disposition", disposition);
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("X-Content-Type-Options", "nosniff");
      const size = response.headers.get("content-length");
      if (size) res.setHeader("Content-Length", size);
      // Next already tracks the response lifecycle. Wait for backpressure only
      // when needed and abort both the fetch and any blocked write on disconnect.
      for await (const chunk of Readable.fromWeb(response.body as import("node:stream/web").ReadableStream)) {
        if (!res.write(chunk)) await once(res, "drain", { signal: controller.signal });
      }
      res.end();
      return;
    }
    res.status(response.status).json(await response.json());
  } catch {
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy();
    res.removeHeader("Content-Disposition");
    res.removeHeader("Content-Length");
    res.removeHeader("Content-Type");
    res.status(503).json({ error: "Workspace unavailable" });
  } finally {
    res.off("close", cancel);
  }
}
