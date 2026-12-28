import "@fontsource/b612/latin-400.css";
import "@fontsource/b612/latin-700.css";
import "@fontsource/b612-mono/latin-400.css";
import "./globals.css";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { isOwner } from "@/lib/auth";
import { signOutAction } from "./actions";

export const metadata: Metadata = {
  title: { default: "Black Box", template: "%s | Black Box" },
  description: "A flight recorder for AI agents. Replay a run, find the step where it went wrong, and see the evidence.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const owner = await isOwner();
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            Black Box
          </Link>
          {!owner && <Link href="/login">Sign in</Link>}
          {owner && process.env.OWNER_TOKEN && (
            <form action={signOutAction}>
              <button className="link">Sign out</button>
            </form>
          )}
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
