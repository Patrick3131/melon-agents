import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { sessionProxy } from "../session-proxy";
test("loopback host survives Next URL normalization and Eve stream headers survive the proxy", async () => {
  const upstream = createServer((_req, res) => {
    res.setHeader("x-eve-stream-version", "27");
    res.end("ok");
  });
  try {
    await new Promise<void>((resolve) =>
      upstream.listen(0, "127.0.0.1", resolve),
    );
    const proxy = sessionProxy(() => ({
      origin: "http://127.0.0.1:" + (upstream.address() as AddressInfo).port,
    }));
    const request = (origin: string) =>
      new Request("http://localhost:3220/eve/v1/session", {
        method: "POST",
        headers: { host: "127.0.0.1:3220", origin },
        body: "{}",
      });
    const context = { params: Promise.resolve({ path: ["session"] }) };
    assert.equal(
      (await proxy(request("https://elsewhere.test"), context)).status,
      403,
    );
    const response = await proxy(request("http://127.0.0.1:3220"), context);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-eve-stream-version"), "27");
    assert.equal(await response.text(), "ok");
  } finally {
    upstream.closeAllConnections();
    upstream.close();
  }
});

test("specialist streams forward the child selector and Eve provenance", async () => {
  let requested = "";
  const upstream = createServer((req, res) => {
    requested = req.url || "";
    res.setHeader("x-eve-observation-key", "child-observation");
    res.end("event");
  });
  try {
    await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
    const origin = "http://127.0.0.1:" + (upstream.address() as AddressInfo).port;
    const proxy = sessionProxy(() => ({ origin }));
    const path = ["session","root","descendants","stream"];
    const route = "/eve/v1/" + path.join("/") + "?children=child&startIndex=4";
    const response = await proxy(new Request(origin + route), { params: Promise.resolve({path}) });
    assert.equal(requested, route);
    assert.equal(response.headers.get("x-eve-observation-key"), "child-observation");
    assert.equal(await response.text(), "event");
  } finally { upstream.closeAllConnections(); upstream.close(); }
});
