import { backendHeaders, backendOrigin, ownerDenied } from "./lib/backend.config";
import { isEvidencePath } from "./lib/evidence";
async function forward(
  request: Request,
  ctx: { params: Promise<{ path: string[] }> },
) {
  const denied = ownerDenied(request.headers, request.method);
  if (denied) return denied;
  const path = (await ctx.params).path.join("/");
  const apiPath = "/api/" + path;
  const stream = path.endsWith("/stream");
  const evidence = isEvidencePath(apiPath);
  if (
    !(
      request.method === "GET" &&
      (path === "activity" ||
        path === "conversations" ||
        /^conversations\/[a-f0-9-]{36}$/.test(path) ||
        evidence ||
        /^runs\/[\w-]+\/(stream|event)$/.test(path) ||
        /^catalog\/[\w-]+\/(tools|status)$/.test(path))
    ) &&
    !(request.method === "POST" && /^runs\/[\w-]+\/resume$/.test(path)) &&
    !/^(catalog|runs(?:\/[\w-]+(?:\/(activity|cancel))?)?)$/.test(path)
  )
    return new Response(null, { status: 404 });
  if (
    request.method === "POST" &&
    request.headers.get("origin") &&
    request.headers.get("origin") !== new URL(request.url).origin &&
    new URL(request.headers.get("origin")!).host !== request.headers.get("host")
  )
    return Response.json({ error: "Origin mismatch" }, { status: 403 });
  try {
    const upstream = await fetch(
      new URL(apiPath + new URL(request.url).search, backendOrigin),
      {
        signal: request.signal,
        method: request.method,
        cache: "no-store",
        redirect: "error",
        headers: { ...backendHeaders(), "content-type": "application/json" },
        body: request.method === "POST" ? await request.text() : undefined,
      },
    );
    if (stream && upstream.ok)
      return new Response(upstream.body, {
        headers: {
          "content-type": "text/event-stream",
          "cache-control": "no-store",
          "x-accel-buffering": "no",
        },
      });
    if (evidence) {
      if (!upstream.ok) return new Response(null, { status: upstream.status });
      const type = upstream.headers.get("content-type")?.split(";")[0].trim();
      if (type !== "image/png" && type !== "image/jpeg") {
        return Response.json(
          { error: "Unsupported evidence format" },
          { status: 502 },
        );
      }
      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          "content-type": type,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
      });
    }
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
      },
    });
  } catch {
    return Response.json({ error: "Backend unavailable" }, { status: 503 });
  }
}
export { forward as GET, forward as POST };
