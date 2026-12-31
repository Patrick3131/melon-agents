import { resolve } from "node:path";
import { assignmentHook } from "@melon/agent-runtime/assignment-hook";
import { coordination } from "@melon/agent-runtime/coordination";
import type { Installation } from "@melon/agent-runtime/host";
import { storage } from "../config";
import { databaseScope } from "./databases";
import type { WorkspaceResolver } from "./session";

// The same trusted namespace that shares tables shares assignments. Custom
// publishers (for example cross-agent handoffs) keep their own complete ledger.
export function assignmentDefaults(entries: Installation[]) {
  const publishers = new Map<string, ReturnType<typeof coordination>>();
  const custom = new Set(entries.flatMap(({agent,sharedWorkspace: w}) => {
    const key = databaseScope(agent.definition.id,w);
    return key && (w?.knowledge?.some(s => s.id === "coordination") ||
      w?.attachedDatabases?.some(d => d.id === "activity")) ? [key] : [];
  }));
  const installations = entries.map(entry => {
    const {agent,sharedWorkspace: w} = entry;
    const key = databaseScope(agent.definition.id,w);
    if (!key || !w || !entry.access || custom.has(key)) return entry;
    const ledger = coordination(resolve(storage.directory,"coordination",storage.postgres ? "postgres" : "local",key));
    publishers.set(agent.definition.id,ledger);
    const workspace = {...ledger.workspace,
      collection:{id:"assignments-"+key,name:"Assignments",shared:true},
    };
    return {...entry,sharedWorkspace:{...w,
      knowledge:[...(w.knowledge ?? []),workspace],
      attachedDatabases:[...(w.attachedDatabases ?? []),ledger.activity],
    }};
  });
  function hooks(grant: WorkspaceResolver) {
    return assignmentHook(async ({session}) => {
      const mount = session.auth.current?.attributes.melonMount;
      const entry = entries.find(e => mount && e.agent.eve?.mount === mount);
      if (!entry) return;
      const {id: agent,name} = entry.agent.definition;
      const ledger = publishers.get(agent);
      if (!ledger) return;
      const scope = await grant(session);
      if (scope?.agent !== agent || scope.audience !== entry.sharedWorkspace?.audience) return;
      return {ledger,ticket:session.id,lead:name};
    });
  }
  return { installations,hooks };
}
