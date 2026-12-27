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
  ExternalLink,
  PanelRight,
  SquarePen,
  X,
} from "lucide-react";
import {
  request,
  Denied,
  MissingConversation,
  scopeKey,
  serialize,
  type Draft,
  type Destination,
} from "./delivery";
import { FollowUps, followUp } from "./follow-ups";
import { AgentMark } from "./agent-mark";
import type { Catalog, Suggestion } from "./discovery";
import { Switcher } from "./switcher";
import type { Chat } from "./transcript";
import s from "./compact-chat.module.css";
const loadTranscript = () => import("./transcript");
const Transcript = lazy(loadTranscript);
function Loading() {
  return <div className={s.loading} role="status" aria-label="Opening chat" />;
}
export type Props = {
  draft?: Draft;
  suggestion?: Suggestion;
  catalogs: Catalog[];
  busy: boolean;
  notice: string;
  picker: boolean;
  toggle: (next: boolean) => void;
  refresh: () => void;
  more: () => void;
  drafts: Draft[];
  current?: Destination;
  targets: Destination[];
  select: (d: Draft) => void;
  start: (target: Destination, id?: string, compose?: boolean) => void;
  change: (changes: Partial<Draft>) => void;
  send: () => void;
  revoke: (t: Destination, id?: string) => void;
  pinned: boolean;
  pin: (v: boolean) => void;
  close: (focus: boolean) => void;
  mobileLauncher: RefObject<HTMLButtonElement | null>;
  launcher: RefObject<HTMLButtonElement | null>;
  studio: string;
  hostLabel?: string;
  linkLabel?: (url: string) => string | undefined;
};
export function Panel(p: Props) {
  const { draft, current: t } = p;
  const [verified, verify] = useState<string>();
  const host = p.hostLabel?.trim();
  const label = "Open this conversation in " + (host || "the dashboard") + " (new tab)";
  const compose = t && "New chat with " + t.name + " in " + t.scope;
  const box = useRef<HTMLDialogElement>(null);

  const [width, resize] = useState(() => window.innerWidth);
  const mobile = width < 640;
  const dock = p.pinned && width >= 1180;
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
        !e.composedPath().includes(p.mobileLauncher.current!) &&
        !e.composedPath().includes(p.launcher.current!)
      )
        p.close(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (!box.current?.contains(e.target as Node) && dock) return;
      e.preventDefault();
      if (p.picker) {
        p.toggle(false);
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
  return (
    <dialog
      ref={box}
      className={s.panel}
      aria-label={host ? host + " chat" : "Agent chat"}
      data-docked={dock}
      onCancel={(e) => {
        e.preventDefault();
        if (p.picker) p.toggle(false);
        else p.close(true);
      }}
    >
      <header>
        <div>
          <button
            className={s.title}
            aria-label="Switch chat or agent"
            aria-expanded={p.picker}
            onClick={() => p.toggle(!p.picker)}
          >
            {t && <AgentMark name={t.name} />}
            <strong>{t?.name ?? "Choose an agent"}</strong>
            <ChevronDown size={16} />
          </button>
          {t && (
            <button
              title={compose}
              aria-label={compose}
              disabled={p.busy}
              onClick={() => {
                p.start(t, undefined, true);
                if (!mobile)
                  requestAnimationFrame(() =>
                    box.current?.querySelector("textarea")?.focus(),
                  );
              }}
            >
              <SquarePen size={17} />
            </button>
          )}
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

        {t && (
          <p className={s.meta}>
            {draft?.id && verified === draft.id ? (
              <a
                title={label}
                aria-label={label}
                target="_blank"
                rel="noopener noreferrer"
                href={p.studio + "/s/" + verified}
              >
                {t.scope}
                <ExternalLink size={12} />
              </a>
            ) : (
              <span>{t.scope}</span>
            )}
            <span>{t.capability}</span>
          </p>
        )}
      </header>
      {p.busy && !p.catalogs.length ? (
        <Loading />
      ) : p.picker ? (
        <Switcher {...p} verified={verified} mobile={mobile} />
      ) : (
        draft &&
        t && (
          <Conversation
            key={draft.local}
            {...p}
            draft={draft}
            current={t}
            verified={verify}
            mobile={mobile}
          />
        )
      )}
    </dialog>
  );
}
function Conversation(
  p: Props & {
    draft: Draft;
    current: Destination;
    verified: (id?: string) => void;
    mobile: boolean;
  },
) {
  const { draft: d, current: t, revoke, verified, suggestion } = p;
  const input = useRef<HTMLTextAreaElement>(null);
  const pending = d.dispatching || d.state === "sending",
    uncertain = d.state === "uncertain";
  const key = scopeKey(t);
  const retry = () => refresh((n) => n + 1);
  const id = d.id;
  const [chat, display] = useState<Chat>();
  const [error, fail] = useState("");
  const [epoch, refresh] = useState(0);
  useLayoutEffect(() => {
    const node = input.current;
    if (node) {
      node.style.height = "auto";
      node.style.height = node.scrollHeight + "px";
    }
  }, [d.text, chat?.messages.length, error]);
  useEffect(() => {
    const controller = new AbortController(),
      signal = controller.signal;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        if (!id) return;
        const next: Chat = await request(t, id, undefined, signal);
        if (signal.aborted) return;
        display(next);
        verified(id);
        timer = setTimeout(
          () => void load(),
          next.busy || next.messages.at(-1)?.author === "operator"
            ? 1500
            : 20000,
        );
      } catch (e) {
        if (signal.aborted) return;
        verified(undefined);
        display(undefined);
        if (e instanceof Denied) revoke(t);
        else if (e instanceof MissingConversation && !d.receipt) revoke(t, id);
        else fail("Chat unavailable. Check your connection.");
      }
    }
    fail("");
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, key, epoch, revoke, verified, d.receipt]);

  useEffect(() => {
    if (!p.mobile && !id && !document.activeElement?.closest("header"))
      input.current?.focus();
  }, [id, p.mobile]);
  const tooLong = serialize(d).length > 8000;
  const locked = pending || uncertain || tooLong || !d.text.trim();
  const send = () => {
    if (locked) return;
    if (chat?.busy || d.queue?.length)
      p.change({
        queue: [...(d.queue ?? []), followUp(d.text.trim())],
        text: "",
      });
    else p.send();
  };

  const discuss =
    suggestion?.key === t.key &&
    suggestion.context &&
    suggestion.context.id !== d.target.context?.id &&
    suggestion.context.id !== d.dismissed;
  return (
    <>
      {!error && (
        <>
          {id ? (
            chat ? (
              <Suspense fallback={<Loading />}>
                <Transcript
                  chat={chat}
                  id={id}
                  position={d.position}
                  linkLabel={p.linkLabel}
                />
              </Suspense>
            ) : (
              <Loading />
            )
          ) : (
            <div className={s.scroll}>
              {!d.state && !d.text && (
                <div className={s.empty}>
                  <AgentMark name={t.name} />
                  <h2>{t.role}</h2>
                  <p>
                    {d.target.context
                      ? "Ask about the attached record or remove it to start without a reference."
                      : "What would you like to work on?"}
                  </p>
                </div>
              )}
            </div>
          )}
          {discuss && (
            <button onClick={() => p.start(t, undefined, true)}>
              Discuss {suggestion?.context?.label}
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
                              <button onClick={() => p.toggle(true)}>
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
              {id && chat && (
                <FollowUps
                  items={d.queue ?? []}
                  busy={chat.busy}
                  blocked={pending || uncertain}
                  change={(queue) => p.change({ queue })}
                  deliver={async ({ text, key }, steer) => {
                    p.change({ dispatching: true });
                    try {
                      const result = await request(t, id, {
                        text,
                        key,
                        turnPolicy: steer ? "steer" : "queue",
                      });
                      if (result.state !== "accepted") throw Error();
                      p.change({ receipt: key });
                    } catch (e) {
                      if (e instanceof Denied) revoke(t);
                      throw e;
                    } finally {
                      p.change({ dispatching: false });
                    }
                  }}
                />
              )}
              <div className={s.composer}>
                {d.target.context && (
                  <button
                    disabled={pending || uncertain}
                    title={"Remove " + d.target.context.label}
                    onClick={() =>
                      p.change({
                        dismissed: d.target.context?.id,
                        target: { ...d.target, context: undefined },
                      })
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
                    placeholder={
                      chat?.busy
                        ? "Queue a follow-up…"
                        : "Message " + t.name + "…"
                    }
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
                      chat?.busy
                        ? "Queue message"
                        : d.state === "retry"
                          ? "Retry message"
                          : "Send message"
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
      ) : null}
    </>
  );
}
