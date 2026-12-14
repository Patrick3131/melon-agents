"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Activity, Boxes, Layers2, MessageSquare, Moon, Sun } from "lucide-react";

export function WorkspaceHeader({ title, active, agentsHref, runsHref, chatHref }: {
  title: string; active: "agents" | "runs" | "chat";
  agentsHref?: string; runsHref?: string; chatHref?: string;
}) {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const saved = localStorage.getItem("melon-theme");
    const enabled = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    setDark(enabled);
    document.documentElement.dataset.theme = enabled ? "dark" : "light";
  }, []);
  return <header className="appbar">
    <Link className="brand" href="/"><span className="mark"><Layers2 size={18}/></span>{title}</Link>
    <span className="divider" aria-hidden="true"/>
    <nav className="main-nav" aria-label="Workspace">
      {agentsHref && <Link href={agentsHref} aria-current={active === "agents" ? "page" : undefined}><Boxes size={15}/>Agents</Link>}
      {runsHref && <Link href={runsHref} aria-current={active === "runs" ? "page" : undefined}><Activity size={15}/>Runs</Link>}
      {chatHref && <Link href={chatHref} aria-current={active === "chat" ? "page" : undefined}><MessageSquare size={15}/>Conversations</Link>}
    </nav>
    <button className="icon theme" aria-label={dark ? "Use light theme" : "Use dark theme"} onClick={() => {
      const theme = dark ? "light" : "dark";
      setDark(!dark);
      document.documentElement.dataset.theme = theme;
      localStorage.setItem("melon-theme", theme);
    }}>{dark ? <Sun size={16}/> : <Moon size={16}/>}</button>
  </header>;
}
