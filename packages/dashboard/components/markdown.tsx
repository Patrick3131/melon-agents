import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const plugins = [remarkGfm];
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="chat-markdown"><ReactMarkdown remarkPlugins={plugins} skipHtml
    components={{
      table: ({ children }) => <div className="chat-table"><table>{children}</table></div>,
      img: ({ src, alt }) => typeof src === "string" && src ? <a href={src}>{alt || "View image"}</a> : alt,
    }}>{text}</ReactMarkdown></div>;
});
