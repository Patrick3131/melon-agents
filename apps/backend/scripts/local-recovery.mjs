import { tracingChannel } from "node:diagnostics_channel";

// Recovery requests can arrive before the direct workflow handler is ready.
// Hold only the initial local queue POSTs until this process owns the port.
// No replay, retry or changes to Eve's recovery policy.
export function localRecoveryOptions(env) {
  return [env.NODE_OPTIONS, "--import=" + import.meta.url].filter(Boolean).join(" ");
}

const base = process.env.WORKFLOW_LOCAL_BASE_URL;
if (
  process.argv[1]?.endsWith("/.output/server/index.mjs") &&
  process.env.MELON_WORLD !== "postgres" &&
  /^http:\/\/127\.0\.0\.1:\d+$/.test(base ?? "")
) {
  const port = Number(new URL(base).port);
  const original = globalThis.fetch;
  const listening = tracingChannel("net.server.listen").asyncEnd;
  const { promise, resolve } = Promise.withResolvers();
  const timeout = setTimeout(release, 15000).unref();
  function release() {
    clearTimeout(timeout);
    listening.unsubscribe(onListen);
    if (globalThis.fetch === waitForListener) globalThis.fetch = original;
    resolve();
  }
  function onListen({ server }) {
    if (server.address()?.port === port) release();
  }
  async function waitForListener(url, options) {
    if (
      options?.method === "POST" &&
      String(url) === base + "/.well-known/workflow/v1/flow" &&
      new Headers(options.headers).has("x-vqs-queue-name")
    ) await promise;
    return original(url, options);
  }
  listening.subscribe(onListen);
  globalThis.fetch = waitForListener;
}
