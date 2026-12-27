import type { Installation } from "@melon/agent-runtime/host";
import { assignment } from "@melon/agent-runtime/inspection";
import agent from "../definition";

export const installation: Installation = {
  agent,
  conversations: {
    dashboardChat: true,
    assignment,
  },
};
