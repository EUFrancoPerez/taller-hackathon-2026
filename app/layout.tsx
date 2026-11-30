import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Sidebar } from "@/components/Sidebar";
import { ChatDock } from "@/components/ChatDock";
import { getOrg, listProjects, latestRun } from "@/lib/queries";

export const dynamic = "force-dynamic";

const inter = Inter({ subsets: ["latin"], weight: ["300", "400", "500"], variable: "--font-inter" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Chiron · Code, Work Orders & Vulnerabilities",
  description: "Connect work orders with every repository and Jira board, and stop vulnerabilities.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const projects = listProjects();
  const run = latestRun();
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable}`}>
      <body>
        <div className="flex min-h-screen">
          <Sidebar
            org={getOrg()}
            projects={projects.map((p) => ({ slug: p.slug, name: p.name, color: p.color, critical: p.critical }))}
            running={run?.status === "running"}
          />
          <main className="my-2 mr-2 min-w-0 flex-1 rounded-xl border border-line bg-white">
            <div className="mx-auto max-w-[1240px] px-10 py-10">{children}</div>
          </main>
        </div>
        <ChatDock />
      </body>
    </html>
  );
}
