"use client";
import { useEffect, useLayoutEffect, useId, useRef, useState } from "react";
import { Check, Copy, Maximize2, X } from "lucide-react";
import type { InspectionDetail } from "@melon/agent-contract";
import { api } from "../../lib/api";
import { Markdown } from "../markdown";
import styles from "./inspection-value.module.css";

type Props = {
  title: string;
  text?: string;
  detail?: InspectionDetail;
  conversation?: string;
  lines: number;
  notice?: string;
  markdown?: boolean;
};

function Code({ text }: { text: string }) {
  // Highlight JSON without injecting arbitrary HTML into the inspector.
  const tokens = text.length <= 64000 && /^[\s]*[\[{]/.test(text)
    ? text.split(/("(?:[^"\\]|\\.)*"|\b(?:true|false|null|-?\d+(?:\.\d+)?)\b)/g)
    : [text];
  return <pre><code>{tokens.map((part, i) => i % 2
    ? <span key={i} className={tokens[i + 1]?.trimStart().startsWith(":") ? styles.key : styles.literal}>{part}</span>
    : part)}</code></pre>;
}

function Formatted({ text, markdown }: { text: string; markdown: boolean }) {
  if (/^\s*[\[{]/.test(text)) {
    try {
      const value = JSON.parse(text);
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const { stdout, stderr, ...status } = value;
        if (typeof stdout === "string" && typeof stderr === "string") {
          return <>
            {stdout && <Code text={stdout} />}
            {stderr && <><strong>stderr</strong><Code text={stderr} /></>}
            {Object.keys(status).length > 0 && <Code text={JSON.stringify(status, null, 2)} />}
          </>;
        }
        const { text: body, content, ...rest } = value;
        const field = typeof body === "string" && body ? "text" : typeof content === "string" && content ? "content" : "";
        if (field && markdown) {
          const extra = field === "text" ? { content, ...rest } : { text: body, ...rest };
          const metadata = JSON.stringify(extra, null, 2);
          return <>
            <Markdown text={value[field]} />
            {metadata !== "{}" && <Code text={metadata} />}
          </>;
        }
      }
      return <Code text={JSON.stringify(value, null, 2)} />;
    } catch {
      // A server preview can end in the middle of a JSON string.
      if (!markdown || /^\s*\{/.test(text)) return <Code text={text} />;
    }
  }
  return markdown && text.length <= 100000 ? <Markdown text={text} /> : <Code text={text} />;
}

export function InspectionValue(props: Props) {
  return <Value key={props.detail?.key ?? "inline"} {...props} />;
}

function Value({ title, text = "", detail, conversation, lines, notice, markdown = true }: Props) {
  const [expanded, expand] = useState(false);
  const [raw, setRaw] = useState(false);
  const [overflow, setOverflow] = useState(false);
  const [full, setFull] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [wide, setWide] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | null>(null);
  const id = useId();
  const shown = full ?? text;
  useEffect(() => () => active.current?.abort(), []);
  useLayoutEffect(() => {
    const node = content.current;
    if (!node) return;
    if (expanded) {
      node.style.removeProperty("max-height");
      return;
    }
    const wrapper = node.firstElementChild!;
    const measure = () => {
      // Clip whole lines. A global <pre> scroll limit must never compete
      // with the single scrolling details panel, even in raw mode.
      const code = wrapper.querySelector<HTMLElement>(":scope > pre:only-child > code");
      if (code) {
        node.style.removeProperty("max-height");
        code.style.maxHeight = lines + "lh";
        setOverflow(code.scrollHeight > code.clientHeight + 1);
        return;
      }
      const top = node.getBoundingClientRect().top;
      let limit = parseFloat(getComputedStyle(node).lineHeight) * lines;
      const walker = document.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      outer: while (walker.nextNode()) {
        range.selectNodeContents(walker.currentNode);
        for (const rect of range.getClientRects()) {
          if (rect.bottom - top > limit) {
            limit = Math.min(limit, Math.floor(rect.top - top));
            break outer;
          }
        }
      }
      node.style.maxHeight = Math.max(0, limit) + "px";
      setOverflow(wrapper.getBoundingClientRect().height > limit + 1);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);
    measure();
    return () => {
      observer.disconnect();
      wrapper.querySelector<HTMLElement>(":scope > pre:only-child > code")?.style.removeProperty("max-height");
    };
  }, [expanded, raw, shown, lines]);

  async function load(copy = false) {
    if (loading) return;
    setFeedback("");
    let value = shown;
    const controller = new AbortController();
    active.current = controller;
    try {
      if (detail && !full) {
        if (!conversation) throw Error();
        setLoading(true);
        while (value.length < detail.length) {
          const part = detail.key.includes("/") ? detail.key.split("/")[0] : undefined;
          const path = "conversations/" + encodeURIComponent(conversation) +
            "?activity=1" + (part ? "&part=" + encodeURIComponent(part) : "") + "&detail=" + encodeURIComponent(detail.key) + "&offset=" + value.length;
          const page = await api<{ text: string }>(path, { signal: controller.signal });
          if (!page.text || value.length + page.text.length > detail.length) throw Error();
          value += page.text;
        }
        setFull(value);
      }
      if (copy) {
        await navigator.clipboard.writeText(value);
        setFeedback("Copied");
      }
    } catch {
      if (!controller.signal.aborted)
        setFeedback(detail && value.length < detail.length ? "Full content unavailable. Retry" : "Copy failed");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  const formatted = !full && detail?.lead ? detail.lead : shown;
  const body = raw ? <Code text={shown} /> : <Formatted text={formatted} markdown={markdown} />;
  const controls = <>
    <button type="button" aria-pressed={raw} onClick={() => setRaw(!raw)}>{raw ? "Formatted" : "Raw"}</button>
    <button type="button" title="Copy full content" aria-label={"Copy " + title} disabled={loading} onClick={() => void load(true)}>
      {feedback === "Copied" ? <Check size={15}/> : <Copy size={15}/>}
    </button>
  </>;
  const status = <div role="status">
    {loading ? "Loading…" : feedback.startsWith("Full") ?
      <button type="button" onClick={() => void load()}>{feedback}</button> : feedback}
  </div>;
  const available = !!shown.trim() || !!detail;
  return <section className={styles.value}>
    <header>
      <strong>{title}</strong>
      {available && <>{controls}
        <button type="button" aria-label={"Expand " + title} title="Open wide view"
          onClick={() => { setWide(true); dialog.current?.showModal(); void load(); }}><Maximize2 size={15}/></button>
      </>}
    </header>
    {available && <>
      <div id={id} ref={content} className={styles.content} data-collapsed={!expanded}
        onFocus={event => {
          if (!expanded && event.target.getBoundingClientRect().bottom > event.currentTarget.getBoundingClientRect().bottom) {
            expand(true);
            void load();
            const link = event.target;
            requestAnimationFrame(() => link.scrollIntoView({ block: "nearest" }));
          }
        }}>
        <div>{body}</div>
      </div>
      {(overflow || detail || expanded) && <button type="button" className={styles.more}
        aria-controls={id} aria-expanded={expanded} onClick={() => {
          expand(!expanded);
          if (!expanded) void load();
          else requestAnimationFrame(() => {
            // Wait for the short preview to replace the full result before
            // bringing its heading back into the outer scrolling panel.
            content.current?.parentElement?.scrollIntoView({ block: "nearest" });
          });
        }}>{expanded ? "Show less" : "Show more"}</button>}
      {status}
      <dialog ref={dialog} aria-label={title} onClose={() => setWide(false)}>
        <header><strong>{title}</strong>{controls}
          <button type="button" aria-label="Close wide view" onClick={() => dialog.current?.close()}><X size={18}/></button>
        </header>
        {status}
        <div className={styles.content}>{wide && body}</div>
      </dialog>
    </>}
    {notice && <small>{notice}</small>}
  </section>;
}
