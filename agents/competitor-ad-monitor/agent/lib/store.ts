import { randomUUID } from "node:crypto";
import type { Query } from "@melon/agent-runtime/host";
import type { Timing } from "@melon/agent-runtime/schedules";
import { emptyHistory, type History, type List, type Progress, type Run } from "./collector";

export type Settings = Timing &
  List & {
    revision: number;
    previous?: List;
    destination?: string;
  };
export type Delivery = {
  run: string;
  notify: string;
  attempts: number;
  accepted?: boolean;
  failed?: boolean;
  retryAt?: number;
};
export function handoff(item?: Delivery) {
  if (!item) return;
  return {
    attempts: item.attempts,
    state: item.accepted ? "accepted by Eve" : item.failed ? "failed" : "pending",
    retryAt: item.retryAt,
  };
}
export type Job = {
  explorationStarts?: number[];
  country?: string;
  history: History;
  progress?: Progress;
  revision?: number;
  last?: Run;
  cooldowns: Record<string, number>;
  next: number;
};
const defaults: Settings = { revision: 0, country: "US", watches: [] };
export class Busy extends Error {}
export function store(sql: Query, scope: string) {
  const query = (stmt: string, ...args: (string | number)[]) => sql(stmt, [scope, ...args]);
  let ready: Promise<unknown> | undefined;
  async function init() {
    ready ??= sql(`CREATE TABLE IF NOT EXISTS adwatch_data (
      scope TEXT, id TEXT, body TEXT NOT NULL, stamp BIGINT NOT NULL, lease TEXT, expires BIGINT DEFAULT 0,
      PRIMARY KEY(scope,id))`).catch((error) => {
      ready = undefined;
      throw error;
    });
    await ready;
  }
  async function get<T>(id: string) {
    await init();
    const [row] = await query("SELECT body FROM adwatch_data WHERE scope=$1 AND id=$2", id);
    return row ? (JSON.parse(String(row.body)) as T) : undefined;
  }
  async function add(id: string, body: unknown) {
    await query(
      "INSERT INTO adwatch_data(scope,id,body,stamp) VALUES($1,$2,$3,$4) ON CONFLICT(scope,id) DO NOTHING",
      id,
      JSON.stringify(body),
      Date.now(),
    );
  }
  // Serialize writers across workers. An expired owner cannot commit a late response.
  async function locked<T, R>(
    id: string,
    initial: T,
    fn: (value: T, save: (stamp?: number) => Promise<void>) => Promise<R>,
  ) {
    await init();
    await add(id, initial);
    const token = randomUUID();
    const [row] = await query(
      `UPDATE adwatch_data SET lease=$3,expires=$4 WHERE scope=$1 AND id=$2
      AND (lease IS NULL OR expires<$5) RETURNING body`,
      id,
      token,
      Date.now() + 120000,
      Date.now(),
    );
    if (!row) throw new Busy("Operation already in progress");
    const value = JSON.parse(String(row.body)) as T;
    async function save(stamp?: number) {
      const result = await query(
        `UPDATE adwatch_data SET body=$4,expires=$5${stamp === undefined ? "" : ",stamp=$6"} WHERE scope=$1 AND id=$2 AND lease=$3 RETURNING id`,
        id,
        token,
        JSON.stringify(value),
        Date.now() + 120000,
        ...(stamp === undefined ? [] : [stamp]),
      );
      if (!result.length) throw Error("Lease expired");
    }
    try {
      return await fn(value, save);
    } finally {
      await query("UPDATE adwatch_data SET lease=NULL WHERE scope=$1 AND id=$2 AND lease=$3", id, token);
    }
  }
  async function change(edit: (s: Settings) => void) {
    return locked("settings", defaults, async (s, save) => {
      edit(s);
      s.revision++;
      await save();
      return s;
    });
  }
  async function history(offset: number) {
    await init();
    const rows = await query(
      `SELECT r.body, d.body AS delivery FROM adwatch_data r
       LEFT JOIN adwatch_data d ON d.scope=r.scope AND d.id='pending:' || substr(r.id,5)
       WHERE r.scope=$1 AND r.id LIKE 'run:%' ORDER BY r.stamp DESC,r.id DESC LIMIT 10 OFFSET $2`,
      offset,
    );
    return rows.map(({ body, delivery }) => {
      const { id, date, calls, coverage, changes } = JSON.parse(String(body)) as Run;
      return {
        id,
        date,
        calls,
        changes: changes.length,
        coverage,
        handoff: delivery ? handoff(JSON.parse(String(delivery))) : undefined,
      };
    });
  }
  const emptyJob: Job = { history: emptyHistory(), next: 0, cooldowns: {} };
  return {
    init,
    get,
    add,
    change,
    history,
    locked,
    settings: async () => (await get<Settings>("settings")) ?? defaults,
    job: <T>(fn: (job: Job, save: (stamp?: number) => Promise<void>) => Promise<T>) =>
      locked("collector", emptyJob, fn),
    run: (id: string) => get<Run>("run:" + id),
    async pending() {
      return query(
        "SELECT id FROM adwatch_data WHERE scope=$1 AND id LIKE 'pending:%' AND stamp<=$2 ORDER BY stamp,id LIMIT 1",
        Date.now(),
      );
    },
  };
}
export type Store = ReturnType<typeof store>;
