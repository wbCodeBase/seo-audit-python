"use client";

import { useState, useTransition } from "react";
import { setSiteIssueStatus } from "@/app/(app)/c/[clientId]/site-audit/actions";
import type { FixStatus, SiteIssue } from "@/lib/types";
import { STATUS } from "@/components/fixes/meta";
import { CATEGORY, SEVERITY } from "./meta";

const ORDER: FixStatus[] = ["open", "in_progress", "done", "ignored"];

function day(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" }) : "";
}

function path(url: string) {
  try {
    const u = new URL(url);
    return (u.pathname + u.search) || "/";
  } catch {
    return url;
  }
}

function Trend({ before, now }: { before: number | null; now: number }) {
  if (before == null || before === now) return null;
  const better = now < before;
  return (
    <span className={`rounded-full px-2 py-0.5 font-medium ${better ? "bg-good-wash text-good-ink" : "bg-critical-wash text-critical-ink"}`}
      title={`Previous audit: ${before}`}>
      {better ? "↓" : "↑"} {Math.abs(before - now)} since last audit
    </span>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn-ghost px-2 py-0.5 text-xs"
      onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>
      {done ? "Copied" : "Copy"}
    </button>
  );
}

export function SiteIssueCard({ issue, editable, defaultOpen = false }: { issue: SiteIssue; editable: boolean; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const [status, setStatus] = useState<FixStatus>(issue.status);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const sev = SEVERITY[issue.severity];
  const closed = status === "done" || status === "ignored";
  const cameBack = issue.active && issue.reopened_at && status === "open";
  const hasPages = issue.items.some((i) => i.detail || i.sources?.length) || issue.items.length > 1;

  function change(next: FixStatus) {
    const prev = status;
    setStatus(next);
    setError("");
    start(async () => {
      const r = await setSiteIssueStatus(issue.client_id, issue.id, next);
      if (r.error) {
        setStatus(prev);
        setError(r.error);
      }
    });
  }

  return (
    <article className={`card overflow-hidden ${closed ? "opacity-75" : ""}`}>
      <div className="space-y-3 p-5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium ${sev.cls}`}>
            {issue.severity !== "critical" && <span className={`size-1.5 rounded-full ${sev.dot}`} />}{sev.label}
          </span>
          <span className="text-ink-2">{CATEGORY[issue.category] ?? issue.category}</span>
          {issue.summary && <span className="text-muted">· {issue.summary}</span>}
          {issue.active && <Trend before={issue.affected_before} now={issue.affected} />}
          {cameBack && <span className="rounded-full bg-critical-wash px-2 py-0.5 font-medium text-critical-ink">Came back {day(issue.reopened_at)}</span>}
          {!issue.active && <span className="rounded-full bg-good-wash px-2 py-0.5 font-medium text-good-ink">✓ Fixed · verified {day(issue.resolved_at)}</span>}
        </div>

        <div>
          <h3 className={`text-base font-semibold leading-snug ${status === "done" && !issue.active ? "line-through decoration-muted" : ""}`}>{issue.title}</h3>
          <p className="mt-1 text-sm text-ink-2">{issue.why}</p>
        </div>

        <div className="rounded-lg border border-accent/20 bg-accent/5 px-3.5 py-2.5">
          <p className="eyebrow mb-0.5 text-accent">How to fix</p>
          <p className="text-sm text-ink">{issue.fix}</p>
          {issue.snippet && (
            <div className="mt-2 overflow-hidden rounded-md border border-line bg-surface">
              <div className="flex items-center justify-between border-b border-line px-2.5 py-1 text-xs text-muted">
                <span>Example</span><CopyButton text={issue.snippet} />
              </div>
              <pre className="overflow-x-auto px-3 py-2 font-mono text-xs leading-relaxed text-ink"><code>{issue.snippet}</code></pre>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          {issue.items.length > 0 ? (
            <button onClick={() => setOpen(!open)} aria-expanded={open} className="text-sm font-medium text-accent hover:underline">
              {open ? "Hide" : "Show"} {hasPages ? `affected URLs (${issue.affected > issue.items.length ? `first ${issue.items.length} of ${issue.affected}` : issue.items.length})` : "details"}
            </button>
          ) : <span />}
          <div className="flex items-center gap-2">
            <span className="hidden text-xs text-muted sm:inline">
              Found {day(issue.first_seen_at)}{issue.status_changed_at && status !== "open" ? ` · ${STATUS[status].toLowerCase()} ${day(issue.status_changed_at)}` : ""}
            </span>
            {editable ? (
              <div role="radiogroup" aria-label="Status" className="flex rounded-lg border border-line bg-surface-2 p-0.5 text-xs">
                {ORDER.map((s) => (
                  <button key={s} role="radio" aria-checked={status === s} disabled={pending} onClick={() => status !== s && change(s)}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors ${status === s ? (s === "done" ? "bg-good text-white" : "bg-surface text-ink shadow-card") : "text-muted hover:text-ink"}`}>
                    {s === "ignored" ? "Ignore" : STATUS[s]}
                  </button>
                ))}
              </div>
            ) : (
              <span className="chip">{STATUS[status]}</span>
            )}
          </div>
        </div>
        {status === "done" && issue.active && (
          <p className="text-xs text-muted">The next audit checks this. If it still finds the problem, the issue reopens.</p>
        )}
        {error && <p className="text-sm text-critical-ink">{error}</p>}
      </div>

      {open && issue.items.length > 0 && (
        <div className="max-h-96 overflow-auto border-t border-line bg-surface-2/40">
          <table className="w-full min-w-140 text-sm">
            <thead>
              <tr><th className="th">URL</th><th className="th">Detail</th>{issue.items.some((i) => i.sources?.length) && <th className="th">Linked from</th>}</tr>
            </thead>
            <tbody>
              {issue.items.map((it, i) => (
                <tr key={`${it.url}-${i}`}>
                  <td className="td max-w-xs">
                    <a href={it.url} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-accent hover:underline" title={it.url}>{path(it.url)}</a>
                  </td>
                  <td className="td text-ink-2">{it.detail}</td>
                  {issue.items.some((x) => x.sources?.length) && (
                    <td className="td text-xs text-ink-2">
                      {(it.sources ?? []).map((s) => <div key={s} className="break-all">{path(s)}</div>)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </article>
  );
}
