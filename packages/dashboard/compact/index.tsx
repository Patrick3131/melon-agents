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
import { MessagesSquare } from "lucide-react";
import {
  createDraft,
  scopeKey,
  prepare,
  request,
  Denied,
  uuid,
  type Draft,
  type Destination,
} from "./delivery";
import { Panel } from "./panel";
import s from "./compact-chat.module.css";
export type { Destination } from "./delivery";

type Page = { workspace: string; destinations: Destination[] };
type Host = {
  children: ReactNode;
  studio: string;
  linkLabel?: (url: string) => string | undefined;
};
const Registration = createContext<((page: Page) => () => void) | undefined>(
  undefined,
);
const Discuss = createContext<((target: Destination) => void) | undefined>(
  undefined,
);
export function useChatPage(workspace: string, destinations: Destination[]) {
  const register = useContext(Registration);
  const discuss = useContext(Discuss);
  const serialized = JSON.stringify({ workspace, destinations });
  useLayoutEffect(
    () => register?.(JSON.parse(serialized)),
    [register, serialized],
  );
  return discuss;
}
export function ChatHost({ children, ...props }: Host) {
  const [page, set] = useState<Page>();
  const register = useCallback((value: Page) => {
    set(value);
    return () => set((old) => (old === value ? undefined : old));
  }, []);
  const delegate = useRef<((target: Destination) => void) | undefined>(
    undefined,
  );
  const discuss = useCallback((d: Destination) => delegate.current?.(d), []);
  return (
    <Registration.Provider value={register}>
      <Discuss.Provider value={discuss}>
        {children}
        <Workspace {...props} page={page} delegate={delegate} />
      </Discuss.Provider>
    </Registration.Provider>
  );
}
function Workspace({
  page,
  delegate,
  ...props
}: Omit<Host, "children"> & {
  page?: Page;
  delegate: { current: ((d: Destination) => void) | undefined };
}) {
  const [drafts, set] = useState<Draft[]>([]);
  const [open, show] = useState(false);
  const [pinned, pin] = useState(false);
  const [denied, setDenied] = useState<string>();
  const [epoch, reset] = useState(0);
  const launcher = useRef<HTMLButtonElement>(null);
  const active = drafts[0];
  const previous = useRef<string>(undefined);
  const handled = useRef("");
  const targets = page?.destinations ?? [];
  const current = targets.find(
    (d) => active && scopeKey(d) === scopeKey(active.target),
  );
  const dirty = drafts.some((d) => d.text || d.attempt);
  const marker = drafts.some(
    (d) =>
      (d.text || d.attempt) &&
      targets.some((t) => scopeKey(t) === scopeKey(d.target)),
  );
  const sending = useRef(new Set<string>());
  const select = (draft: Draft) => {
    set((old) => [
      draft,
      ...old.filter(
        (d) =>
          d.local !== draft.local &&
          (d.id || d.text || d.attempt || d.target.context),
      ),
    ]);
    show(true);
  };
  const start = (target: Destination, id?: string) =>
    select(
      (id &&
        drafts.find(
          (d) => scopeKey(target) === scopeKey(d.target) && id === d.id,
        )) ||
        createDraft(target, id),
    );
  useLayoutEffect(() => {
    delegate.current = (target) => start(target);
    return () => {
      delegate.current = undefined;
    };
  });
  useLayoutEffect(() => {
    if (!page?.workspace) return;
    const changed = previous.current !== page.workspace;
    previous.current = page.workspace;
    if (changed) {
      show(false);
      setDenied(undefined);
    }
    if (!targets.length) return;
    const params = new URLSearchParams(location.search);
    const id = params.get("chat");
    const target = targets.find(
      (d) => d.endpoint.split("/").pop() === params.get("chatScope"),
    );
    if (id && uuid.test(id) && target && handled.current !== location.href) {
      handled.current = location.href;
      set((old) => [
        old.find(
          (d) => d.id === id && scopeKey(d.target) === scopeKey(target),
        ) ?? createDraft(target, id),
        ...old.filter((d) => d.id !== id),
      ]);
      show(true);
    } else if (!changed) {
      set((old) =>
        old.filter(
          (d) =>
            !targets.some(
              (t) =>
                t.endpoint === d.target.endpoint &&
                scopeKey(t) !== scopeKey(d.target),
            ),
        ),
      );
    }
  }, [page]);
  useEffect(() => {
    const suspend = () => {
      show(false);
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
  const revoke = useCallback((target: Destination) => {
    setDenied(scopeKey(target));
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
  if (!targets.length) return null;
  const visible = open && current && active;
  return (
    <>
      {!visible && targets.some((t) => scopeKey(t) === denied) && (
        <p className={s.denial} role="alert">
          Chat access changed. Reload this page.
        </p>
      )}
      <button
        aria-label="Chat"
        className={s.launch}
        ref={launcher}
        aria-expanded={!!visible}
        onClick={() => {
          setDenied(undefined);
          if (visible) show(false);
          else if (current) show(true);
          else
            select(
              drafts.find((d) => scopeKey(d.target) === scopeKey(targets[0])) ??
                createDraft(targets[0]),
            );
        }}
      >
        <MessagesSquare size={18} />
        Chat{marker && <span aria-label="Unsent draft">•</span>}
      </button>
      {visible && (
        <Panel
          key={epoch + active.local}
          {...props}
          draft={active}
          drafts={drafts}
          targets={targets}
          current={current}
          select={select}
          start={start}
          revoke={revoke}
          send={() => send(active)}
          change={(changes) => patch(active.local, changes)}
          pinned={pinned}
          pin={pin}
          launcher={launcher}
          close={(focus) => {
            show(false);
            if (focus) requestAnimationFrame(() => launcher.current?.focus());
          }}
        />
      )}
    </>
  );
}
