"use client";

import { useState, useTransition } from "react";
import { setFixStatus } from "@/app/(app)/c/[clientId]/fixes/actions";
import type { Fix, FixStatus } from "@/lib/types";
import { IMPACT, KIND, STATUS } from "./meta";

const ORDER: FixStatus[] = ["open", "in_progress", "done", "ignored"];

function day(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
}

export function FixCard({ fix, rank, editable, evidence }: { fix: Fix; rank: number; editable: boolean; evidence: React.ReactNode }) {
  const [open, setOpen] = useState(rank === 1 && fix.status === "open");
  const [status, setStatus] = useState<FixStatus>(fix.status);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const kind = KIND[fix.kind];
  const impact = IMPACT[fix.impact];
  const affected = fix.evidence?.answers_affected ?? 0;
  const resolved = !fix.active;
  const closed = status === "done" || status === "ignored";

  function change(next: FixStatus) {
    const prev = status;
    setStatus(next);
    setError("");
    start(async () => {
      const r = await setFixStatus(fix.client_id, fix.id, next);
      if (r.error) {
        setStatus(prev);
        setError(r.error);
      }
    });
  }

  return (
    <article className={`card overflow-hidden transition-shadow hover:shadow-md ${closed ? "opacity-75" : ""}`}>
      <div className="flex gap-4 p-5">
        <div className="hidden flex-col items-center gap-2 sm:flex">
          <span className={`grid size-9 place-items-center rounded-full text-sm font-semibold tabular-nums ${closed ? "bg-surface-2 text-muted" : "bg-accent/10 text-accent"}`}>
            {status === "done" ? "✓" : rank}
          </span>
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium ${impact.cls}`}>
              <span className={`size-1.5 rounded-full ${impact.dot}`} />{impact.label}
            </span>
            <span className="inline-flex items-center gap-1 text-ink-2">{kind.icon}{kind.label}</span>
            {affected > 0 && <span className="text-muted">· affects {affected} answer{affected === 1 ? "" : "s"}</span>}
            {resolved && <span className="rounded-full bg-good-wash px-2 py-0.5 font-medium text-good-ink">No longer detected</span>}
          </div>

          <div>
            <h3 className={`text-base font-semibold leading-snug ${status === "done" ? "line-through decoration-muted" : ""}`}>{fix.title}</h3>
            <p className="mt-1 text-sm text-ink-2">{fix.detail}</p>
          </div>

          <div className="rounded-lg border border-accent/20 bg-accent/5 px-3.5 py-2.5">
            <p className="eyebrow mb-0.5 text-accent">What to do</p>
            <p className="text-sm text-ink">{fix.recommendation}</p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button onClick={() => setOpen(!open)} aria-expanded={open} className="text-sm font-medium text-accent hover:underline">
              {open ? "Hide evidence" : "Show evidence"}
            </button>
            <div className="flex items-center gap-2">
              <span className="hidden text-xs text-muted sm:inline">
                Found {day(fix.first_seen_at)}{fix.status_changed_at && status !== "open" ? ` · ${STATUS[status].toLowerCase()} ${day(fix.status_changed_at)}` : ""}
              </span>
              {editable ? (
                <div role="radiogroup" aria-label="Status" className="flex rounded-lg border border-line bg-surface-2 p-0.5 text-xs">
                  {ORDER.map((s) => (
                    <button
                      key={s}
                      role="radio"
                      aria-checked={status === s}
                      disabled={pending}
                      onClick={() => status !== s && change(s)}
                      className={`rounded-md px-2.5 py-1 font-medium transition-colors ${status === s ? (s === "done" ? "bg-good text-white" : "bg-surface text-ink shadow-card") : "text-muted hover:text-ink"}`}
                    >
                      {s === "ignored" ? "Ignore" : STATUS[s]}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="chip">{STATUS[status]}</span>
              )}
            </div>
          </div>
          {error && <p className="text-sm text-critical-ink">{error}</p>}
        </div>
      </div>
      {open && <div className="border-t border-line bg-surface-2/40 p-5">{evidence}</div>}
    </article>
  );
}
