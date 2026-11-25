"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { RANGES } from "@/lib/filters";
import { REAL_VIEW_ENABLED } from "@/lib/features";
import { appLabel, sourceOf } from "@/lib/types";

const SOURCES = [
  { value: "observed", label: "Real user view", help: "What people actually see in the apps" },
  { value: "api", label: "API estimate", help: "Answers from the vendors' developer APIs — cheaper, less faithful" },
  { value: "all", label: "All", help: "Both kinds together" },
];

const chip = (on: boolean) =>
  `rounded-full border px-3 py-1 text-xs font-medium transition-colors ${on ? "border-accent bg-accent/10 text-accent" : "border-line bg-surface text-ink-2 hover:text-ink"}`;

/** One row of filters above the charts; state lives in the URL. */
export function FiltersBar({ apps, topics, defaultSource = "all" }: {
  apps: string[]; topics: string[]; defaultSource?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, startTransition] = useTransition();

  const range = sp.get("range") ?? "30";
  const selectedApps = sp.getAll("app");
  const source = REAL_VIEW_ENABLED ? sp.get("source") ?? defaultSource : "api";
  const visibleApps = REAL_VIEW_ENABLED ? apps : apps.filter((a) => sourceOf(a) === "api");
  const shownApps = source === "all" ? visibleApps : visibleApps.filter((a) => sourceOf(a) === source);
  const topic = sp.get("topic") ?? "";

  function update(mutate: (p: URLSearchParams) => void) {
    const p = new URLSearchParams(sp.toString());
    mutate(p);
    startTransition(() => router.push(`${pathname}?${p.toString()}`, { scroll: false }));
  }

  return (
    <div
      className={`card flex flex-wrap items-center gap-3 px-4 py-3 transition-opacity ${pending ? "opacity-60" : ""}`}
      aria-busy={pending}
    >
      <div role="group" aria-label="Date range" className="flex rounded-lg border border-line bg-surface-2 p-0.5 text-xs">
        {RANGES.map((r) => (
          <button
            key={r.value}
            type="button"
            aria-pressed={range === r.value}
            onClick={() => update((p) => p.set("range", r.value))}
            className={`rounded-md px-2.5 py-1 font-medium ${range === r.value ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"}`}
          >
            {r.label.replace("Last ", "")}
          </button>
        ))}
      </div>

      {REAL_VIEW_ENABLED && (
        <div role="group" aria-label="Data source" className="flex rounded-lg border border-line bg-surface-2 p-0.5 text-xs">
          {SOURCES.map((s) => (
            <button
              key={s.value}
              type="button"
              title={s.help}
              aria-pressed={source === s.value}
              className={`rounded-md px-2.5 py-1 font-medium ${source === s.value ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"}`}
              onClick={() => update((p) => { p.set("source", s.value); p.delete("app"); })}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}

      <span className="hidden h-5 w-px bg-line sm:block" aria-hidden />

      <div role="group" aria-label="AI apps" className="flex flex-wrap gap-1.5">
        <button type="button" className={chip(selectedApps.length === 0)} aria-pressed={selectedApps.length === 0}
          onClick={() => update((p) => p.delete("app"))}>
          All AI apps
        </button>
        {shownApps.map((a) => {
          const on = selectedApps.includes(a);
          return (
            <button
              key={a}
              type="button"
              aria-pressed={on}
              className={chip(on)}
              onClick={() =>
                update((p) => {
                  const next = on ? selectedApps.filter((x) => x !== a) : [...selectedApps, a];
                  p.delete("app");
                  next.forEach((x) => p.append("app", x));
                })
              }
            >
              {REAL_VIEW_ENABLED ? appLabel(a) : appLabel(a).replace(" · API", "")}
            </button>
          );
        })}
      </div>

      {topics.length > 0 && (
        <div className="ml-auto">
          <label className="sr-only" htmlFor="topic">Topic</label>
          <select
            id="topic"
            className="input w-auto py-1 text-xs"
            value={topic}
            onChange={(e) => update((p) => (e.target.value ? p.set("topic", e.target.value) : p.delete("topic")))}
          >
            <option value="">All topics</option>
            {topics.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
