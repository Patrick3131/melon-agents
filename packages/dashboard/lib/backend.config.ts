import "server-only";
import { timingSafeEqual } from "node:crypto";

export const backendOrigin = process.env.BACKEND_URL || "http://127.0.0.1:3211";

// Owner mode is for a single operator behind VPN and TLS. Authenticate at the
// page boundary and again before proxying. Never relay browser credentials.
export function ownerMode() {
  return process.env.MELON_WORKBENCH === "owner";
}

export function ownerDenied(headers: Headers, method: string) {
  if (!ownerMode()) return;
  const password = process.env.MELON_OWNER_PASSWORD;
  const origin = process.env.MELON_DASHBOARD_ORIGIN;
  if (!origin || !password || password.length < 32 || password === process.env.MELON_DASHBOARD_KEY ||
      (process.env.MELON_DASHBOARD_KEY?.length ?? 0) < 32)
    return new Response(null, { status: 503 });
  if ("https://" + headers.get("host") !== origin ||
      (headers.get("sec-fetch-site") === "cross-site" &&
       !(method === "GET" && headers.get("sec-fetch-mode") === "navigate")) ||
      ((headers.has("origin") || !["GET", "HEAD"].includes(method)) &&
       headers.get("origin") !== origin))
    return new Response(null, { status: 403 });
  const expected = Buffer.from("Basic " + Buffer.from("owner:" + password).toString("base64"));
  const actual = Buffer.from(headers.get("authorization") ?? "");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return new Response(null, { status: 401, headers: {
      "www-authenticate": 'Basic realm="Dashboard"', "cache-control": "no-store",
    } });
}

export function backendHeaders(): Record<string, string> {
  return ownerMode() ? { authorization: "Bearer " + process.env.MELON_DASHBOARD_KEY } : {};
}
