"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { THEME_COOKIE, type Theme } from "@/lib/theme";

const YEAR_S = 31_536_000;

const OPTIONS = [
  { value: "system", label: "Match system theme", icon: Monitor },
  { value: "light", label: "Light theme", icon: Sun },
  { value: "dark", label: "Dark theme", icon: Moon },
] as const;

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=${theme === "system" ? 0 : YEAR_S}; samesite=lax`;
}

export function ThemeSwitch({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState(initial);
  const router = useRouter();

  const choose = (next: Theme) => {
    applyTheme(next);
    setTheme(next);
    // The color of the browser's own bars comes from the server.
    router.refresh();
  };

  return (
    <div className="theme-switch" role="group" aria-label="Theme">
      {OPTIONS.map(({ value, label, icon: Icon }) => (
        <button key={value} onClick={() => choose(value)} aria-pressed={theme === value} aria-label={label} title={label}>
          <Icon aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
