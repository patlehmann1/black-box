import "@fontsource-variable/hanken-grotesk/wght.css";
import "@fontsource/b612-mono/latin-400.css";
import "./globals.css";
import { LogIn, LogOut } from "lucide-react";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { SiteNav } from "@/components/site-nav";
import { isOwner } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { hasPublicEvals } from "@/lib/evals/evals";
import { summarizeRuns } from "@/lib/overview";
import { getRunFacts, listProjects } from "@/lib/runs";
import { signOutAction } from "./actions";

const DESCRIPTION = "A flight recorder for AI agents. Replay a run, find the step where it went wrong, and see the evidence.";

export async function generateMetadata(): Promise<Metadata> {
  const requested = await headers();
  return {
    // Link previews need absolute image addresses, and the host is only known from the request.
    metadataBase: new URL(`${requested.get("x-forwarded-proto") ?? "https"}://${requested.get("host")}`),
    title: { default: "Black Box", template: "%s | Black Box" },
    description: DESCRIPTION,
    openGraph: {
      type: "website",
      siteName: "Black Box",
      title: "Black Box: see where an AI agent went wrong",
      description: DESCRIPTION,
      images: [{ url: "/link-preview.png", width: 1200, height: 630, alt: "A replay of an AI agent's run, with the failed steps in orange" }],
    },
    twitter: { card: "summary_large_image" },
  };
}

export const viewport: Viewport = { colorScheme: "dark", themeColor: "#0c0d0f" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const owner = await isOwner();
  const db = await getDb();
  const [projects, facts, showEvals] = await Promise.all([listProjects(db, owner), getRunFacts(db, { owner }), owner || hasPublicEvals(db)]);
  const { runCount, needsReview } = summarizeRuns(facts);

  return (
    <html lang="en">
      <body>
        <aside className="sidebar">
          <Link href="/" className="brand">
            <svg viewBox="0 0 28 28" aria-hidden="true">
              <rect width="28" height="28" rx="6" />
              <path d="M6 14h4l2.5-7 4 14 2.5-7h3" />
            </svg>
            Black Box
          </Link>
          <SiteNav projects={projects} total={runCount} needsReview={needsReview} showEvals={showEvals} />
          <div className="session">
            {!owner && <Link href="/login"><LogIn aria-hidden="true" />Sign in</Link>}
            {owner && process.env.OWNER_TOKEN && (
              <form action={signOutAction}>
                <button><LogOut aria-hidden="true" />Sign out</button>
              </form>
            )}
          </div>
        </aside>
        <main>{children}</main>
      </body>
    </html>
  );
}
