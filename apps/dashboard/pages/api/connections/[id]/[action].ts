import { randomBytes } from "node:crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { backendHeaders, backendOrigin, ownerMode } from "@melon/dashboard/backend";
import { operatorAccess } from "../../../../operator";

const slug = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,100}$/.test(v);

export default async function connection(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  const {id, action, state, code, iss} = req.query;
  if (!slug(id) || !slug(action)) return void res.status(404).end();
  const {local, sameSite} = operatorAccess(req);
  if (!local || !sameSite) return void res.status(403).end();
  const secure = ownerMode();
  const cookie = (secure ? "__Host-" : "") + "mcp-" + id;
  const write = (value: string) => res.setHeader("Set-Cookie", cookie + "=" + value +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + (value ? "600" : "0") + (secure ? "; Secure" : ""));
  let browser, agent, role;
  if (action === "callback") {
    [browser, agent, role] = (req.cookies[cookie] ?? "").split(".");
    if (req.method !== "GET" || !browser || !slug(agent) || typeof state !== "string" ||
        (code !== undefined && typeof code !== "string") || (iss !== undefined && typeof iss !== "string"))
      return void res.redirect(303, "/");
  } else {
    if (!["connect", "disconnect"].includes(action) || req.method !== "POST" || !req.headers.origin ||
        req.headers["x-melon-workbench"] !== "dashboard" || req.headers["content-type"] !== "application/json" ||
        !slug(req.body?.agent)) return void res.status(403).end();
    agent = req.body.agent;
    role = req.body.role;
    if (action === "connect") browser = randomBytes(32).toString("base64url");
  }
  const redirect = (status: string) => void res.redirect(303, "/agents/" + agent + "?connection=" + status +
    (slug(role) ? "#role/" + role + "/" : "#") + "connections/" + id);
  const url = new URL("/api/connections/" + id, backendOrigin);
  try {
    const response = await fetch(url, {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30000),
      headers: { ...backendHeaders(), origin: url.origin, "x-melon-workbench": "dashboard", "content-type": "application/json" },
      body: JSON.stringify({agent, command: action === "callback"
        ? {action, browser, state, code: req.query.error ? undefined : code, issuer: iss}
        : {action, browser}}),
    });
    const data = await response.json();
    if (action === "callback") {
      if (response.ok) write("");
      return redirect(data.status === "connected" ? "connected" : data.status === "cancelled" ? "cancelled" : "failed");
    }
    if (response.ok && action === "connect" && data.status === "redirect")
      write([browser, agent, slug(role) ? role : ""].join("."));
    if (action === "disconnect") write("");
    return void res.status(response.status).json(data);
  } catch {
    if (action === "callback") return redirect("failed");
    return void res.status(503).json({error: "Connection unavailable"});
  }
}
