import Link from "next/link";
import type { Fix } from "@/lib/types";

/** The proof behind a fix, shaped per kind. Every link to an answer opens the
 *  Answers page on it, so a person can read exactly what the AI said. */

function Chips({ items, tone = "neutral" }: { items: { label: string; count?: number }[]; tone?: "neutral" | "comp" }) {
  if (!items.length) return <p className="text-sm text-muted">None.</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((i) => (
        <span key={i.label} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${tone === "comp" ? "border-series-2/30 bg-series-2/10 text-ink" : "border-line bg-surface-2 text-ink-2"}`}>
          {i.label}
          {i.count !== undefined && <span className="tabular-nums text-muted">×{i.count}</span>}
        </span>
      ))}
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="eyebrow">{title}</p>
      {children}
    </div>
  );
}

function Questions({ base, items }: { base: string; items: { id: number; text: string }[] }) {
  return (
    <ul className="space-y-1">
      {items.map((q) => (
        <li key={q.id}>
          <Link href={`${base}/answers?question=${q.id}`} className="group flex items-start gap-2 rounded-md px-2 py-1 text-sm hover:bg-surface-2">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted" />
            <span className="text-ink-2 group-hover:text-ink">{q.text}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function host(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}
function path(url: string) {
  try { const u = new URL(url); return (u.pathname + u.search).replace(/\/$/, "") || "/"; } catch { return ""; }
}

export function Evidence({ fix, base }: { fix: Fix; base: string }) {
  const e = fix.evidence ?? {};
  const answers = (e.answer_ids ?? []).slice(0, 6);
  const answerLinks = answers.length > 0 && (
    <Block title="Read the answers">
      <div className="flex flex-wrap gap-1.5">
        {answers.map((id, i) => (
          <Link key={id} href={`${base}/answers?answer=${id}`} className="rounded-md border border-line px-2 py-0.5 text-xs text-ink-2 hover:border-accent hover:text-accent">
            Answer {i + 1}
          </Link>
        ))}
      </div>
    </Block>
  );

  if (fix.kind === "citation_gap") {
    return (
      <div className="grid gap-5 md:grid-cols-2">
        <Block title="Pages the AI cited">
          <ul className="space-y-1.5">
            {(e.urls ?? []).map((u) => (
              <li key={u.url}>
                <a href={u.url} target="_blank" rel="noopener noreferrer nofollow" className="group flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm hover:bg-surface-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium group-hover:text-accent">{u.title || path(u.url)}</span>
                    <span className="block truncate text-xs text-muted">{host(u.url)}{path(u.url)}</span>
                  </span>
                  <span className="shrink-0 rounded-full bg-surface-2 px-2 text-xs tabular-nums text-ink-2">×{u.count}</span>
                </a>
              </li>
            ))}
          </ul>
        </Block>
        <div className="space-y-5">
          <Block title="Named there instead of you">
            <Chips tone="comp" items={(e.competitors ?? []).map((c) => ({ label: c.name, count: c.count }))} />
          </Block>
          <Block title="Engines">
            <Chips items={(e.engines ?? []).map((x) => ({ label: x.label, count: x.count }))} />
          </Block>
          {answerLinks}
        </div>
        {!!e.questions?.length && (
          <div className="md:col-span-2"><Block title="Questions affected"><Questions base={base} items={e.questions} /></Block></div>
        )}
      </div>
    );
  }

  if (fix.kind === "content_gap") {
    return (
      <div className="grid gap-5 md:grid-cols-2">
        <div className="space-y-5">
          <Block title="Named instead of you">
            <Chips tone="comp" items={(e.competitors ?? []).map((c) => ({ label: c.name, count: c.count }))} />
          </Block>
          <Block title="Engines">
            <Chips items={(e.engines ?? []).map((x) => ({ label: x.label, count: x.count }))} />
          </Block>
        </div>
        <div className="space-y-5">
          <Block title="Sites the AI used to answer">
            <Chips items={(e.cited_domains ?? []).map((d) => ({ label: d.domain, count: d.count }))} />
          </Block>
          {answerLinks}
        </div>
      </div>
    );
  }

  if (fix.kind === "losing_ground") {
    const before = Math.round((e.rate_before ?? 0) * 100);
    const now = Math.round((e.rate_now ?? 0) * 100);
    return (
      <div className="grid gap-5 md:grid-cols-2">
        <Block title={`Mention rate on ${e.engine?.label ?? "this engine"}`}>
          <div className="space-y-2.5">
            {[{ label: "Week before", v: before, n: e.answers_before, cls: "bg-series-muted" }, { label: "This week", v: now, n: e.answers_now, cls: "bg-critical" }].map((r) => (
              <div key={r.label}>
                <div className="mb-1 flex justify-between text-xs"><span className="text-ink-2">{r.label}</span><span className="font-semibold tabular-nums">{r.v}% <span className="font-normal text-muted">of {r.n} answers</span></span></div>
                <div className="h-2.5 overflow-hidden rounded-full bg-surface-2"><div className={`h-full rounded-full ${r.cls}`} style={{ width: `${Math.max(2, r.v)}%` }} /></div>
              </div>
            ))}
          </div>
        </Block>
        <div className="space-y-5">
          <Block title="Competitors gaining">
            <Chips tone="comp" items={(e.competitors_gaining ?? []).map((c) => ({ label: `${c.name} +${c.change}` }))} />
          </Block>
        </div>
        {!!e.questions_lost?.length && (
          <div className="md:col-span-2"><Block title="Questions you dropped out of"><Questions base={base} items={e.questions_lost} /></Block></div>
        )}
      </div>
    );
  }

  // crawler_blocked
  const blocked = new Set((e.bots ?? []).map((b) => b.bot.toLowerCase()));
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <Block title="Crawlers blocked">
        <ul className="space-y-1.5">
          {(e.bots ?? []).map((b) => (
            <li key={b.bot} className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-sm">
              <code className="font-mono text-xs">{b.bot}</code>
              <span className="text-xs text-ink-2">{b.what}</span>
            </li>
          ))}
        </ul>
      </Block>
      <Block title="Your robots.txt">
        <pre className="max-h-64 overflow-auto rounded-lg border border-line bg-surface-2 p-3 font-mono text-xs leading-relaxed">
          {(e.robots_lines ?? []).map((ln, i) => {
            const hot = /^\s*disallow:\s*\/\s*$/i.test(ln) || [...blocked].some((b) => ln.toLowerCase().includes(b));
            return <div key={i} className={hot ? "rounded bg-critical-wash px-1 text-critical-ink" : "px-1"}>{ln}</div>;
          })}
        </pre>
        {e.robots_url && <a href={e.robots_url} target="_blank" rel="noopener noreferrer" className="text-xs text-accent hover:underline">Open {e.robots_url}</a>}
      </Block>
    </div>
  );
}
