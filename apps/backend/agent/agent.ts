import { defineAgent } from "eve";
import { storage } from "../src/config";
import { model, configureProvider, sessionHistory } from "@melon/agent-runtime";

configureProvider();
export default defineAgent({
  model,
  // Expose file tools only through the authenticated workspace resolver.
  defaultTools: false,
  experimental: {
    workflow: {
      world: storage.postgres ? "@workflow/world-postgres" : "local",
      ...sessionHistory,
    },
  },
});
