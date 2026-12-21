"use client";
import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import s from "./compact-chat.module.css";

export type FollowUp = { key: string; text: string; failed?: boolean };
export const followUp = (text: string): FollowUp => ({
  text,
  key: crypto.randomUUID(),
});

// Hold the message locally until its policy is final. Eve cannot change
// the turn policy of an already admitted delivery.
export function FollowUps({
  items,
  busy,
  blocked,
  change,
  deliver,
}: {
  items: FollowUp[];
  busy: boolean;
  blocked: boolean;
  change: (items: FollowUp[]) => void;
  deliver: (item: FollowUp, steer: boolean) => Promise<void>;
}) {
  const sending = useRef(false);
  async function submit(item: FollowUp, steer: boolean) {
    if (sending.current || blocked) return;
    sending.current = true;
    try {
      await deliver(item, steer);
      change(items.filter((other) => other.key !== item.key));
    } catch {
      change(
        items.map((other) =>
          other.key === item.key ? { ...other, failed: true } : other,
        ),
      );
    } finally {
      sending.current = false;
    }
  }
  useEffect(() => {
    const first = items[0];
    if (!blocked && !busy && first && !first.failed) void submit(first, false);
  });
  useEffect(() => {
    if (!items.length) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [items.length]);
  if (!items.length) return null;
  return (
    <div className={s.queue}>
      <small role="status">
        Queued here · Keep chat open · {busy ? "Tap to steer now" : "Sending in order"}
      </small>
      {items.map((item) => (
        <div key={item.key}>
          <button
            type="button"
            disabled={blocked || (!busy && !item.failed)}
            onClick={() => void submit(item, busy)}
            title={item.text}
          >
            {item.failed
              ? "Delivery unconfirmed · Retry"
              : busy
                ? "Steer now"
                : "Queued"}{" "}
            · {item.text}
          </button>
          <button
            type="button"
            disabled={blocked}
            aria-label={"Remove from queue: " + item.text}
            onClick={() =>
              change(items.filter((other) => other.key !== item.key))
            }
          >
            <X size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
