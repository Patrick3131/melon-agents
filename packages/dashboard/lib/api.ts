import { development } from "./config";

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch("/api/" + path, { ...options, cache: "no-store" });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw Object.assign(new Error(body?.error || "Request failed"), {
      status: res.status,
    });
  }
  return res.json();
}

// A backend rebuild can outlast the first page load. Only retry reads.
export async function readWhenReady<T>(
  path: string,
  signal: AbortSignal,
  onRetry: (message: string) => void,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await api<T>(path, { signal });
    } catch (error) {
      signal.throwIfAborted();
      const status = (error as { status?: number }).status;
      const transient = error instanceof TypeError || (status && [502, 503, 504].includes(status));
      if (!transient || (path !== "catalog" && attempt >= 8)) throw error;
      onRetry(path === "catalog" && development
        ? "Waiting for the local backend. Eve builds the agents on startup. Retrying automatically…"
        : "Waiting for the backend. Retrying…");
      // Stay responsive during an initial build, then back off for longer outages.
      const delay = path === "catalog" && attempt < 8
        ? Math.min((attempt + 1) * 1000, 3000)
        : Math.min(1000 * 2 ** attempt, 10000);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", cancel);
          resolve();
        }, delay);
        function cancel() {
          clearTimeout(timer);
          reject(signal.reason);
        }
        signal.addEventListener("abort", cancel, { once: true });
      });
    }
  }
}
