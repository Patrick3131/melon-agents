import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import HostWorkbench from "../components/workbench";
import * as display from "../../../deployment/agent-views.config";
import "./globals.css";

const title = "dashboardTitle" in display && typeof display.dashboardTitle === "string" ? display.dashboardTitle : "Melon Agents";
export const metadata = {
  title,
  description: "Agent activity, conversations and collections",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={GeistSans.variable + " " + GeistMono.variable}>
      <body><HostWorkbench title={title} />{children}</body>
    </html>
  );
}
