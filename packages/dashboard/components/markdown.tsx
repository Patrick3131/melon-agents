import Link from "next/link";
import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const plugins = [remarkGfm];
export const Markdown = memo(function Markdown({ text, fileHref }: { text: string; fileHref?: (path: string) => string | undefined }) {
  return <div className="chat-markdown"><ReactMarkdown remarkPlugins={plugins} skipHtml
    components={{
      a: ({ href, children, title }) => {
        const target = href && fileHref ? fileHref(href) : href;
        if (target && target !== href)
          return <Link href={target} prefetch={false} scroll={false} title={title}>{children}</Link>;
        return <a href={target} title={title}>{children}</a>;
      },
      table: ({ children }) => <div className="chat-table"><table>{children}</table></div>,
      img: ({ src, alt }) => typeof src === "string" && src ? <a href={src}>{alt || "View image"}</a> : alt,
    }}>{text}</ReactMarkdown></div>;
});
