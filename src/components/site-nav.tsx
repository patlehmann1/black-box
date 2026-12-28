"use client";

import { FlaskConical, Folder, Layers, TriangleAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

interface Project {
  name: string;
  count: number;
  needsReview: number;
}

export function SiteNav({ projects, total, needsReview, showEvals }: { projects: Project[]; total: number; needsReview: number; showEvals: boolean }) {
  const path = usePathname();
  const onOverview = path === "/";
  const params = useSearchParams();
  const project = onOverview ? params.get("project") : null;
  const reviewing = onOverview && !project && params.get("review") === "1";

  return (
    <nav aria-label="Main">
      <NavLink href="/" icon={Layers} label="All runs" count={total} active={onOverview && !project && !reviewing} />
      <NavLink href="/?review=1" icon={TriangleAlert} label="Needs review" count={needsReview} active={reviewing} />
      {showEvals && <NavLink href="/evals" icon={FlaskConical} label="Evals" active={path.startsWith("/evals")} />}
      {projects.length > 0 && <h2>Projects</h2>}
      {projects.map(({ name, count }) => (
        <NavLink key={name} href={`/?project=${encodeURIComponent(name)}`} icon={Folder} label={name} count={count} active={project === name} />
      ))}
    </nav>
  );
}

function NavLink({ href, icon: Icon, label, count, active }: { href: string; icon: LucideIcon; label: string; count?: number; active: boolean }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined}>
      <Icon aria-hidden="true" />
      <span>{label}</span>
      {count !== undefined && <span className="count">{count}</span>}
    </Link>
  );
}
