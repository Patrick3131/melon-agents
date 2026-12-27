"use client";

import * as Tooltip from "@radix-ui/react-tooltip";
import type { ReactElement } from "react";
import s from "./icon-action.module.css";

// Keep the native button or link as the single focus target.
export function IconAction({ label, hint = label, children }: {
  label: string;
  hint?: string;
  children: ReactElement;
}) {
  return <Tooltip.Provider delayDuration={350}>
    <Tooltip.Root>
      <Tooltip.Trigger asChild aria-label={label} className={s.action}>
        {children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className={s.hint} sideOffset={6} collisionPadding={8}>
          {hint}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  </Tooltip.Provider>;
}
