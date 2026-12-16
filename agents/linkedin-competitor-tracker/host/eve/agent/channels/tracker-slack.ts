import { agentSlack } from "@melon/agent-runtime/slack-channel";
import { trackerConfig } from "@melon/linkedin-competitor-tracker/host/config";

export default agentSlack(trackerConfig, "tracker");
