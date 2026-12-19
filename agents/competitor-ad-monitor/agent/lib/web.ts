import { webResearcher } from "@melon/web-researcher/subagent";
import { models } from "../../config";
import adwatch from "../extension";

export const { agent, tools } = webResearcher((session) => {
  const grant = adwatch.config.authorize(session);
  return !!grant && !grant.digest;
}, models.subagents.web_researcher);
