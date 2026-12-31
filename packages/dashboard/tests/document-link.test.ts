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
