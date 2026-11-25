"use client";

import { useEffect, useState } from "react";
import { AnswerText } from "./answer-text";
import { CheckIcon, ClockIcon, CopyIcon, DownloadIcon, LinkIcon, Spinner, XIcon } from "./icons";
import { KindBadge } from "./kind-badge";
import type { CellState, LiveEngine, LiveResult } from "./types";

type Tab = "answer" | "brands" | "sources";

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return <span className="tabular-nums">{Math.max(0, Math.round((now - since) / 1000))} s</span>;
}

export function verdict(r: LiveResult) {
  const you = r.entities.find((e) => e.type === "you");
  if (r.error) return { tone: "bad" as const, text: "Failed" };
  if (!you) return { tone: "neutral" as const, text: "Answered" };
  if (you.mentioned) return { tone: "good" as const, text: you.position ? `Named #${you.position}` : "Named" };
  if (you.cited) return { tone: "warn" as const, text: "Cited, not named" };
  return { tone: "bad" as const, text: "Not named" };
}

const TONE = {
  good: "bg-good-wash text-good-ink",
  bad: "bg-critical-wash text-critical-ink",
  warn: "bg-warn-wash text-ink",
  neutral: "bg-surface-2 text-ink-2",
};

function Favicon({ domain }: { domain: string }) {
  // A letter tile instead of fetching favicons from a third party: keeps the
  // looked-up domains private.
  const letter = (domain.replace(/^www\./, "")[0] ?? "?").toUpperCase();
  let hue = 0;
  for (const ch of domain) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span
      aria-hidden
      className="grid size-7 shrink-0 place-items-center rounded-md text-xs font-semibold text-white"
      style={{ background: `hsl(${hue} 45% 45%)` }}
    >
      {letter}
    </span>
  );
}

export function ResultCard({ engine, cell, prompt }: { engine: LiveEngine; cell: CellState; prompt: string }) {
  const [tab, setTab] = useState<Tab>("answer");
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const header = (
    <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">{engine.label.split(" · ")[0]}</h3>
          <KindBadge kind={engine.kind} label={engine.kind_label} />
        </div>
        {cell.status === "done" && cell.result.model && (
          <p className="mt-0.5 truncate text-xs text-muted">{cell.result.model}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5 text-xs text-ink-2">
        <ClockIcon className="size-3.5" />
        {cell.status === "running" ? <Elapsed since={cell.startedAt} /> : cell.status === "done" ? `${cell.result.duration_s} s` : "–"}
      </div>
    </div>
  );

  if (cell.status === "running") {
    return (
      <article className="card overflow-hidden">
        {header}
        <div className="space-y-3 p-4" aria-live="polite">
          <p className="flex items-center gap-2 text-sm text-ink-2">
            <Spinner /> {engine.kind === "browser" ? "Typing the question in the real app and waiting for the full answer…" : "Waiting for the answer…"}
          </p>
          {[92, 100, 76, 88, 54].map((w, i) => (
            <div key={i} className="h-3 animate-pulse rounded bg-surface-2" style={{ width: `${w}%` }} />
          ))}
        </div>
      </article>
    );
  }

  const error = cell.status === "failed" ? cell.error : cell.result.error;
  if (error) {
    return (
      <article className="card overflow-hidden">
        {header}
        <div className="m-4 flex gap-2 rounded-lg bg-critical-wash p-3 text-sm text-critical-ink">
          <XIcon className="mt-0.5 size-4 shrink-0" />
          <p className="break-words">{error}</p>
        </div>
      </article>
    );
  }

  const r = (cell as { status: "done"; result: LiveResult }).result;
  const v = verdict(r);
  const mentionedComps = r.entities.filter((e) => e.type === "competitor" && e.mentioned);
  const ranked = [...r.entities].sort((a, b) =>
    (a.position ?? 999) - (b.position ?? 999) || Number(b.cited) - Number(a.cited));
  const own = (d: string) => !!r.client_domain && (d === r.client_domain || d.endsWith(`.${r.client_domain}`));

  async function copy() {
    try {
      await navigator.clipboard.writeText(r.answer_text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked */ }
  }
  function download() {
    const blob = new Blob([JSON.stringify({ prompt, ...r }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `live-check-${r.engine}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "answer", label: "Answer" },
    { id: "brands", label: "Brands", count: r.entities.filter((e) => e.mentioned).length },
    { id: "sources", label: "Sources", count: r.citations.length },
  ];

  return (
    <article className="card flex flex-col overflow-hidden">
      {header}

      <div className="grid grid-cols-3 divide-x divide-line border-b border-line text-center">
        <div className="px-2 py-3">
          <span className={`inline-flex rounded-full px-2.5 py-1 text-sm font-semibold ${TONE[v.tone]}`}>{v.text}</span>
          <p className="mt-1 text-xs text-muted">Your brand</p>
        </div>
        <div className="px-2 py-3">
          <p className="text-xl font-semibold tabular-nums">{mentionedComps.length}</p>
          <p className="text-xs text-muted">Competitors named</p>
        </div>
        <div className="px-2 py-3">
          <p className="text-xl font-semibold tabular-nums">{r.citations.length}</p>
          <p className="text-xs text-muted">{r.grounded ? "Sources cited" : "No web search"}</p>
        </div>
      </div>

      <div role="tablist" aria-label={`${engine.label} result`} className="flex gap-1 border-b border-line px-3 pt-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t.id ? "border-accent font-medium text-ink" : "border-transparent text-ink-2 hover:text-ink"}`}
          >
            {t.label}
            {t.count !== undefined && <span className="ml-1.5 rounded-full bg-surface-2 px-1.5 text-xs tabular-nums text-ink-2">{t.count}</span>}
          </button>
        ))}
      </div>

      <div className="flex-1 p-4" role="tabpanel">
        {tab === "answer" && (
          <div>
            <div className={`relative ${expanded ? "" : "max-h-96 overflow-hidden"}`}>
              <AnswerText text={r.answer_text} entities={r.entities} />
              {!expanded && r.answer_text.length > 900 && (
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-linear-to-t from-surface to-transparent" />
              )}
            </div>
            {r.answer_text.length > 900 && (
              <button onClick={() => setExpanded(!expanded)} className="mt-2 text-sm font-medium text-accent hover:underline">
                {expanded ? "Show less" : "Show full answer"}
              </button>
            )}
            {r.entities.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-3 text-xs text-ink-2">
                <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-accent/40" /> Your brand</span>
                <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-series-2/40" /> Competitor</span>
              </div>
            )}
          </div>
        )}

        {tab === "brands" && (
          ranked.length === 0 ? (
            <p className="text-sm text-muted">This client has no brand or competitors set up yet.</p>
          ) : (
            <ol className="space-y-1.5">
              {ranked.map((e) => (
                <li
                  key={`${e.type}-${e.name}`}
                  className={`flex items-center gap-3 rounded-lg border px-3 py-2 text-sm ${e.type === "you" ? "border-accent/40 bg-accent/5" : "border-line"} ${e.mentioned || e.cited ? "" : "opacity-55"}`}
                >
                  <span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums ${e.position ? (e.type === "you" ? "bg-accent text-accent-ink" : "bg-surface-2 text-ink") : "border border-dashed border-line text-muted"}`}>
                    {e.position ?? "–"}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium">{e.name}</span>
                  {e.type === "you" && <span className="chip border-accent/40 text-accent">You</span>}
                  <span className={`flex items-center gap-1 text-xs ${e.cited ? "text-good-ink" : "text-muted"}`}>
                    {e.cited ? <CheckIcon className="size-3.5" /> : null}{e.cited ? "Site cited" : e.mentioned ? "Named only" : "Not named"}
                  </span>
                </li>
              ))}
            </ol>
          )
        )}

        {tab === "sources" && (
          r.citations.length === 0 ? (
            <p className="text-sm text-muted">No sources — this answer came from the model&apos;s own knowledge.</p>
          ) : (
            <ol className="space-y-1.5">
              {r.citations.map((c) => (
                <li key={c.url}>
                  <a
                    href={c.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className={`group flex items-center gap-3 rounded-lg border px-3 py-2 text-sm hover:bg-surface-2 ${own(c.domain) ? "border-good/50 bg-good-wash/40" : "border-line"}`}
                  >
                    <span className="w-5 text-right text-xs tabular-nums text-muted">{c.position}</span>
                    <Favicon domain={c.domain} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{c.title || c.domain}</span>
                      <span className="block truncate text-xs text-muted">{c.domain}</span>
                    </span>
                    {own(c.domain) && <span className="chip border-good/50 text-good-ink">Your site</span>}
                    <LinkIcon className="size-3.5 shrink-0 text-muted group-hover:text-ink" />
                  </a>
                </li>
              ))}
            </ol>
          )
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-line px-4 py-2.5">
        <button onClick={copy} className="btn">
          {copied ? <CheckIcon /> : <CopyIcon />} {copied ? "Copied" : "Copy answer"}
        </button>
        <button onClick={download} className="btn"><DownloadIcon /> JSON</button>
      </div>
    </article>
  );
}
