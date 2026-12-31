import test from "node:test";
import assert from "node:assert/strict";
import { documentLink } from "../lib/document-link";

test("workspace links resolve evidence beside the plan and stay inside the collection", () => {
  const link = (href: string) => documentLink("research/ads/plan.md", href, path => "/files/" + path);
  assert.equal(link("advertisers.csv"), "/files/research/ads/advertisers.csv");
  assert.equal(link(".././new%20plan.md#intro"), "/files/research/new plan.md#intro");
  assert.equal(link("https://example.org"), "https://example.org");
  for (const path of ["../../../a", "../../%2e%2e/a", "%2froot", "a%5cb", "%xy"])
    assert.equal(link(path), undefined);
});

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "../components/markdown";

test("Markdown resolves absolute team evidence links through the workspace reader", () => {
  const globals = globalThis as typeof globalThis & { React?: typeof React };
  const previous = globals.React;
  globals.React = React;
  try {
    const html = renderToStaticMarkup(React.createElement(Markdown, {
      text: "[data](/workspace/Reviews/data.csv) [notes](notes.md) [source](https://example.org/a)",
      workspaceHref: path => "/files/" + path.slice("/workspace/".length),
      fileHref: path => documentLink("Reviews/report.md", path, file => "/files/" + file),
    }));
    assert.match(html, /href="\/files\/Reviews\/data.csv"/);
    assert.match(html, /href="\/files\/Reviews\/notes.md"/);
    assert.match(html, /href="https:\/\/example.org\/a"/);
  } finally { globals.React = previous; }
});

import { workspaceFileHref, teamResources } from "../lib/teams";
import { explorerLayout } from "../components/workspace/workspace-selection";
import type { Definition } from "@melon/agent-contract";

test("the team root, profile and connected sources have one location each", () => {
  const members = [{ id:"lead", resources:[
    { id:"folder-team",folder:"team" }, { id:"folder-instructions",folder:"instructions",workspacePath:"Agents/Lead" },
    { id:"folder-lessons",folder:"lessons", workspacePath:"Agents/Lead/lessons.md",singleFile:"lessons.md",explorer:{parent:"instructions"} },
    { id:"folder-roster",folder:"roster",workspacePath:"TEAM.md",singleFile:"TEAM.md" },
    { id:"folder-book",folder:"book",workspacePath:"Book" },
    { id:"folder-style",folder:"style",workspacePath:"Book/Style.md",singleFile:"voice.md" },
    { id:"folder-notes",folder:"notes",workspacePath:"Book/Examples" },
  ] }] as unknown as Definition[];
  const { roots, children } = explorerLayout(members,teamResources(members));
  assert.deepEqual(roots.map(r=>r.resource.folder),["team","instructions","roster","book"]);
  assert.equal(children.get(roots[1])?.[0].path, "lessons.md");
  assert.match(workspaceFileHref("Authors",members,"lead","/workspace/Agents/Lead/agent.md")!, /view=folder-instructions&file=agent.md/);
  assert.match(workspaceFileHref("Authors",members,"lead","/workspace/TEAM.md")!, /view=folder-roster&file=TEAM.md/);
  assert.deepEqual(children.get(roots[3])?.map(c=>c.path),["Style.md","Examples/"]);
  const href = (path:string) => workspaceFileHref("Authors",members,"lead","/workspace/Book/"+path);
  assert.match(href("Style.md")!, /view=folder-style&file=voice.md/);
  assert.match(href("Examples/a.md")!, /view=folder-notes&file=a.md/);
  assert.match(href("Brief.md")!, /view=folder-book&file=Brief.md/);
});
