import { setTimeout as wait } from "node:timers/promises";
import type { ProviderConfig } from "../../config";
import { boundedBody } from "../../web/types";

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// Only adapters choose the provider, endpoint and spend bounds. Never replay a
// billable POST, including after a timeout or failed polling request.
export function monid(config: ProviderConfig, parent?: AbortSignal, request = fetch) {
  async function call(
    path: string,
    signal: AbortSignal,
    body?: object,
    retryPoll = true,
  ): Promise<{ data: Record<string, unknown>; accepted: boolean }> {
    if (!config.monidKey) throw Error("Set MONID_API_KEY for Monid.");
    signal.throwIfAborted();
    const response = await request("https://api.monid.ai/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + config.monidKey,
        "Content-Type": "application/json",
      },
      body: body && JSON.stringify(body),
      signal,
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      // Polling an accepted run is safe to repeat. Never resubmit the paid POST.
      if (response.status === 429 && !body && retryPoll) {
        const header = response.headers.get("retry-after");
        const delay = !header
          ? 3000
          : /^\d+$/.test(header)
            ? Number(header) * 1000
            : Date.parse(header) - Date.now();
        if (Number.isFinite(delay) && delay <= 15000) {
          await wait(Math.max(1000, delay), undefined, { signal });
          return call(path, signal, undefined, false);
        }
      }
      throw Error("Monid request failed (HTTP " + response.status + ").");
    }
    const data = record(JSON.parse((await boundedBody(response, 16_000_000)).toString()));
    return { data, accepted: response.status === 202 };
  }
  return {
    async inspect(endpoint: string) {
      const timeout = AbortSignal.timeout(10000);
      const { data } = await call(
        "inspect",
        parent ? AbortSignal.any([parent, timeout]) : timeout,
        { provider: "sft", endpoint },
      );
      return record(record(data.inputSchema).properties);
    },
    async run(provider: string, endpoint: string, input: object): Promise<unknown> {
      const timeout = AbortSignal.timeout(75000);
      const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
      let { data, accepted } = await call("run", signal, {
        provider,
        endpoint,
        input,
      });
      const id = data.runId;
      while (accepted || data.status === "READY" || data.status === "RUNNING") {
        if (typeof id !== "string" || !/^[\w-]+$/.test(id)) throw Error("Invalid Monid run ID.");
        await wait(1500, undefined, { signal });
        ({ data, accepted } = await call("runs/" + id, signal));
      }
      const code = record(data.providerResponse).httpStatus;
      if (
        data.status !== "COMPLETED" ||
        data.output == null ||
        (code != null && !(typeof code === "number" && code >= 200 && code < 300))
      )
        throw Error(
          "Monid returned no successful result." +
            (code === 429 ? " Provider rate limited (HTTP 429)." : ""),
        );
      return data.output;
    },
  };
}
