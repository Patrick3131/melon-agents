"use client";
import { Pin as PinIcon } from "lucide-react";
import { createContext, useContext } from "react";
import type { PinKind } from "../../lib/directory";
import { IconAction } from "../ui/icon-action";

export const TeamControls = createContext<{
  pins: string[];
  toggle: (href: string) => void;
} | null>(null);

export function Pin({ href, label, kind }: { href: string; label: string; kind: PinKind }) {
  const nav = useContext(TeamControls);
  if (!nav) return null;
  const pinned = nav.pins.includes(href);
  const title = (pinned ? "Unpin " : "Pin ") + kind + " · " + label;
  return <IconAction label={title}>
    <button type="button" aria-pressed={pinned} onClick={() => nav.toggle(href)}>
      <PinIcon size={15} aria-hidden fill={pinned ? "currentColor" : "none"} />
    </button>
  </IconAction>;
}
