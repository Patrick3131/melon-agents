import type { NextConfig } from "next";
const config: NextConfig = {
  devIndicators: false,
  allowedDevOrigins: ["127.0.0.1"],
  transpilePackages: ["@melon/dashboard", "@melon/agent-contract"],
  // The catch-all page only validates the address. Data lives in the mounted workbench.
  experimental: { staleTimes: { dynamic: 60 } },
};
export default config;
