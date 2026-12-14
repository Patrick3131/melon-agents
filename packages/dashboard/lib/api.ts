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
      if (attempt >= 8 || !(error instanceof TypeError || (status && [502, 503, 504].includes(status))))
        throw error;
      onRetry("Waiting for the backend. Retrying…");
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", cancel);
          resolve();
        }, Math.min(1000 * 2 ** attempt, 10000));
        function cancel() {
          clearTimeout(timer);
          reject(signal.reason);
        }
        signal.addEventListener("abort", cancel, { once: true });
      });
    }
  }
}
