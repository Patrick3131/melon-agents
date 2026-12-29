import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const plugins = [remarkGfm];
export const Markdown = memo(function Markdown({ text, fileHref }: { text: string; fileHref?: (path: string) => string }) {
  return <div className="chat-markdown"><ReactMarkdown remarkPlugins={plugins} skipHtml
    components={{
      a: ({ href, children, title }) => {
        const local = href && /^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.md$/i.test(href);
        return <a href={local && fileHref ? fileHref(href!) : href} title={title}>{children}</a>;
      },
      table: ({ children }) => <div className="chat-table"><table>{children}</table></div>,
      img: ({ src, alt }) => typeof src === "string" && src ? <a href={src}>{alt || "View image"}</a> : alt,
    }}>{text}</ReactMarkdown></div>;
});
