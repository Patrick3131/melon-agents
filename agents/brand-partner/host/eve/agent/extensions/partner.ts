import partner from "@melon/brand-partner";
import { workspaceHost } from "@melon/backend/workspace-host";
import { workspaceGrant } from "@melon/backend/workspace-access";
import { rosterScope } from "@melon/brand-partner/host/roster";
import { saveEvent, sql, isRunning, readRun } from "@melon/backend/store";

export default partner({
  ...workspaceHost,
  workspaceGrant,
  rosterScope,
  saveEvent,
  sql,
  isRunning,
  readRun,
});
