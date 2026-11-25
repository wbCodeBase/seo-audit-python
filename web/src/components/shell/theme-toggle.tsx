"use client";

import { useState } from "react";
import { MoonIcon, SunIcon } from "./icons";

function applyTheme(next: "light" | "dark") {
  document.documentElement.dataset.theme = next;
  document.cookie = `theme=${next}; path=/; max-age=31536000; samesite=lax`;
}

/** Light / dark switch. Saves the choice in a cookie (a year) so the server
 *  renders the next page in the same theme without a flash. */
export function ThemeToggle({ initial }: { initial: "light" | "dark" }) {
  const [theme, setTheme] = useState(initial);
  function set(next: "light" | "dark") {
    setTheme(next);
    applyTheme(next);
  }
  return (
    <div role="radiogroup" aria-label="Theme" className="grid grid-cols-2 rounded-lg border border-line bg-surface-2 p-0.5 text-xs">
      {(["light", "dark"] as const).map((t) => (
        <button
          key={t}
          role="radio"
          aria-checked={theme === t}
          onClick={() => set(t)}
          className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1 font-medium capitalize ${theme === t ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"}`}
        >
          {t === "light" ? <SunIcon className="size-3.5" /> : <MoonIcon className="size-3.5" />}
          {t}
        </button>
      ))}
    </div>
  );
}
