import { agentSlack } from "@melon/agent-runtime/slack-channel";
import { adwatchConfig, toolLabels } from "@melon/competitor-ad-monitor/config";

export default agentSlack(adwatchConfig, "adwatch", toolLabels);
