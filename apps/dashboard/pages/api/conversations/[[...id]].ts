import type { NextApiRequest, NextApiResponse } from "next";
import { backendOrigin } from "@melon/dashboard/backend";
import { operatorAccess } from "../../../operator";

export default async function conversations(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  const { id } = req.query;
  if (
    req.method !== "GET" ||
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
  try {
    const response = await fetch(url, {
      redirect: "error",
      cache: "no-store",
      headers:
        local && sameSite
          ? { origin: url.origin, "x-melon-workbench": "dashboard" }
          : {},
    });
    res.status(response.status).json(await response.json());
  } catch {
    res.status(503).json({ error: "Conversations unavailable" });
  }
}
