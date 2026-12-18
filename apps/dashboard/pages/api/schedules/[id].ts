import type { NextApiRequest, NextApiResponse } from "next";
import { backendHeaders, backendOrigin } from "@melon/dashboard/backend";
import { operatorAccess } from "../../../operator";

export default async function schedules(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const { local, sameSite } = operatorAccess(req);
  const { id } = req.query;
  if (!local || !sameSite || req.method !== "POST" || !req.headers.origin ||
      req.headers["x-melon-workbench"] !== "dashboard" ||
      typeof id !== "string" || !/^[\w-]+$/.test(id)) return res.status(403).end();
  const url = new URL("/api/schedules/" + id, backendOrigin);
  try {
    const response = await fetch(url, {
      method: "POST", cache: "no-store", redirect: "error",
      headers: { ...backendHeaders(), origin: url.origin, "x-melon-workbench": "dashboard", "content-type": "application/json" },
      body: JSON.stringify(req.body),
    });
    res.status(response.status).json(await response.json());
  } catch {
    res.status(503).json({ error: "Schedules unavailable" });
  }
}
