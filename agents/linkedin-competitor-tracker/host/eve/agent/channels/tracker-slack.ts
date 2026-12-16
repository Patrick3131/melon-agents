import { agentSlack } from "@melon/agent-runtime/slack-channel";
import { trackerConfig, toolLabels } from "@melon/linkedin-competitor-tracker/host/config";

export default agentSlack(trackerConfig, "tracker", toolLabels);
