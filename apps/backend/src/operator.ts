import { workbenchMode } from "./config";

export function operator(request: Request) {
  const mode = workbenchMode();
  if (mode !== "local" && mode !== "private") return undefined;
  const url = new URL(request.url);
  if (
    mode === "local" &&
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
