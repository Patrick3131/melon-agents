import { agentSlack } from "@melon/agent-runtime/slack-channel";
import { partnershipConfig, toolLabels } from "@melon/brand-partner/host/config";

export default agentSlack(partnershipConfig, "partner", toolLabels);
