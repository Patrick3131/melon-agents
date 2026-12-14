"use client";
import { useState, type ReactNode } from "react";
import type { Json } from "@melon/agent-contract";
import type { Result, Section } from "../contracts";
import "./partner.css";

const titles = {
  brand: "Brand activity",
  creator: "Creator portfolio",
  contact: "Contact routes",
};
function providerName(name: string) {
  return name
    .replace(/^monid\/(monid_)?/, "Monid · ")
    .replaceAll("_", " ")
    .replace(/youtube/i, "YouTube")
    .replace("linkedin", "LinkedIn")
    .replace("web search searxng", "Web search")
    .replace(/^./, (c) => c.toUpperCase());
}
function Sources({ section: s }: { section: Section }) {
  const [picked, pick] = useState("");
  const providers = [...new Set(s.sources.map((item) => item.provider))];
  return (
    <section className="bp-evidence">
      <div className="bp-line">
        <h4>{titles[s.role]}</h4>
        <span>{s.target}</span>
      </div>
      {s.findings.map((item, i) => (
        <div className="bp-finding" key={i}>
          {item.claim}{" "}
          {item.evidence.map((id) => {
            const source = s.sources.find((v) => v.id === id);
            return source ? (
              <a key={id} href={source.url} target="_blank" rel="noreferrer" title={source.title}>
                {providerName(source.provider)} ↗
              </a>
            ) : null;
          })}
        </div>
      ))}
      {s.concerns.map((c) => (
        <p key={c}>{c}</p>
      ))}
      {providers.length > 1 && (
        <div className="bp-filter">
          {["", ...providers].map((p) => (
            <button type="button" key={p} aria-pressed={picked === p} onClick={() => pick(p)}>
              {providerName(p) || "All"} · {s.sources.filter((v) => !p || v.provider === p).length}
            </button>
          ))}
        </div>
      )}
      {!s.sources.length && <p>No public matches returned. Confirm the profile or try another market.</p>}
      {s.sources
        .filter((v) => !picked || picked === v.provider)
        .map((v) => (
          <article key={v.id}>
            <small>
              {providerName(v.provider)} · {new URL(v.url).hostname.replace(/^www\./, "")} ·{" "}
              {v.published
                ? "Published " + (/^[0-9]{4}-/.test(v.published) ? v.published.slice(0, 10) : v.published)
                : "Checked " + v.observed.slice(0, 10)}
            </small>
            <a target="_blank" rel="noreferrer" href={v.url}>
              {v.title} ↗
            </a>
            {v.excerpt && (
              <details>
                <summary>Source notes</summary>
                <p>{v.excerpt}</p>
              </details>
            )}
          </article>
        ))}
    </section>
  );
}
export function Results({
  value,
  markdown,
  detail,
}: {
  value: Json;
  runId: string;
  markdown: (text: string) => ReactNode;
  detail: (value: Json) => ReactNode;
}) {
  const r = value as Result;
  const [draft, setDraft] = useState(r.draft ?? "");
  const [copy, setCopy] = useState("");
  const count = r.sections.reduce((n, s) => n + s.sources.length, 0);
  const [tab, setTab] = useState("Answer");
  const tabs = [
    "Answer",
    ...(r.concepts?.length ? ["Ideas"] : []),
    ...(r.draft ? ["Draft"] : []),
    ...(r.sections.length ? ["Evidence"] : []),
  ];
  const gaps = [...new Set(r.sections.flatMap((s) => s.gaps))];
  return (
    <div className="bp-report">
      {tabs.length > 1 && (
        <div className="bp-nav" role="group" aria-label="Partnership report">
          {tabs.map((t) => (
            <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
              {t}
              {t === "Evidence" ? " (" + count + ")" : ""}
            </button>
          ))}
        </div>
      )}
      {tab === "Answer" && (
        <div className="bp-answer">
          {r.answer ? markdown(r.answer) : detail((value as Record<string, Json>).recommendation ?? value)}
        </div>
      )}
      {tab === "Ideas" &&
        r.concepts?.map((idea, i) => (
          <section className="bp-idea" key={i}>
            <small>Concept 0{i + 1}</small>
            <h3>{idea.title}</h3>
            <p>{idea.hook}</p>
            <b>{idea.deliverable}</b>
          </section>
        ))}
      {tab === "Draft" && (
        <section>
          <div className="bp-line">
            <h4>Working draft</h4>
            <button
              onClick={() => {
                setDraft(r.draft ?? "");
                setCopy("");
              }}
            >
              Reset
            </button>
          </div>
          <textarea
            aria-label="Editable outreach draft"
            rows={12}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setCopy("");
            }}
          />
          <div className="bp-line">
            <small>Edits stay in this tab. Nothing is sent.</small>
            <button
              className="bp-button"
              disabled={!draft.trim()}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(draft);
                  setCopy("Copied");
                } catch {
                  setCopy("Select text to copy");
                }
              }}
            >
              {copy || "Copy draft"}
            </button>
          </div>
        </section>
      )}
      {tab === "Evidence" && r.sections.map((s, i) => <Sources key={i} section={s} />)}
      {!!gaps.length && (
        <details className="bp-gaps">
          <summary>Research limitations · {gaps.length}</summary>
          <ul>
            {gaps.map((g, i) => (
              <li key={i}>{g}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
