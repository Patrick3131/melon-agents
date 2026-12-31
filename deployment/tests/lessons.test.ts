import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { roleLessons } from "@melon/agent-runtime/document-root";
import { collections } from "../../apps/backend/src/workspace/knowledge";
import { documents } from "../../apps/backend/src/workspace/documents";
import { lessonContext } from "../../apps/backend/src/workspace/lessons";
import { restrictedWake, workingScope, type WorkspaceResolver } from "../../apps/backend/src/workspace/session";

test("registered roles see their own corrections across chats, never another project or a stale write", async t => {
  const directory = await mkdtemp(join(tmpdir(), "role-notes-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let allowed = true;
  const session = { id: "first" } as Parameters<WorkspaceResolver>[0];
  const next = { ...session, id: "second" };
  function bind(project: string, role?: string): WorkspaceResolver {
    const sources = ["writer", "reader"].map(id =>
      roleLessons(id, id, () => join(directory, project, id), () => allowed));
    return async session => {
      const audience = "fixture";
      const author = "specialist";
      const knowledge = await collections(sources, { kind: "agent", session, audience, author, role });
      return { agent: "fixture", audience, author, writable: true, knowledge };
    };
  }
  const writer = bind("one", "writer");
  const other = bind("two", "writer");
  const grant = await writer(session);
  assert.equal(grant?.knowledge?.length, 1);
  const note = grant!.knowledge![0];
  assert.ok(note.root);
  assert.equal(note.writable, false);
  assert.equal(await readFile(join(note.root, "lessons.md"), "utf8"), "");
  assert.notEqual(workingScope(grant), workingScope(await other(session)));
  const store = documents(async () => {
    const current = await writer(session);
    return current?.knowledge?.some(s => s.edit && s.root === note.root)
      ? { ...current, collectionRoot: note.root } : null;
  });
  const { revision } = await store.read("lessons.md");
  const save = (body: string) => store.save({path:"lessons.md",parent:revision,body});
  await save("Prefer short greetings");
  assert.match((await lessonContext(writer, next))!, /short greetings/);
  await assert.rejects(save("Overwrite"), /changed/);
  for (const resolve of [other, bind("one", "reader")]) {
    assert.doesNotMatch((await lessonContext(resolve, next))!, /short greetings/);
    assert.ok(!(await resolve(session))?.knowledge?.some(source => source.root === note.root));
  }
  assert.equal(await lessonContext(bind("one"), next), null);
  allowed = false;
  assert.equal(await lessonContext(writer, next), null);
  await assert.rejects(save("Revoked"), /denied/);
});

test("only signed schedules may resume with a strict subset and no new grants", () => {
  const grant = { agent: "fixture", audience: "one", author: "coordinator", writable: true };
  const shared = { id: "shared", label: "Team", writable: false, root: "/team" };
  const note = { ...shared, id: "lessons", lesson: true, root: "/one" };
  const full = workingScope({ ...grant, knowledge: [shared, note] });
  const partial = workingScope({ ...grant, knowledge: [shared] });
  for (const [authenticator, principalId] of [["workspace-schedule","workspace/home"],["scheduled-wake","scheduled-wake/home"]]) {
    const caller = { authenticator, principalId, principalType: "service" as const, attributes: { melonMount: "home" } };
    assert.ok(restrictedWake(caller, full, partial));
    assert.ok(!restrictedWake(caller, partial, full));
    assert.ok(!restrictedWake({ ...caller, principalId: "other" }, full, partial));
    assert.ok(!restrictedWake(caller, full, workingScope({ ...grant, audience: "two", knowledge: [shared] })));
    assert.ok(!restrictedWake(caller, full, workingScope({ ...grant, knowledge: [{ ...shared, writable: true }] })));
    assert.ok(!restrictedWake(caller, full, workingScope({ ...grant, knowledge: [{ ...note, root: "/two" }] })));
  }
});
