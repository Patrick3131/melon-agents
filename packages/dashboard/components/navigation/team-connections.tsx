import * as Dialog from "@radix-ui/react-dialog";
import type { Definition } from "@melon/agent-contract";
import { Plug, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { connectionStates, integrationsForRole } from "../../lib/inspector";
import { teamLink } from "../../lib/teams";
import { agentLabels } from "../../lib/directory";
import s from "./navigation.module.css";

// Use only the authorized directory. Opening this comparison never triggers
// discovery for the entire team or retrieves a single extra profile.
export function TeamConnections({ team, members, close }: {
  team: string; members: Definition[]; close: () => void;
}) {
  const [open, show] = useState(false);
  const rows = members.map(member => ({
    member, items: integrationsForRole(member, member.roles?.find(role => role.kind === "lead")),
  }));
  const items = rows.flatMap(row => row.items);
  const labels = agentLabels(members);
  if (!items.length) return null;
  const columns = [...new Map(items.map(item => [item.kind + "/" + item.id, item])).values()]
    .sort((a, b) => a.kind.localeCompare(b.kind));
  return <Dialog.Root open={open} onOpenChange={show}>
    <Dialog.Trigger className={s.primary}><Plug size={16} aria-hidden />Connections</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className={s.overlay}/>
      <Dialog.Content className={s.comparison}>
        <div className={s.heading}>
          <Dialog.Title>{team} · Connections</Dialog.Title>
          <Dialog.Close className={s.icon} aria-label="Close connections"><X size={16} /></Dialog.Close>
        </div>
        <Dialog.Description>
          Select a member to check live dashboard access. This table shows configuration only. A dash means the integration isn’t listed.
        </Dialog.Description>
        <div className={s.matrix} tabIndex={0} role="region" aria-label="Member connections">
          <table>
            <thead><tr>
              <th scope="col">Member</th>
              {columns.map(col => <th scope="col" key={col.kind + "/" + col.id}>
                {col.name}<small>{col.kind === "channel" ? "Incoming" : col.mcp ? "MCP actions" : "Service actions"}</small>
              </th>)}
            </tr></thead>
            <tbody>{rows.map(({ member, items }) => <tr key={member.id}>
              <th scope="row"><Link prefetch={false}
                href={teamLink(team, "members", { agent: member.id }) + "#connections"}
                onNavigate={() => { show(false); close(); }}>{labels.get(member.id)}</Link></th>
              {columns.map(col => {
                const item = items.find(row => row.kind === col.kind && row.id === col.id);
                return <td key={col.kind + "/" + col.id} data-state={item?.status}>
                  {item ? connectionStates[item.status] : "—"}
                </td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
