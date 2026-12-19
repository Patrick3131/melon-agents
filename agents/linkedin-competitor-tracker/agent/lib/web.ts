import { webResearcher } from "@melon/web-researcher/subagent";
import { models } from "../../config";
import tracker from "../extension";

export const { agent, tools } = webResearcher((session) => {
  const grant = tracker.config.authorize(session);
  return !!grant && !grant.digest && !grant.report;
}, models.subagents.web_researcher);
