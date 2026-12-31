import adwatch from "@melon/competitor-ad-monitor";
import { service } from "@melon/competitor-ad-monitor/host/service";
import { workspaceHost } from "@melon/backend/workspace-host";
import { sql } from "@melon/backend/store";
export default adwatch({ ...service(sql), ...workspaceHost });
