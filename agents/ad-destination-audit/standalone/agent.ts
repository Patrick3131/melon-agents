import { defineAgent } from "eve";
import { model, sessionHistory } from "@melon/agent-runtime";

export default defineAgent({
  experimental: { workflow: sessionHistory },
  model,
  defaultTools: false,
});
