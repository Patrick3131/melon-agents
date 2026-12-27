import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ResultRow } from "../components/chat/result-row";

const globals = globalThis as typeof globalThis & { React?: typeof React };
const previous = globals.React;
test.before(() => { globals.React = React; });
test.after(() => { globals.React = previous; });

const item = { id: "episode/42", title: "Forest life", contributors: [] };
const href = "/collections/media?view=clips";
const name = { id: "name", label: "Name", type: "text" as const };
const minutes = { id: "minutes", label: "Minutes", type: "number" as const };

test("the record link follows the text title when display columns move", () => {
  for (const first of [true, false]) {
    const html = renderToStaticMarkup(React.createElement(ResultRow, {
      href, item, columns: first ? [name, minutes] : [minutes, name],
      row: first ? [item.title, 19] : [19, item.title],
    }));
    assert.match(html, /<td>19<\/td>/);
    assert.match(html, /href="\/collections\/media\?view=clips&amp;record=episode%2F42">Forest life<\/a>/);
    assert.equal(html.match(/<a /g)?.length, 1);
  }
});

test("opening a record preserves the source link when no text column holds the title", () => {
  const html = renderToStaticMarkup(React.createElement(ResultRow, {
    href, item, columns: [{ id: "source", label: "Source", type: "link" }],
    row: [{ href: "https://example.test/forest", label: item.title }],
  }));
  assert.match(html, /href="https:\/\/example.test\/forest"[^>]*>Forest life<\/a>/);
  assert.match(html, /aria-label="Open Forest life"/);
  assert.match(html, /record=episode%2F42/);
});
