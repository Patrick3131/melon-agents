import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const plugins = [remarkGfm];
export const Markdown = memo(function Markdown({ text, external }: { text: string; external?: boolean }) {
  const target = external ? { target: "_blank", rel: "noopener noreferrer" } : {};
  return <div className="chat-markdown"><ReactMarkdown remarkPlugins={plugins} skipHtml
    components={{
      a: ({ href, children }) => <a href={href} {...target}>{children}</a>,
      table: ({ children }) => <div className="chat-table"><table>{children}</table></div>,
      img: ({ src, alt }) => typeof src === "string" && src ? <a href={src} {...target}>{alt || "View image"}</a> : alt,
    }}>{text}</ReactMarkdown></div>;
});
