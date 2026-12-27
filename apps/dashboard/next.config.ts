import { resolve } from "node:path";
import type { NextConfig } from "next";
const config: NextConfig = {
  output: process.env.MELON_STANDALONE === "1" ? "standalone" : undefined,
  outputFileTracingRoot: resolve(process.cwd(), "../.."),
  devIndicators: false,
  allowedDevOrigins: ["127.0.0.1"],
  transpilePackages: ["@melon/dashboard", "@melon/agent-contract"],
  // The catch-all page only validates the address. Data lives in the mounted workbench.
  experimental: { staleTimes: { dynamic: 60 } },
};
export default config;
