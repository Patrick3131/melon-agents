"use client";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  useRef,
  useEffect,
  useCallback,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { MessagesSquare } from "lucide-react";
import {
  createDraft,
  scopeKey,
  prepare,
  request,
  Denied,
  type Draft,
  type Destination,
} from "./delivery";
import { Panel } from "./panel";
import s from "./compact-chat.module.css";
export type { Destination } from "./delivery";

import {
  discover,
  resolveLink,
  type Catalog,
  type Source,
  type Suggestion,
} from "./discovery";
type Page = Suggestion;
type Host = {
  mobileHeader?: string;
  children: ReactNode;
  studio: string;
  /** Name of the dashboard that opens full conversations. */
  hostLabel?: string;
  sources: Source[];
  linkLabel?: (url: string) => string | undefined;
};
type Origin = (signal: AbortSignal) => Promise<{ id: string; key: string } | undefined>;
const Origins = createContext<Set<Origin> | undefined>(undefined);

// A record may point at a prior conversation. Resolve only on open and
// only when the page presents one unambiguous record.
export function useChatOrigin(resolve: Origin) {
  const origins = useContext(Origins);
  useLayoutEffect(() => {
    origins?.add(resolve);
    return () => { origins?.delete(resolve); };
  }, [origins, resolve]);
}
const Registration = createContext<((page: Page) => () => void) | undefined>(
  undefined,
);
const Discuss = createContext<((target: Suggestion) => void) | undefined>(
  undefined,
);
export function useChatPage(suggestion: Suggestion) {
  const register = useContext(Registration);
  const discuss = useContext(Discuss);
  const serialized = JSON.stringify(suggestion);
  useLayoutEffect(
    () => register?.(JSON.parse(serialized)),
    [register, serialized],
  );
  return discuss;
}
export function ChatHost({ children, ...props }: Host) {
  const [origins] = useState(() => new Set<Origin>());
  const [page, set] = useState<Page>();
  const register = useCallback((value: Page) => {
    set(value);
    return () => set((old) => (old === value ? undefined : old));
  }, []);
  const delegate = useRef<((target: Suggestion) => void) | undefined>(
    undefined,
  );
  const discuss = useCallback((d: Suggestion) => delegate.current?.(d), []);
  return (
    <Registration.Provider value={register}>
      <Discuss.Provider value={discuss}>
        <Origins.Provider value={origins}>{children}</Origins.Provider>
        <Workspace origins={origins} {...props} page={page} delegate={delegate} />
      </Discuss.Provider>
    </Registration.Provider>
  );
}
function Workspace({
  page,
  delegate,
  ...props
}: Omit<Host, "children"> & {
  origins: Set<Origin>;
  page?: Page;
  delegate: { current: ((d: Suggestion) => void) | undefined };
}) {
  const [header, setHeader] = useState<Element | null>(null);
  useLayoutEffect(() => {
    if (!props.mobileHeader) return;
    const selector = props.mobileHeader;
    const update = () => setHeader(document.querySelector(selector));
    update();
    const observer = new MutationObserver(() => {
      if (!header?.isConnected) update();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [props.mobileHeader, header]);
  const [drafts, set] = useState<Draft[]>([]);
  const [open, show] = useState(false);
  const [pinned, pin] = useState(false);

  const [catalogs, store] = useState<Catalog[]>([]);
  const [busy, loading] = useState(false);
  const [selection, choose] = useState<string>();
  const [picker, pick] = useState(false);
  const [notice, notify] = useState("");
  const [epoch, reset] = useState(0);
  const mobileLauncher = useRef<HTMLButtonElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const sending = useRef(new Set<string>());
  const controller = useRef<AbortController | undefined>(undefined);
  const state = useRef({ drafts, page, selection });
  useLayoutEffect(() => {
    state.current = { drafts, page, selection };
  });
  const targets = catalogs.flatMap((c) => c.targets);
  const active = drafts.find((d) => d.local === selection);
  const current = targets.find(
    (t) => active && scopeKey(t) === scopeKey(active.target),
  );
  const dirty = drafts.some((d) => d.text || d.attempt || d.queue?.length);
  const eligible = drafts.filter((d) =>
    targets.some((t) => scopeKey(t) === scopeKey(d.target)),
  );

  function select(d: Draft) {
    controller.current?.abort();
    loading(false);
    choose(d.local);
    set((old) => [
      old.find((item) => item.local === d.local) ?? d,
      ...old.filter(
        (item) =>
          item.local !== d.local && (item.id || item.text || item.attempt),
      ),
    ]);
    pick(false);
    notify("");
  }
  function start(
    t: Destination,
    id?: string,
    compose = false,
    reference?: Suggestion,
  ) {
    const same = state.current.drafts.filter(
      (d) => scopeKey(d.target) === scopeKey(t),
    );
    const ref = reference ?? state.current.page;
    const context = t.key === ref?.key ? ref.context : undefined;
    const found = id
      ? same.find((d) => d.id === id)
      : compose
        ? same.find(
            (d) =>
              !d.id &&
              !d.text &&
              !d.attempt &&
              d.target.context?.id === context?.id,
          )
        : same[0];
    select(found ?? createDraft({ ...t, context }, id));
  }
  function close(focus: boolean) {
    controller.current?.abort();
    show(false);
    store([]);
    loading(false);
    if (focus)
      requestAnimationFrame(() =>
        (mobileLauncher.current?.getClientRects().length
          ? mobileLauncher.current
          : launcher.current
        )?.focus(),
      );
  }
  async function load(
    mode: "open" | "menu" | "more" | "retry" | "link",
    explicit?: Suggestion,
  ) {
    controller.current?.abort();
    const run = new AbortController();
    controller.current = run;
    show(true);
    void import("./transcript").catch(() => undefined);
    loading(true);
    if (mode !== "more") store([]);
    if (mode === "menu") pick(true);
    const origin = mode === "open" && !explicit && props.origins.size === 1
      ? [...props.origins][0] : undefined;
    const preferred = origin?.(run.signal).catch(() => undefined);
    const next = await Promise.all(
      props.sources.map((source) => {
        const prior = catalogs.find((c) => c.source.url === source.url);
        if (mode === "more" && prior && !prior.next) return prior;
        return discover(
          source,
          run.signal,
          mode === "more" ? prior : undefined,
        );
      }),
    );
    const choice = await preferred;
    if (run.signal.aborted) return;
    const all = next.flatMap((c) => c.targets);
    const allowed = (d: Draft) =>
      all.some((t) => scopeKey(t) === scopeKey(d.target));
    set((old) =>
      old.filter(
        (d) =>
          allowed(d) ||
          next.some((c) => c.error && c.source.url === d.target.source),
      ),
    );
    store(next);
    loading(false);
    if (mode === "more" || mode === "menu" || mode === "retry") {
      if (active && !allowed(active))
        notify("This chat is unavailable. Choose another or retry.");
      else notify("");
      return;
    }
    const prior = state.current.drafts.find(
      (d) => d.local === state.current.selection,
    );
    if (mode === "open" && !explicit && (origin || props.origins.size) &&
        !prior?.text && !prior?.attempt && !prior?.queue?.length) {
      const link = origin && choice && props.origins.has(origin) && props.origins.size === 1 &&
        resolveLink(all, new URLSearchParams({chat: choice.id, chatScope: choice.key}));
      if (link) start(link.target, link.id);
      else pick(true);
      return;
    }
    if (mode === "link") {
      const link = resolveLink(all, new URLSearchParams(location.search));
      if (link) {
        start(link.target, link.id);
        return;
      }
    } else if (!explicit && prior) {
      if (allowed(prior)) {
        select(prior);
        return;
      }
    } else {
      const suggestion = explicit ?? state.current.page;
      const target = all.find((t) => t.key === suggestion?.key);
      if (target) {
        start(target, undefined, !!explicit, explicit);
        return;
      }
      if (!suggestion) {
        pick(true);
        notify("");
        return;
      }
    }
    pick(true);
    notify("This chat is unavailable. Choose another or retry.");
  }
  useLayoutEffect(() => {
    delegate.current = (target) => void load("open", target);
    return () => {
      delegate.current = undefined;
    };
  });
  useEffect(() => {
    if (new URLSearchParams(location.search).has("chat")) void load("link");
    return () => controller.current?.abort();
  }, []);
  useEffect(() => {
    const suspend = () => {
      close(false);
      reset((n) => n + 1);
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) suspend();
    };
    window.addEventListener("pageshow", restore);
    const guard = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("pagehide", suspend);
    if (dirty) window.addEventListener("beforeunload", guard);
    return () => {
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("beforeunload", guard);
    };
  }, [dirty]);
  function patch(local: string, changes: Partial<Draft>) {
    set((old) =>
      old.map((d) => (d.local === local ? { ...d, ...changes } : d)),
    );
  }
  const revoke = useCallback((target: Destination, id?: string) => {
    if (id) {
      notify("This conversation is unavailable here. Choose another chat.");
      pick(true);
      choose(undefined);
      store((old) =>
        old.map((c) => ({ ...c, rows: c.rows.filter((r) => r.id !== id) })),
      );
      set((old) => old.filter((d) => d.id !== id));
      return;
    }
    notify("Access changed. Choose an agent.");
    pick(true);
    controller.current?.abort();
    loading(false);
    store((old) =>
      old.map((c) =>
        c.source.url !== target.source
          ? c
          : { source: c.source, targets: [], rows: [], error: true },
      ),
    );
    set((old) => old.filter((d) => scopeKey(d.target) !== scopeKey(target)));
  }, []);
  async function send(d: Draft) {
    const attempt = prepare(d);
    if (!attempt || sending.current.has(d.local)) return;
    sending.current.add(d.local);
    patch(d.local, { attempt, state: "sending" });
    try {
      const result = await request(d.target, d.id, attempt);
      set((old) =>
        old.map((row) =>
          row.local !== d.local
            ? row
            : result.state === "accepted"
              ? {
                  ...row,
                  state: "accepted",
                  receipt: attempt.key,
                  id: result.id,
                  target: { ...d.target, context: undefined },
                  attempt: undefined,
                  text: row.text === d.text ? "" : row.text,
                }
              : { ...row, state: result.state },
        ),
      );
    } catch (error) {
      if (error instanceof Denied) revoke(d.target);
      else patch(d.local, { state: "uncertain" });
    } finally {
      sending.current.delete(d.local);
    }
  }

  return (
    <>
      {header &&
        createPortal(
          <button
            type="button"
            ref={mobileLauncher}
            aria-label="Chat"
            className={s.mobileChat}
            aria-expanded={open}
            onClick={() => open ? close(true) : void load("open")}
          >
            <MessagesSquare size={20} />
          </button>,
          header,
        )}
      <button
        data-header={!!header}
        aria-label="Chat"
        className={s.launch}
        ref={launcher}
        aria-expanded={open}
        onClick={() => open ? close(true) : void load("open")}
      >
        <MessagesSquare size={18} />
        Chat
      </button>
      {open && (
        <Panel
          key={epoch}
          studio={props.studio}
          hostLabel={props.hostLabel}
          linkLabel={props.linkLabel}
          draft={current ? active : undefined}
          drafts={eligible}
          targets={targets}
          current={current}
          suggestion={page}
          catalogs={catalogs}
          busy={busy}
          notice={notice}
          picker={picker || !current}
          toggle={(next) => {
            if (next) void load("menu");
            else if (current) pick(false);
            else close(true);
          }}
          more={() => void load("more")}
          refresh={() => void load("retry")}
          select={select}
          start={start}
          revoke={revoke}
          send={() => active && send(active)}
          change={(changes) => active && patch(active.local, changes)}
          pinned={pinned}
          pin={pin}
          mobileLauncher={mobileLauncher}
          launcher={launcher}
          close={close}
        />
      )}
    </>
  );
}
