"use client";
import * as Dialog from "@radix-ui/react-dialog";
import { Expand, X } from "lucide-react";
import { useRef } from "react";
import { Markdown } from "./markdown";
import styles from "./markdown-reader.module.css";

// Match a block and the fraction already read within it, since wrapping changes
// between the narrow inspector and the full-width reader.
function readingTop(root: HTMLElement) {
  const toolbar = root.querySelector<HTMLElement>("[data-reader-header]");
  return root.getBoundingClientRect().top + (toolbar?.offsetHeight ?? 0);
}

function locationIn(root: HTMLElement) {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>(".chat-markdown > *"));
  const top = readingTop(root);
  const index = blocks.findIndex(block => block.getBoundingClientRect().bottom > top);
  const rect = blocks[index]?.getBoundingClientRect();
  return { index, fraction: rect && rect.height ? Math.max(0, (top - rect.top) / rect.height) : 0 };
}

function restore(root: HTMLElement, mark: ReturnType<typeof locationIn>) {
  const block = root.querySelectorAll<HTMLElement>(".chat-markdown > *")[mark.index];
  if (!block || (mark.index === 0 && !mark.fraction)) {
    root.scrollTop = 0;
    return;
  }
  const rect = block.getBoundingClientRect();
  root.scrollTop += rect.top - readingTop(root) + mark.fraction * rect.height;
}

export function MarkdownReader({ name, text, audience }: {name: string; text: string; audience?: string}) {
  const button = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const mark = useRef({ index: 0, fraction: 0 });
  const preview = () => button.current?.closest<HTMLElement>("article, .chat-scroll") ??
    button.current?.closest<HTMLElement>(".chat-files");
  return <Dialog.Root onOpenChange={open => {
    const source = open ? preview() : body.current;
    if (source) mark.current = locationIn(source);
  }}>
    <Dialog.Trigger ref={button} className="icon" aria-label="Expand document" title="Expand document">
      <Expand size={16} aria-hidden />
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className={styles.overlay} />
      <Dialog.Content className={styles.reader} aria-describedby={undefined}
        onOpenAutoFocus={() => { if (body.current) restore(body.current, mark.current); }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          button.current?.focus({ preventScroll: true });
          const target = preview();
          if (target) restore(target, mark.current);
        }}>
        <header>
          <div>
            <Dialog.Title>{name}</Dialog.Title>
            {audience && <small>{audience}</small>}
          </div>
          <Dialog.Close className="icon" aria-label="Close reader" title="Close reader (Esc)">
            <X size={18} aria-hidden />
          </Dialog.Close>
        </header>
        <div ref={body} className={styles.body} tabIndex={0} role="region" aria-label="Document">
          <Markdown text={text} />
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
