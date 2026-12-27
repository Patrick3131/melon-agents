import { ArrowLeft, ChevronRight, Search } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { inspect, type ReadingPosition } from "../../lib/inspector";
import s from "./inspector.module.css";

type Item = { id: string; name: string; group: string; keywords?: string; content: ReactNode };
export type InspectorProps = {
  memory: Map<string, ReadingPosition>;
  scope: string;
  hash: string;
  target?: string;
};

// Keep just the reader position in the mounted dashboard. Never persist
// catalog entries, role details or live actions in the navigation state.
export function Inspector({ memory, scope, hash, target, title, entries, note, empty, pending }: InspectorProps & {
  title: "Tools" | "Skills" | "Runtime";
  entries: Item[];
  note?: ReactNode;
  empty: ReactNode;
  pending?: boolean;
}) {
  const id = useId();
  const [position] = useState<ReadingPosition>(() => memory.get(scope) ?? { query: "", top: 0 });
  const [query, search] = useState(position.query);
  const { matches, selected, missing } = inspect(entries, { ...position, query }, target);
  const groups = Map.groupBy(matches, item => item.group);
  const list = useRef<HTMLDivElement>(null);
  const details = useRef<HTMLElement>(null);
  const previous = useRef(target);
  const label = title.toLowerCase();
  const itemName = title === "Runtime" ? "runtime item" : label.slice(0, -1);

  useLayoutEffect(() => {
    memory.set(scope, position);
    if (list.current) list.current.scrollTop = position.top;
  }, [scope, position, memory]);

  useLayoutEffect(() => {
    if (selected && target) position.selected = selected.id;
    if (details.current) details.current.scrollTop = 0;
  }, [position, target, selected?.id]);

  useLayoutEffect(() => {
    const row = list.current?.querySelector<HTMLElement>("[aria-current]");
    const returning = previous.current && !target;
    previous.current = target;
    if (target && details.current?.offsetWidth && !list.current?.offsetWidth) {
      details.current.focus({ preventScroll: true });
    } else if (target || returning) {
      if (returning) row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest" });
    }
  }, [target, missing]);

  function filter(value: string) {
    position.query = value;
    search(value);
    if (list.current) list.current.scrollTop = 0;
  }
  return <section className={s.split} aria-label={title} data-open={target ? true : undefined}>
    <div className={s.index}>
      {!!entries.length && <label className={s.search}>
        <Search size={15} aria-hidden />
        <input type="search" aria-label={"Filter " + label} placeholder={"Filter " + label + "…"}
          value={query} onChange={event => filter(event.target.value)} />
      </label>}
      <div className={s.list} ref={list} onScroll={event => { position.top = event.currentTarget.scrollTop; }}>
        {note}
        {[...groups].map(([group, items]) => <section key={group}>
          <h3>{group} <span>{items.length}</span></h3>
          {items.map(item => <a key={item.id} className={s.row} href={hash + "/" + encodeURIComponent(item.id)}
            aria-current={item === selected ? "location" : undefined}>
            {item.name}<ChevronRight size={14} aria-hidden />
          </a>)}
        </section>)}
        {!matches.length && <div role="status" className={s.empty}>{!entries.length ? empty :
          <>No matches. <button onClick={() => filter("")}>Clear filter</button></>}</div>}
      </div>
    </div>
    <article className={s.details} ref={details} tabIndex={0} aria-labelledby={id}>
      <a href={hash} className={s.back}><ArrowLeft size={16} aria-hidden />Back to {label}</a>
      <h2 id={id} aria-live="polite">{missing ? (pending ? "Checking access…" :
        "This " + itemName + " is unavailable for this role.") : selected?.name}</h2>
      {selected && <>
        {!matches.includes(selected) && <div className={s.empty}>Outside filter. <button onClick={() => filter("")}>Clear filter</button></div>}
        <div key={selected.id}>{selected.content}</div>
      </>}
    </article>
  </section>;
}
