import type { shopifyPage } from "./shopify";
import type { WebProvider } from "../config";

export interface BrowserPage {
  provider: WebProvider;
  statusCode: number | null;
  finalUrl: string | null;
  title: string;
  text: string;
  navigationSucceeded: boolean;
  fresh: boolean;
  screenshot?: string;
  shopify?: ReturnType<typeof shopifyPage>;
}

export interface BrowserOptions {
  screenshot?: boolean;
  signal?: AbortSignal;
}

export type BrowserVerification = (
  url: string,
  options?: BrowserOptions,
) => Promise<BrowserPage>;

export interface NativeWebTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute(input: Record<string, unknown>): Promise<unknown>;
}

// The run store accepts PNG/JPEG screenshots up to nine megabytes.
export function screenshotBytes(encoded: string | undefined) {
  if (!encoded || encoded.length > 12_000_000) return undefined;
  const image = Buffer.from(encoded, "base64");
  if (
    image
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
    (image[0] === 255 && image[1] === 216 && image[2] === 255)
  )
    return image.toString("base64");
  return undefined;
}

export async function boundedBody(
  response: Response,
  maxBytes: number,
): Promise<Buffer> {
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > maxBytes
  ) {
    await response.body?.cancel();
    throw new Error(
      "The web provider returned an unavailable or oversized response.",
    );
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.length;
      if (length > maxBytes) {
        await reader.cancel();
        throw new Error("The web provider response exceeded the size limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}
