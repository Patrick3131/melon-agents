import type { NextApiRequest, NextApiResponse } from "next";
import { backendOrigin } from "@melon/dashboard/backend";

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
  const host = req.headers.host ?? "";
  const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
    req.socket.remoteAddress ?? "",
  );
  const origin = req.headers.origin;
  const localHost = /^(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?$/.test(host);
  const local = loopback && localHost;
  if (
    (!local && process.env.MELON_WORKBENCH !== "private") ||
    (origin && origin !== "http://" + host && origin !== "https://" + host) ||
    req.headers["sec-fetch-site"] === "cross-site" ||
    (req.method === "POST" &&
      (!origin || req.headers["content-type"] !== "application/json"))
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
