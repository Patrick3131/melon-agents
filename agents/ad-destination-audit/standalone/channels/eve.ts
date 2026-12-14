import { eveChannel } from "eve/channels/eve";
import { assessmentAuth } from "@melon/agent-runtime";
export default eveChannel({ auth: assessmentAuth });
