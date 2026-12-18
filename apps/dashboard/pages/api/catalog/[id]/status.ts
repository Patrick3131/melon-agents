import type { NextApiRequest, NextApiResponse } from "next";
import { backendHeaders, backendOrigin } from "@melon/dashboard/backend";
import { operatorAccess } from "../../../../operator";

// Only the Pages router can verify the socket peer before requesting conversation links.
export default async function status(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const { id } = req.query;
  if (req.method !== "GET" || typeof id !== "string" || !/^[\w-]+$/.test(id)) return res.status(404).end();
  const url = new URL("/api/catalog/" + id + "/status", backendOrigin);
  const { local, sameSite } = operatorAccess(req);
  try {
    const response = await fetch(url, {
      cache: "no-store", redirect: "error",
      headers: local && sameSite ? { ...backendHeaders(), origin: url.origin, "x-melon-workbench": "dashboard" } : {},
    });
    res.status(response.status).json(await response.json());
  } catch {
    res.status(503).json({ error: "Status unavailable" });
  }
}
