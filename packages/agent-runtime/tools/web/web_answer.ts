import type { providerConfig } from "@melon/tool-providers/research-web";

export default {
  name: "web_answer",
  enabled: (config: ReturnType<typeof providerConfig>) => !!config.discoveryUrl,
};
