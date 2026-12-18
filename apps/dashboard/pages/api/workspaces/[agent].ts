import { privateWorkbench } from "../../../config";
import { operatorAccess } from "../../../operator";
import type { NextApiRequest, NextApiResponse } from "next";
import { backendHeaders, backendOrigin } from "@melon/dashboard/backend";

// Use the socket peer, never a client-supplied forwarding header. The app
// router's Web Request does not expose the peer on the dev server.
export const config = { api: { bodyParser: { sizeLimit: "6mb" } } };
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
  try {
    const response = await fetch(url, {
      method: req.method,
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
    res.status(response.status).json(await response.json());
  } catch {
    res.status(503).json({ error: "Workspace unavailable" });
  }
}
