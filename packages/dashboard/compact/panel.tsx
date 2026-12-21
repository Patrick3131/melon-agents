"use client";
import {
  lazy,
  Suspense,
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  type RefObject,
} from "react";
import {
  ArrowUp,
  ChevronDown,
  MessagesSquare,
  PanelRight,
  SquarePen,
  X,
} from "lucide-react";
import {
  request,
  Denied,
  scopeKey,
  serialize,
  type Draft,
  type Destination,
} from "./delivery";
import { Switcher, title } from "./switcher";
import type { Chat } from "./transcript";
import s from "./compact-chat.module.css";
const Transcript = lazy(() => import("./transcript"));
export type Row = { id: string; subject?: string; createdAt: string };
export type Props = {
  draft: Draft;
  drafts: Draft[];
  current: Destination;
  targets: Destination[];
  select: (d: Draft) => void;
  start: (target: Destination, id?: string) => void;
  change: (changes: Partial<Draft>) => void;
  send: () => void;
  revoke: (t: Destination) => void;
  pinned: boolean;
  pin: (v: boolean) => void;
  close: (focus: boolean) => void;
  launcher: RefObject<HTMLButtonElement | null>;
  studio: string;
  linkLabel?: (url: string) => string | undefined;
};
export function Panel(p: Props) {
  const { draft: d, current: t, targets, revoke } = p;
  const [menu, show] = useState<"history" | "new">();
  const [rows, list] = useState<Row[]>();
  const selected = rows?.find((r) => r.id === d.id);
  const [chat, display] = useState<Chat>();
  const [error, fail] = useState("");
  const [epoch, refresh] = useState(0);
  const box = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [width, resize] = useState(() => window.innerWidth);
  const mobile = width < 640;
  const dock = p.pinned && width >= 1180;
  const pending = d.state === "sending",
    uncertain = d.state === "uncertain";
  const key = scopeKey(t);
  const retry = () => refresh((n) => n + 1);
  const id = d.id;
  const history = menu === "history";
  useLayoutEffect(() => {
    const el = box.current!;
    if (mobile) el.showModal();
    else el.show();
    const onResize = () => resize(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => {
      el.close();
      window.removeEventListener("resize", onResize);
    };
  }, [mobile]);
  useLayoutEffect(() => {
    if (!dock) return;
    const body = document.body,
      prev = body.style.marginRight;
    body.style.marginRight = "410px";
    return () => {
      body.style.marginRight = prev;
    };
  }, [dock]);
  useEffect(() => {
    function outside(e: PointerEvent) {
      if (
        !mobile &&
        !dock &&
        !e.composedPath().includes(box.current!) &&
        !e.composedPath().includes(p.launcher.current!)
      )
        p.close(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (!box.current?.contains(e.target as Node) && dock) return;
      e.preventDefault();
      if (menu) {
        show(undefined);
        box.current?.querySelector("button")?.focus();
      } else p.close(true);
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  });
  useLayoutEffect(() => {
    const node = input.current;
    if (node) {
      node.style.height = "auto";
      node.style.height = node.scrollHeight + "px";
    }
  }, [d.text, menu, rows, error]);
  useEffect(() => {
    const controller = new AbortController(),
      signal = controller.signal;
    let timer: ReturnType<typeof setTimeout>;
    async function load(first: boolean) {
      try {
        if (first) {
          const result: Row[] = await request(t, undefined, undefined, signal);
          if (signal.aborted) return;
          list(result);
          if (id && !result.some((r) => r.id === id) && !history) {
            fail("This conversation is unavailable here.");
            return;
          }
        }
        if (!id || menu) return;
        const next: Chat = await request(t, id, undefined, signal);
        if (signal.aborted) return;
        display(next);
        timer = setTimeout(
          () => void load(false),
          next.busy || next.messages.at(-1)?.author === "operator"
            ? 1500
            : 20000,
        );
      } catch (e) {
        if (signal.aborted) return;
        list(undefined);
        display(undefined);
        if (e instanceof Denied) revoke(t);
        else fail("Chat unavailable. Check your connection.");
      }
    }
    fail("");
    list(undefined);
    display(undefined);
    void load(true);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, key, epoch, menu, revoke, d.receipt]);
  function toggle(next: typeof menu) {
    show(menu === next ? undefined : next);
  }
  const tooLong = serialize(d).length > 8000;
  const locked =
    pending || uncertain || tooLong || !!chat?.busy || !d.text.trim();
  const send = () => {
    if (!locked) p.send();
  };
  const suggestion = targets[0];
  const discuss =
    suggestion.context &&
    key === scopeKey(suggestion) &&
    suggestion.context.id !== d.target.context?.id;
  return (
    <dialog
      ref={box}
      className={s.panel}
      aria-label="Melon Chat"
      data-docked={dock}
      onCancel={(e) => {
        e.preventDefault();
        if (menu) toggle(menu);
        else p.close(true);
      }}
    >
      <header>
        <div>
          <button
            className={s.title}
            aria-label="Switch conversation"
            aria-expanded={history}
            onClick={() => toggle("history")}
          >
            <strong>
              {selected ? title(selected) : id ? "Conversation" : "New chat"}
            </strong>
            <ChevronDown size={16} />
          </button>
          <button
            title="New chat"
            aria-label="New chat"
            aria-expanded={menu === "new"}
            onClick={() => toggle("new")}
          >
            <SquarePen size={17} />
          </button>
          {width >= 1180 && (
            <button
              title="Pin chat"
              aria-label="Pin chat"
              aria-pressed={dock}
              onClick={() => p.pin(!dock)}
            >
              <PanelRight size={17} />
            </button>
          )}
          <button
            title="Close chat"
            aria-label="Close chat"
            onClick={() => p.close(true)}
          >
            <X size={18} />
          </button>
        </div>
        <p>
          {t.name}
          {t.capability && " · " + t.capability}
        </p>
        <p className={s.scope}>{t.scope}</p>
      </header>
      {menu && (
        <Switcher
          {...p}
          history={history}
          mobile={mobile}
          rows={rows}
          show={show}
        />
      )}
      {!menu && rows && !error && (
        <>
          {id ? (
            chat ? (
              <Suspense fallback={<p role="status">Opening conversation…</p>}>
                <Transcript
                  chat={chat}
                  id={id}
                  position={d.position}
                  linkLabel={p.linkLabel}
                />
              </Suspense>
            ) : (
              <p role="status">Opening conversation…</p>
            )
          ) : (
            <div className={s.scroll}>
              {!d.state && !d.text && (
                <div className={s.empty}>
                  <MessagesSquare size={24} />
                  <h2>{t.role}</h2>
                  <p>
                    {d.target.context
                      ? "Ask about the attached record or remove it to start without a reference."
                      : "Start here or pick up a previous conversation."}
                  </p>
                  <button onClick={() => toggle("history")}>
                    Recent chats
                  </button>
                </div>
              )}
            </div>
          )}
          {discuss && (
            <button onClick={() => p.start(suggestion)}>
              Discuss {suggestion.context?.label}
            </button>
          )}
          {(!id || chat) && (
            <>
              <div className={s.notice} role="status">
                {tooLong
                  ? "Shorten your message to 8,000 characters including the reference."
                  : pending
                    ? "Sending…"
                    : d.state === "retry"
                      ? "Not sent. Try again."
                      : d.state === "invalid"
                        ? "Check your message and try again."
                        : uncertain && (
                            <>
                              We couldn’t confirm delivery.{" "}
                              <button onClick={() => toggle("history")}>
                                Check history
                              </button>
                              <button onClick={retry}>Refresh</button>
                              <button
                                onClick={() => {
                                  if (
                                    confirm(
                                      "The original may have arrived. Sending again could duplicate work. Enable sending?",
                                    )
                                  )
                                    p.change({
                                      state: undefined,
                                      attempt: undefined,
                                    });
                                }}
                              >
                                Allow new send
                              </button>
                            </>
                          )}
              </div>
              <div className={s.composer}>
                {d.target.context && (
                  <button
                    disabled={pending || uncertain}
                    title={"Remove " + d.target.context.label}
                    onClick={() =>
                      p.change({ target: { ...d.target, context: undefined } })
                    }
                  >
                    <span>
                      {d.target.context.label} · {d.target.context.section}
                    </span>
                    <X size={14} />
                  </button>
                )}
                <div>
                  <textarea
                    rows={1}
                    ref={input}
                    aria-label="Message"
                    placeholder="Write a message…"
                    value={d.text}
                    onChange={(e) => p.change({ text: e.target.value })}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing
                      ) {
                        e.preventDefault();
                        send();
                      }
                    }}
                  />
                  <button
                    disabled={locked}
                    aria-label={
                      d.state === "retry" ? "Retry message" : "Send message"
                    }
                    onClick={send}
                  >
                    <ArrowUp size={18} />
                  </button>
                </div>
              </div>
            </>
          )}
        </>
      )}
      {error ? (
        <div className={s.notice} role="status">
          {d.state === "accepted" && "Message accepted. "}
          {error}
          <button onClick={retry}>Refresh</button>
        </div>
      ) : !rows && menu !== "new" ? (
        <p className={s.notice} role="status">
          Connecting…
        </p>
      ) : null}
    </dialog>
  );
}
