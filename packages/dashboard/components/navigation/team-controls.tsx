"use client";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, Pin as PinIcon, X } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { PinKind } from "../../lib/directory";
import type { TeamTab } from "../../lib/teams";
import s from "./navigation.module.css";

export const TeamControls = createContext<{
  sidebar: HTMLElement | null;
  pins: string[];
  toggle: (href: string) => void;
  resume: (team: string, tab?: TeamTab) => string;
} | null>(null);

type Picker = { mount: HTMLElement | null; icon: ReactNode };
const MobilePicker = createContext<Picker & { close: () => void } | null>(null);

// The list can remount when its folder finishes loading. Keep the dialog
// state with the selected tab until the operator chooses or dismisses it.
export function TeamPicker({ children, mount, icon }: Picker & { children: ReactNode }) {
  const [open, show] = useState(false);
  return <MobilePicker.Provider value={{ mount, icon, close: () => show(false) }}>
    <Dialog.Root open={open} onOpenChange={show}>{children}</Dialog.Root>
  </MobilePicker.Provider>;
}

export function Pin({ href, label, kind }: { href: string; label: string; kind: PinKind }) {
  const nav = useContext(TeamControls);
  if (!nav) return null;
  const pinned = nav.pins.includes(href);
  const title = (pinned ? "Unpin " : "Pin ") + kind + " · " + label;
  return <button type="button" className={s.icon} aria-pressed={pinned} aria-label={title} title={title}
    onClick={() => nav.toggle(href)}><PinIcon size={15} aria-hidden fill={pinned ? "currentColor" : "none"} /></button>;
}

// Render the active tab's own list in the shared rail. On phones the same list
// opens from the selected tab without navigating away or opening the app menu.
export function TeamList({ label, current, children }: { label: string; current?: string; children: ReactNode }) {
  const target = useContext(TeamControls)?.sidebar;
  const picker = useContext(MobilePicker);
  return <>
    {target && createPortal(<section className={s.context} aria-label={label}><h2>{label}</h2>{children}</section>, target)}
    {picker?.mount && createPortal(<Dialog.Trigger className={s.picker} aria-current="page"
        aria-label={"Choose from " + label + (current ? " · " + current : "")}>
        {picker.icon}<span>{label}<ChevronDown size={12} aria-hidden /></span>
    </Dialog.Trigger>, picker.mount)}
    <Dialog.Portal>
      <Dialog.Overlay className={s.overlay}/>
      <Dialog.Content className={s.chooser} aria-describedby={undefined}>
        <div className={s.heading}><Dialog.Title>{label}</Dialog.Title>
          <Dialog.Close className={s.icon} aria-label="Close list"><X size={17}/></Dialog.Close>
        </div>
        <div className={s.context} onClick={event => {
          if ((event.target as Element).closest("a,[data-select]")) picker?.close();
        }}>{children}</div>
      </Dialog.Content>
    </Dialog.Portal>
  </>;
}
