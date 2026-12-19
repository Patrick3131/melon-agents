import type { ResearchAccess } from "@melon/agent-runtime/web-tools";
import { mount } from "../../config";

export const operator: ResearchAccess = session => {
  const auth = session.auth.current;
  return !session.parent && auth?.authenticator === "workbench-operator" &&
    auth.principalId === "local-operator" && auth.attributes.melonMount === mount &&
    auth.attributes.address === "dashboard";
};
