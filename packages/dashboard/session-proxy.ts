// Mount at /eve/v1/[...path] on a trusted operator dashboard.
export function sessionProxy(
  connection: () => { origin: string; token?: string },
) {
  return async (
    request: Request,
    context: { params: Promise<{ path: string[] }> },
  ) => {
    const path = (await context.params).path.join("/");
    const allowed =
      request.method === "GET"
        ? /^(health|session\/[\w-]+\/(?:descendants\/)?stream)$/
        : /^session(?:\/[\w-]+(?:\/cancel)?)?$/;
    if (!allowed.test(path)) return new Response(null, { status: 404 });
    const origin = request.headers.get("origin");
    if (request.method === "POST" && origin) {
      const expected = new URL(request.url);
      expected.host = request.headers.get("host") || expected.host;
      if (origin !== expected.origin)
        return new Response(null, { status: 403 });
    }
    const { origin: upstream, token } = connection();
    const url = new URL("/eve/v1/" + path, upstream);
    url.search = new URL(request.url).search;
    const headers = new Headers({ "content-type": "application/json" });
    if (token) headers.set("authorization", "Bearer " + token);
    const response = await fetch(url, {
      method: request.method,
      headers,
      redirect: "error",
      cache: "no-store",
      body: request.method === "POST" ? await request.text() : undefined,
      signal: request.signal,
    });
    const outgoing = new Headers({ "cache-control": "no-store" });
    for (const key of [
      "content-type",
      "x-eve-stream-version",
      "x-eve-observation-key",
      "x-eve-stream-tail-index",
    ]) {
      const value = response.headers.get(key);
      if (value) outgoing.set(key, value);
    }
    return new Response(response.body, {
      status: response.status,
      headers: outgoing,
    });
  };
}
