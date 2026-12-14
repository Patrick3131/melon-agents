import { useState } from "react";
import {
  ChevronRight,
  MessagesSquare,
  MessageSquare,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { stamp, type RunSummary } from "../../lib/history";
import styles from "./conversation-list.module.css";

export function ConversationList({
  rows,
  sessionBase,
  refreshing,
  onRefresh,
}: {
  rows: RunSummary[];
  sessionBase: string;
  refreshing: boolean;
  onRefresh?: () => void;
}) {
  const [source, select] = useState("");
  const [query, search] = useState("");
  const sources = [
    ...new Set(rows.map((row) => row.source ?? "Dashboard")),
  ].sort();
  const active = sources.includes(source) ? source : "";
  const needle = query.trim().toLowerCase();
  const results = rows.filter(
    (row) =>
      (!active || (row.source ?? "Dashboard") === active) &&
      [
        row.subject,
        row.agentName,
        row.source ?? "Dashboard",
        row.label,
        row.status,
      ]
        .join(" ")
        .toLowerCase()
        .includes(needle),
  );

  return (
    <section
      className={styles.history}
      aria-label="Chats"
      aria-busy={refreshing}
    >
      <div className={styles.heading}>
        <h2>
          Chats <span>{results.length}</span>
        </h2>
        {sources.length > 1 && (
          <div
            className={styles.sources}
            role="group"
            aria-label="Filter by source"
          >
            {["", ...sources].map((value) => (
              <button
                key={value}
                aria-pressed={active === value}
                onClick={() => select(value)}
              >
                {value || "All"}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className={styles.toolbar}>
        <div className={styles.search}>
          <Search size={16} aria-hidden />
          <input
            aria-label="Search chats"
            placeholder="Search chats"
            value={query}
            onChange={(event) => search(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") search("");
            }}
          />
          {query && (
            <button aria-label="Clear search" onClick={() => search("")}>
              <X size={15} />
            </button>
          )}
        </div>
        {onRefresh && (
          <button
            className={styles.refresh}
            title="Refresh chats"
            aria-label="Refresh chats"
            disabled={refreshing}
            onClick={onRefresh}
          >
            <RefreshCw size={16} />
          </button>
        )}
      </div>
      <div className={styles.list}>
        {results.map((row) => {
          const Icon = row.source ? MessagesSquare : MessageSquare;
          const name = row.subject || row.agentName;
          const sourceLabel = row.label === name ? "Read-only" : row.label || row.source;
          return (
            <a
              key={row.id}
              href={
                sessionBase +
                "/" +
                encodeURIComponent(row.conversationId ?? row.id)
              }
            >
              <span className={row.source ? styles.external : styles.icon}>
                <Icon size={17} aria-hidden />
              </span>
              <span className={styles.copy}>
                <strong title={name}>{name}</strong>
                <span>
                  {row.source
                    ? sourceLabel
                    : [
                        onRefresh && "Dashboard",
                        !row.conversationId && "Archived",
                        row.status,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </span>
              </span>
              <time
                dateTime={row.createdAt}
                title={new Date(row.createdAt).toLocaleString()}
              >
                {stamp(row.createdAt)}
              </time>
              <ChevronRight className={styles.arrow} size={15} aria-hidden />
            </a>
          );
        })}
        {!results.length && (
          <div className={styles.empty} role="status">
            No matching chats
            <button
              onClick={() => {
                search("");
                select("");
              }}
            >
              Clear filters
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
