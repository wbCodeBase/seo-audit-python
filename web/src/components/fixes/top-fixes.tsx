import Link from "next/link";
import type { Fix } from "@/lib/types";
import { IMPACT, KIND } from "./meta";

/** Overview panel: the three most important open fixes. */
export function TopFixes({ fixes, clientId }: { fixes: Fix[]; clientId: number }) {
  const base = `/c/${clientId}/fixes`;
  return (
    <section className="card overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line bg-linear-to-r from-accent/8 to-transparent px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold tracking-tight">Top actions</h2>
          <p className="text-xs text-muted">What would most improve your visibility right now</p>
        </div>
        <Link href={base} className="text-sm font-medium text-accent hover:underline">
          {fixes.length > 3 ? `See all ${fixes.length}` : "Open What to fix"} →
        </Link>
      </div>
      {fixes.length ? (
        <ol className="divide-y divide-line">
          {fixes.slice(0, 3).map((f, i) => (
            <li key={f.id}>
              <Link href={base} className="group flex items-start gap-4 px-5 py-3.5 hover:bg-surface-2/60">
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-accent/10 text-xs font-semibold text-accent">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium group-hover:text-accent">{f.title}</span>
                  <span className="mt-0.5 block truncate text-sm text-ink-2">{f.detail}</span>
                </span>
                <span className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${IMPACT[f.impact].cls}`}>{IMPACT[f.impact].label}</span>
                  <span className="flex items-center gap-1 text-[11px] text-muted">{KIND[f.kind].icon}{KIND[f.kind].label}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      ) : (
        <p className="px-5 py-6 text-sm text-ink-2">No open actions. New ones appear after the nightly analysis.</p>
      )}
    </section>
  );
}
