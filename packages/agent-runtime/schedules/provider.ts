import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { CronDate } from "cron-parser";
import type {
  ScheduleExpression,
  ScheduleProvider,
  ScheduleProviderContext,
  ScheduleRecord,
} from "eve/schedules";
import type { ScheduleRun } from "@melon/agent-contract";
import type { Query } from "../host";
import { recurring } from "./timing";

type Context = ScheduleProviderContext;
type Job = ScheduleRecord & {
  payload: unknown;
  due: number | null;
  lease?: { token: string; until: number };
};
type Receipt = { id: string; result: ScheduleRecord | boolean | number };
type Bucket = { jobs: Job[]; receipts: Receipt[]; history?: ScheduleRun[] };

function next(expression: ScheduleExpression, now: number) {
  const zone = expression.timezone ?? "UTC";
  if (expression.type === "cron") {
    if (expression.jitter) throw Error("Jitter is not supported");
    return recurring(expression.cron, zone, now).next;
  }
  const time = new CronDate(expression.at, zone).getTime();
  if (!Number.isFinite(time)) throw Error("Invalid schedule time");
  return time > now ? time : null;
}

function record({ name, expression, scheduleId, state, createdAt, updatedAt, due }: Job) {
  return { name, expression, scheduleId, state, createdAt, updatedAt, next: due };
}

// A small installation's jobs and recent mutation receipts commit in one compare-and-swap.
// Only the opaque Eve envelope is persisted. Rebind the live target on each clock tick.
export function sqlSchedules(sql: Query, now = Date.now) {
  type Binding = { history?: ScheduleRun[]; snapshot?: { ctx: Context; jobs: Job[] } };
  const binding = new AsyncLocalStorage<Binding>();
  const editing = new AsyncLocalStorage<string>();
  // Check inside every CAS attempt. A replaced task may reuse the same name.
  function matches(job: Job, name: string) {
    const expected = editing.getStore();
    return job.name === name && (!expected || job.scheduleId === expected);
  }
  let initialized: Promise<unknown> | undefined;
  async function read(ctx: Context) {
    ctx.abortSignal.throwIfAborted();
    initialized ??= sql(
      "CREATE TABLE IF NOT EXISTS melon_schedules (scope TEXT PRIMARY KEY, rev BIGINT NOT NULL, body TEXT NOT NULL)",
    ).catch((error) => {
      initialized = undefined;
      throw error;
    });
    await initialized;
    const key = JSON.stringify([ctx.target.key, ctx.collection, ctx.namespace]);
    const [row] = await sql("SELECT rev,body FROM melon_schedules WHERE scope=$1", [key]);
    const bucket: Bucket = row ? JSON.parse(String(row.body)) : { jobs: [], receipts: [] };
    return { key, bucket, rev: Number(row?.rev ?? 0) };
  }

  async function mutate<T>(ctx: Context, fn: (bucket: Bucket) => T): Promise<T> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const { key, bucket, rev } = await read(ctx);
      const result = fn(bucket);
      if (result === undefined) return result;
      const rows = await sql(
        rev
          ? "UPDATE melon_schedules SET body=$2,rev=rev+1 WHERE scope=$1 AND rev=$3 RETURNING rev"
          : "INSERT INTO melon_schedules VALUES ($1,1,$2) ON CONFLICT(scope) DO NOTHING RETURNING rev",
        [key, JSON.stringify(bucket), ...(rev ? [rev] : [])],
      );
      if (rows.length) return result;
    }
    throw Error("Schedule changed concurrently. Retry the request.");
  }

  function write<T extends Receipt["result"]>(ctx: Context, fn: (jobs: Job[]) => T) {
    return mutate(ctx, ({ jobs, receipts }) => {
      const old = receipts.find((r) => r.id === ctx.operationId);
      if (old) return old.result as T;
      const result = fn(jobs);
      receipts.push({ id: ctx.operationId, result });
      if (receipts.length > 128) receipts.shift();
      return result;
    });
  }

  function find(jobs: Job[], name: string) {
    const job = jobs.find((j) => matches(j, name));
    if (!job) throw Error("Unknown schedule");
    return job;
  }
  function toggle(ctx: Context, name: string, active: boolean) {
    return write(ctx, (jobs) => {
      const job = find(jobs, name);
      if (job.state === "completed") throw Error("Schedule already completed");
      if (active === (job.state === "active")) return record(job);
      const due = active ? next(job.expression, now()) : null;
      if (active && due === null) throw Error("Choose a future time");
      Object.assign(job, { due, lease: undefined, state: active ? "active" : "inactive", updatedAt: now() });
      return record(job);
    });
  }

  async function deliver(ctx: Context, job: Job, executionId: string, at: number) {
    if (!ctx.target.deliver) throw Error("Eve delivery unavailable");
    await ctx.target.deliver({
      payload: job.payload,
      occurrence: {
        name: job.name,
        scheduleId: job.scheduleId,
        executionId,
        scheduledAt: new Date(at).toISOString(),
      },
    });
  }

  async function lookup(ctx: Context, name: string) {
    return (await read(ctx)).bucket.jobs.find((job) => job.name === name);
  }

  const provider: ScheduleProvider = {
    kind: "melon-sql",
    validateExpression(expression) {
      if (next(expression, now()) === null) throw Error("Choose a future time");
    },
    create(ctx, input) {
      return write(ctx, (jobs) => {
        if (jobs.some((j) => j.name === input.name)) throw Error("Schedule already exists");
        const createdAt = now();
        const due = next(input.expression, createdAt);
        if (due === null) throw Error("Choose a future time");
        const job: Job = {
          ...input,
          scheduleId: randomUUID(),
          state: "active",
          createdAt,
          updatedAt: createdAt,
          due,
        };
        jobs.push(job);
        return record(job);
      });
    },
    async get(ctx, name) {
      const job = await lookup(ctx, name);
      return job ? record(job) : null;
    },
    async getPayload(ctx, name) {
      // Eve checks the envelope scope and projects only the editable input.
      return (await lookup(ctx, name))?.payload ?? null;
    },
    async list(ctx, { cursor, limit = 20 }) {
      const scope = binding.getStore();
      const { jobs, history } = (await read(ctx)).bucket;
      if (scope && !cursor) scope.history = history;
      if (scope) scope.snapshot = { ctx, jobs };
      const start = Number(cursor ?? 0);
      if (!Number.isSafeInteger(start) || start < 0) throw Error("Invalid cursor");
      const end = start + limit;
      return { data: jobs.slice(start, end).map(record), cursor: end < jobs.length ? String(end) : null };
    },
    update(ctx, name, patch) {
      return write(ctx, (jobs) => {
        const job = find(jobs, name);
        const updatedAt = now();
        if (patch.expression) {
          const due = next(patch.expression, updatedAt);
          if (due === null) throw Error("Choose a future time");
          Object.assign(job, {
            expression: patch.expression,
            due: job.state === "active" ? due : null,
            lease: undefined,
          });
        }
        if (patch.payload !== undefined) job.payload = patch.payload;
        Object.assign(job, { updatedAt });
        return record(job);
      });
    },
    enable: (ctx, name) => toggle(ctx, name, true),
    disable: (ctx, name) => toggle(ctx, name, false),
    delete(ctx, name) {
      return write(ctx, (jobs) => {
        const index = jobs.findIndex((j) => matches(j, name));
        if (index < 0 && editing.getStore()) throw Error("Schedule changed");
        return index >= 0 && !!jobs.splice(index, 1).length;
      });
    },
    async invoke(ctx, name) {
      const job = find((await read(ctx)).bucket.jobs, name);
      if (job.state === "completed") throw Error("Schedule already completed");
      const at = await write(ctx, () => now());
      await deliver(ctx, job, "manual-" + ctx.operationId, at);
    },
  };

  // A scoped list inside an Eve context supplies the current process's Eve delivery
  // callback after a restart. Ordinary list calls never dispatch anything.
  async function bound(bind: () => Promise<unknown>) {
    const scope: Binding = {};
    await binding.run(scope, bind);
    if (!scope.snapshot?.ctx.target.deliver) throw Error("No bound schedule delivery");
    return scope.snapshot;
  }
  const due = (j: Job) =>
    j.state === "active" && j.due !== null && j.due <= now() && (!j.lease || j.lease.until <= now());
  async function hasDue(bind: () => Promise<unknown>) {
    return (await bound(bind)).jobs.some(due);
  }
  async function tick(bind: () => Promise<unknown>) {
    const { ctx, jobs } = await bound(bind);
    for (const candidate of jobs.filter(due)) {
      const token = randomUUID();
      const job = await mutate(ctx, (bucket) => {
        const current = bucket.jobs.find((j) => j.scheduleId === candidate.scheduleId);
        if (!current || !due(current)) return;
        current.lease = { token, until: now() + 300000 };
        return current;
      });
      if (!job || job.due === null) continue;
      try {
        await deliver(ctx, job, job.scheduleId + "-" + job.due, job.due);
      } catch {
        // Leave the lease to expire. A failed job must not starve other jobs.
        console.error("Schedule delivery failed", job.scheduleId);
        continue;
      }
      await mutate(ctx, (bucket) => {
        const current = bucket.jobs.find((j) => j.lease?.token === token);
        if (!current) return;
        // Eve accepted the dispatch. This does not imply the downstream task succeeded.
        const history = bucket.history ??= [];
        history.unshift({
          id: job.scheduleId + "-" + job.due,
          scheduleId: job.scheduleId,
          name: job.displayName || job.name,
          scheduledAt: job.due ?? undefined,
          ranAt: now(),
          timezone: job.expression.timezone ?? "UTC",
          outcome: "dispatched",
        });
        bucket.history = history.slice(0, 50);
        const following = current.expression.type === "single" ? null : next(current.expression, now());
        Object.assign(current, {
          due: following,
          lease: undefined,
          state: following === null ? "completed" : "active",
          updatedAt: now(),
        });
        return true;
      });
    }
  }
  // Read through Eve's authorized list so history uses exactly the same scope.
  async function dashboardList<T>(list: () => Promise<T>) {
    const scope: Binding = {};
    const page = await binding.run(scope, list);
    return { ...page, history: scope.history ?? [] };
  }
  function editById<T>(id: string, operation: () => Promise<T>) {
    return editing.run(id, operation);
  }
  return { provider, tick, hasDue, dashboardList, editById };
}
