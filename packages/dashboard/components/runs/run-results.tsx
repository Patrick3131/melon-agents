"use client";

import { Component, type ReactNode, useEffect, useState } from "react";
import type { Json } from "@melon/agent-contract";
import { api } from "../../lib/api";
import { isEvidencePath } from "../../lib/evidence";
import type { AgentView } from "../../views";
import { Markdown } from "../markdown";

function Result({
  value,
  runId,
  field,
  describe,
}: {
  value: Json;
  runId: string;
  field?: string;
  describe?: AgentView["describeItem"];
}) {
  if (typeof value === "string" && field) {
    const screenshot =
      field === "screenshotUrl" &&
      value.startsWith(`/api/runs/${runId}/`) &&
      isEvidencePath(value);
    const webLink =
      field !== "screenshotUrl" &&
      /url$/i.test(field) &&
      /^https?:\/\//i.test(value);
    if (screenshot || webLink) {
      return (
        <a
          className="result-link"
          href={value}
          target="_blank"
          rel="noreferrer"
        >
          {screenshot ? "View screenshot" : value}
        </a>
      );
    }
  }
  if (Array.isArray(value) && !value.length)
    return <span className="empty-value">None</span>;
  if (Array.isArray(value))
    return (
      <div className="result">
        {value.map((v, i) => {
          const item = v && typeof v === "object" && !Array.isArray(v) ? v : {};
          const { label, detail } = describe?.(v, i, field) ?? {
            label:
              item.name ??
              item.title ??
              item.id ??
              (typeof v === "string" ? v : undefined),
            detail: typeof item.status === "string" ? item.status : "",
          };
          return (
            <details key={i} open={value.length === 1}>
              <summary>
                {String(label ?? "Item " + (i + 1))}
                {detail && <small className="result-detail">{detail}</small>}
              </summary>
              <Result describe={describe} value={v} runId={runId} />
            </details>
          );
        })}
      </div>
    );
  if (value && typeof value === "object")
    return (
      <dl>
        {Object.entries(value).map(([k, v]) => (
          <div
            key={k}
            className={
              v && typeof v === "object" ? "result-section" : undefined
            }
          >
            <dt>
              {k.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ")}
            </dt>
            <dd>
              <Result describe={describe} value={v} runId={runId} field={k} />
            </dd>
          </div>
        ))}
      </dl>
    );
  return <span>{String(value)}</span>;
}
class ViewBoundary extends Component<{
  children: ReactNode;
  fallback: ReactNode;
}> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function RemoteDetail({
  url,
  render,
}: {
  url: string;
  render: (data: Json) => ReactNode;
}) {
  const [data, setData] = useState<Json>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api<Json>(url, { signal: controller.signal })
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [url]);
  if (error) return <p role="alert">Couldn’t load details. Reopen to retry.</p>;
  return data === undefined ? <p>Loading details…</p> : render(data);
}

export function RunResults({
  view: entry,
  runId,
  value,
}: {
  view?: AgentView;
  runId: string;
  value: Json;
}) {
  const [loaded, setLoaded] = useState<AgentView>();
  useEffect(() => {
    let active = true;
    entry
      ?.load?.()
      .then((view) => {
        if (active) setLoaded(view);
      })
      .catch(() => {
        if (active) setLoaded({});
      });
    return () => {
      active = false;
    };
  }, [entry]);
  if (entry?.load && !loaded) return <p>Loading results…</p>;
  const view = loaded ?? entry;
  const View = view?.Results;
  const detail = (item: Json) => (
    <Result value={item} runId={runId} describe={view?.describeItem} />
  );
  const fallback = (
    <>
      <h3>Results</h3>
      <Result value={value} runId={runId} />
    </>
  );
  return (
    <ViewBoundary fallback={fallback}>
      {View ? (
        <View
          runId={runId}
          markdown={(text) => <Markdown text={text} />}
          value={value}
          detail={(item, path) =>
            Array.isArray(path) ? (
              <RemoteDetail
                key={path.join("/")}
                url={
                  "runs/" +
                  runId +
                  "?path=" +
                  encodeURIComponent(path.join("/"))
                }
                render={detail}
              />
            ) : (
              detail(item)
            )
          }
        />
      ) : (
        <>
          <h3>Results</h3>
          {typeof value === "string" ? (
            <Markdown text={value} />
          ) : (
            detail(value)
          )}
        </>
      )}
    </ViewBoundary>
  );
}
