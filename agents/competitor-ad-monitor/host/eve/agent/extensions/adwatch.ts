import adwatch from "@melon/competitor-ad-monitor";
import { service } from "@melon/competitor-ad-monitor/host/service";
import { scopedWorkspaceHost } from "@melon/backend/workspace-host";
import { analystDocuments } from "@melon/competitor-ad-monitor/host/access";
import { sql } from "@melon/backend/store";
export default adwatch({ ...service(sql), ...scopedWorkspaceHost(analystDocuments) });
