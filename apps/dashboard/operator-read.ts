import type { NextApiRequest, NextApiResponse } from "next";
import { backendHeaders, backendOrigin } from "@melon/dashboard/backend";
import { privateWorkbench } from "./config";
import { operatorAccess } from "./operator";

// Only the Pages router exposes the actual socket peer. Strip caller-supplied
// grants and mirror the same peer rules as workspace and conversation reads.
export async function operatorRead(
  req: NextApiRequest, res: NextApiResponse,
  path: "activity" | "catalog" | `catalog/${string}/tools`,
) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") return res.status(404).end();
  const { local, sameSite } = operatorAccess(req);
  const url = new URL("/api/" + path, backendOrigin);
  url.search = new URL(req.url!, "http://localhost").search;
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  try {
    const response = await fetch(url, {
      cache: "no-store", redirect: "error", signal: controller.signal,
      headers: sameSite && (local || (path === "catalog" && privateWorkbench()))
        ? { ...backendHeaders(), origin: url.origin, "x-melon-workbench": "dashboard" }
        : {},
    });
    res.status(response.status).json(await response.json().catch(() => ({})));
  } catch {
    if (!controller.signal.aborted) res.status(503).json({ error: "Dashboard unavailable" });
  }
}
