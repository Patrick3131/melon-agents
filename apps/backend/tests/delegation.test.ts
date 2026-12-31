import assert from "node:assert/strict";
import test from "node:test";
import type { Installation } from "@melon/agent-runtime/host";
import { grants, skills } from "../src/delegation";

function fixture(id: string, key: string, ready = false) {
  return {
    agent: { definition: { id, name: id, description: "Research." }, eve: { mount: id } },
    delegation: {
      authenticate: (req: Request) => req.headers.get("authorization") === key
        ? { principalType: "user", principalId: "owner", subject: "shared" } : null,
      scheduleDescription: "Can schedule.",
    },
    scheduleTool: {},
    scheduling: { state: ready ? "ready" : "disabled" },
  } as unknown as Installation;
}

test("discovery uses authorized installations, live scheduling and isolated Eve identities", async () => {
  const request = new Request("http://localhost", { headers: { authorization: "key" } });
  const a = fixture("first", "key", true);
  const b = fixture("second", "key");
  const entries = [a, b, fixture("private", "other"), { ...a, delegation: undefined }];
  const allowed = await grants(entries, request);
  assert.deepEqual(skills(allowed).map(s => [s.id, s.description]), [
    ["first", "Research. Can schedule."], ["second", "Research."],
  ]);
  assert.notEqual(allowed[0].auth.subject, allowed[1].auth.subject);
  assert.equal(allowed[1].auth.attributes?.melonMount, "second");
  assert.deepEqual(await grants(entries, new Request("http://localhost")), []);
});

test("delegated requests resolve current access and isolate history across assignment changes", async () => {
  const request = new Request("http://localhost", { headers: { authorization: "key" } });
  const entry = fixture("agent", "key");
  let scope: string | null = "one";
  entry.conversations = {
    sessionContext: async auth => {
      assert.equal(auth.attributes.melonMount, "agent");
      return scope ? { project: scope } : null;
    },
  };
  const read = async () => (await grants([entry], request))[0]?.auth;
  const first = await read();
  assert.equal(first.attributes.project, "one");
  assert.deepEqual(await read(), first);
  scope = "two";
  assert.notEqual((await read()).subject, first.subject);
  scope = null;
  assert.equal(await read(), undefined);
  entry.conversations.sessionContext = async () => { throw Error("offline"); };
  assert.equal(await read(), undefined);
});
