import Link from "next/link";
import { Children, memo, type ReactNode } from "react";
import { workspaceReferences } from "../lib/teams";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const plugins = [remarkGfm];
type Resolver = (path: string) => string | undefined;

export function linkedText(text: string, resolve: Resolver) {
  return workspaceReferences(text, resolve).map((part,i) => typeof part === "string" ? part :
    <Link key={i} href={part.href} prefetch={false}>{part.label}</Link>);
}

export const Markdown = memo(function Markdown({ text, fileHref, workspaceHref }: {
  text: string; fileHref?: Resolver; workspaceHref?: Resolver;
}) {
  const prose = (children: ReactNode) => workspaceHref ? Children.map(children, child =>
    typeof child === "string" ? linkedText(child, workspaceHref) : child) : children;
  return <div className="chat-markdown"><ReactMarkdown remarkPlugins={plugins} skipHtml
    components={{
      p: ({children}) => <p>{prose(children)}</p>,
      li: ({children, className}) => <li className={className}>{prose(children)}</li>,
      code: ({children, className}) => {
        const target = typeof children === "string" && !children.includes("\n") && workspaceHref?.(children);
        const code = <code className={className}>{children}</code>;
        return target ? <Link href={target} prefetch={false}>{code}</Link> : code;
      },
      a: ({ href, children, title }) => {
        const target = href && workspaceHref && /^(?:\/workspace\/)?(?:documents|knowledge)\//.test(href)
          ? workspaceHref(href) : href && fileHref ? fileHref(href) : href;
        if (target && target !== href)
          return <Link href={target} prefetch={false} scroll={false} title={title}>{children}</Link>;
        return <a href={target} title={title}>{children}</a>;
      },
      table: ({ children }) => <div className="chat-table"><table>{children}</table></div>,
      img: ({ src, alt }) => typeof src === "string" && src ? <a href={src}>{alt || "View image"}</a> : alt,
    }}>{text}</ReactMarkdown></div>;
});
