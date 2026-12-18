import { timingSafeEqual } from "node:crypto";
import { dashboardKey, ownerDeployment, workbenchMode } from "./config";

// Gate the entire workbench, including reads that need no operator grant locally.
export function dashboardRequest(request: Request) {
  if (!ownerDeployment()) return true;
  const key = dashboardKey();
  if (!key || key.length < 32) return false;
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + key);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function operator(request: Request) {
  if (!dashboardRequest(request)) return undefined;
  const mode = workbenchMode();
  if (mode !== "local" && mode !== "private") return undefined;
  const url = new URL(request.url);
  if (
    mode === "local" && !ownerDeployment() &&
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  )
    return undefined;
  if (
    request.headers.get("origin") !== url.origin ||
    request.headers.get("x-melon-workbench") !== "dashboard" ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    return undefined;
  return mode;
}
