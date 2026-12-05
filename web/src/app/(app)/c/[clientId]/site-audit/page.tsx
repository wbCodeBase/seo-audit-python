import type { Metadata } from "next";
import Link from "next/link";
import { requireClient } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { dateTime } from "@/lib/format";
import type { FixStatus, SiteAudit, SiteAuditPage, SiteCategory, SiteIssue, SiteSeverity } from "@/lib/types";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/empty-state";
import { RunAudit } from "@/components/site-audit/run-audit";
import { SiteIssueCard } from "@/components/site-audit/issue-card";
import { ScoreTrend } from "@/components/site-audit/score-trend";
import { CATEGORIES, CATEGORY, SEVERITIES, SEVERITY, scoreStroke, scoreTone } from "@/components/site-audit/meta";

export const metadata: Metadata = { title: "Site audit" };

const TABS: { id: FixStatus | "fixed" | "all"; label: string }[] = [
  { id: "open", label: "To do" },
  { id: "in_progress", label: "In progress" },
  { id: "fixed", label: "Fixed" },
  { id: "ignored", label: "Ignored" },
  { id: "all", label: "All" },
];
const FREQ: Record<string, string> = { weekly: "every week", monthly: "every month", off: "only when someone presses Run audit" };
const AUDIT_COLS = "id, client_id, trigger, status, start_url, max_pages, pages_crawled, score, scores, counts, stats, error, started_at, finished_at";

/** A "running" audit older than the engine's 15-minute stale limit is dead. */
function startedRecently(iso: string) {
  return Date.now() - new Date(iso).getTime() < 15 * 60_000;
}

function ScoreRing({ value }: { value: number | null }) {
  const r = 34, c = 2 * Math.PI * r, v = value ?? 0;
  return (
    <svg viewBox="0 0 80 80" className="size-24 shrink-0" role="img" aria-label={`Health score ${value ?? "unknown"} out of 100`}>
      <circle cx="40" cy="40" r={r} fill="none" stroke="var(--line)" strokeWidth="7" />
      <circle cx="40" cy="40" r={r} fill="none" stroke={scoreStroke(value)} strokeWidth="7" strokeLinecap="round"
        strokeDasharray={`${(v / 100) * c} ${c}`} transform="rotate(-90 40 40)" />
      <text x="40" y="45" textAnchor="middle" className="fill-ink text-[20px] font-semibold tabular-nums">{value ?? "–"}</text>
    </svg>
  );
}

function Delta({ now, before }: { now?: number; before?: number }) {
  if (now == null || before == null || now === before) return null;
  const up = now > before;
  return <span className={`text-xs font-medium ${up ? "text-good-ink" : "text-critical-ink"}`}>{up ? "▲" : "▼"} {Math.abs(now - before)}</span>;
}

export default async function SiteAuditPage(props: PageProps<"/c/[clientId]/site-audit">) {
  const { clientId } = await props.params;
  const { viewer, client, editable, manageable } = await requireClient(clientId);
  const sp = await props.searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const tab = TABS.find((t) => t.id === one(sp.status))?.id ?? "open";
  const sevParam = one(sp.severity);
  const sevFilter = sevParam && sevParam in SEVERITY ? (sevParam as SiteSeverity) : null;
  const catParam = one(sp.category);
  const catFilter = catParam && catParam in CATEGORY ? (catParam as SiteCategory) : null;

  const supabase = await createClient();
  const { data: settings, error: setupError } = await supabase.from("clients")
    .select("site_audit_enabled, site_audit_max_pages, site_audit_frequency").eq("id", client.id).maybeSingle();
  const base = `/c/${client.id}`;

  if (setupError || !settings?.site_audit_enabled) {
    return (
      <div className="space-y-5">
        <PageHeader title="Site audit" description="Technical and SEO health of the website, tracked over time, with how to fix each issue." />
        <div className="card p-6 text-sm">
          {setupError ? (
            <>
              <p className="font-medium">Site audit isn&apos;t set up yet.</p>
              <p className="mt-1 text-ink-2">Run the database update on the server: <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs">alembic upgrade head</code>.</p>
            </>
          ) : (
            <>
              <p className="font-medium">Site audit is turned off for {client.name}.</p>
              <p className="mt-1 text-ink-2">
                {viewer.role === "admin"
                  ? <>Turn it on in <Link href={`${base}/settings`} className="text-accent hover:underline">Settings → Site audit</Link>.</>
                  : "Ask your account manager to enable it."}
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  const [{ data: auditRows }, { data: issueRows }] = await Promise.all([
    supabase.from("site_audits").select(AUDIT_COLS).eq("client_id", client.id).order("started_at", { ascending: false }).limit(30),
    supabase.from("site_issues").select("*").eq("client_id", client.id),
  ]);
  const audits = (auditRows ?? []) as SiteAudit[];
  const done = audits.filter((a) => a.status === "done");
  const latest = done[0];
  const previous = done[1];
  const running = audits.some((a) => a.status === "running" && startedRecently(a.started_at));
  const lastFailed = audits[0]?.status === "failed" ? audits[0] : null;
  const { data: pageRow } = latest
    ? await supabase.from("site_audits").select("pages").eq("id", latest.id).maybeSingle()
    : { data: null };
  const pages = ((pageRow?.pages ?? []) as SiteAuditPage[]);

  const issues = ((issueRows ?? []) as SiteIssue[]).sort((a, b) =>
    Number(b.active) - Number(a.active) || SEVERITY[a.severity].rank - SEVERITY[b.severity].rank || b.affected - a.affected);
  const inTab = (i: SiteIssue) =>
    tab === "all" ? true
      : tab === "fixed" ? !i.active
      : tab === "ignored" ? i.status === "ignored"
      : i.active && i.status === tab;
  const count = (t: (typeof TABS)[number]["id"]) => issues.filter((i) => {
    if (t === "all") return true;
    if (t === "fixed") return !i.active;
    if (t === "ignored") return i.status === "ignored";
    return i.active && i.status === t;
  }).length;
  const shown = issues.filter((i) => inTab(i) && (!sevFilter || i.severity === sevFilter) && (!catFilter || i.category === catFilter));
  const openNow = issues.filter((i) => i.active && i.status !== "ignored");
  const bySev = Object.fromEntries(SEVERITIES.map((s) => [s, openNow.filter((i) => i.severity === s).length])) as Record<SiteSeverity, number>;

  const href = (patch: Record<string, string | null>) => {
    const q = new URLSearchParams();
    const cur = { status: tab === "open" ? null : tab, severity: sevFilter, category: catFilter, ...patch };
    for (const [k, v] of Object.entries(cur)) if (v) q.set(k, v);
    const s = q.toString();
    return `${base}/site-audit${s ? `?${s}` : ""}`;
  };

  const trend = [...done].reverse().map((a) => ({
    date: a.started_at, score: a.score ?? 0, pages: a.pages_crawled,
    issues: Object.values(a.counts ?? {}).reduce((n, v) => n + (v ?? 0), 0),
  }));
  const stats = latest?.stats ?? {};

  return (
    <div className="space-y-6">
      <PageHeader
        title="Site audit"
        description={<>Technical and SEO health of {client.domain}: up to {settings.site_audit_max_pages} pages, audited {FREQ[settings.site_audit_frequency] ?? "weekly"}.
          {latest ? ` Last audit ${dateTime(latest.started_at)}.` : ""}</>}
        actions={manageable ? <RunAudit clientId={client.id} maxPages={settings.site_audit_max_pages} running={running} /> : undefined}
      />

      {lastFailed && (
        <div className="card border-critical/30 bg-critical-wash/40 p-4 text-sm">
          <p className="font-medium text-critical-ink">The last audit ({dateTime(lastFailed.started_at)}) didn&apos;t finish.</p>
          <p className="mt-0.5 text-ink-2">{lastFailed.error ?? "Unknown error."}</p>
        </div>
      )}

      {!latest ? (
        <div className="card">
          <EmptyState title={running ? "First audit running…" : "No audit yet"} icon="⌕">
            {manageable
              ? "Press Run audit to crawl the site. It takes 1–4 minutes; after that, scheduled audits keep it up to date."
              : "The first audit hasn't run yet. It will appear here once it does."}
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div className="card flex items-center gap-5 p-5">
              <ScoreRing value={latest.score} />
              <div className="min-w-0 space-y-1">
                <p className="eyebrow">Health score</p>
                <p className="text-sm text-ink-2">
                  <Delta now={latest.score ?? undefined} before={previous?.score ?? undefined} /> {previous ? "vs previous audit" : "first audit"}
                </p>
                <p className="text-xs text-muted">
                  {latest.pages_crawled} pages · {stats.checks_passed ?? 0} of {stats.checks_run ?? 0} checks passed
                  {stats.timed_out ? ` · ran out of time after ${latest.pages_crawled} pages` : stats.truncated ? ` · stopped at ${latest.max_pages} pages` : ""}
                </p>
                {stats.pagespeed && <p className="text-xs text-muted">Mobile PageSpeed {stats.pagespeed.score}/100</p>}
              </div>
            </div>
            <div className="card grid grid-cols-2 gap-x-5 gap-y-3 p-5 sm:grid-cols-4">
              {CATEGORIES.filter((c) => latest.scores?.[c] != null).map((c) => (
                <Link key={c} href={href({ category: catFilter === c ? null : c, status: "all" })}
                  className={`rounded-lg p-1.5 -m-1.5 hover:bg-surface-2 ${catFilter === c ? "bg-surface-2" : ""}`}>
                  <p className="truncate text-xs text-ink-2" title={CATEGORY[c]}>{CATEGORY[c]}</p>
                  <p className="mt-0.5 flex items-baseline gap-1.5">
                    <span className={`text-xl font-semibold tabular-nums ${scoreTone(latest.scores[c])}`}>{latest.scores[c]}</span>
                    <Delta now={latest.scores[c]} before={previous?.scores?.[c]} />
                  </p>
                </Link>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {SEVERITIES.map((s) => (
              <Link key={s} href={href({ severity: sevFilter === s ? null : s, status: null })}
                className={`card flex items-center gap-3 p-4 hover:shadow-md ${sevFilter === s ? "ring-2 ring-accent/40" : ""}`}>
                <span className={`size-2.5 rounded-full ${SEVERITY[s].dot}`} aria-hidden />
                <span className="flex-1 text-sm text-ink-2">{SEVERITY[s].label}</span>
                <span className={`text-2xl font-semibold tabular-nums ${bySev[s] && s !== "low" ? (s === "medium" ? "text-warn-ink" : "text-critical-ink") : ""}`}>{bySev[s]}</span>
              </Link>
            ))}
          </div>

          {(stats.issues_new || stats.issues_resolved || stats.issues_reopened) ? (
            <p className="text-sm text-ink-2">
              Since the previous audit:{" "}
              {[stats.issues_resolved ? <span key="r" className="font-medium text-good-ink">{stats.issues_resolved} fixed</span> : null,
                stats.issues_new ? <span key="n" className="font-medium text-critical-ink">{stats.issues_new} new</span> : null,
                stats.issues_reopened ? <span key="o" className="font-medium text-critical-ink">{stats.issues_reopened} came back</span> : null]
                .filter(Boolean).flatMap((x, i) => (i ? [" · ", x] : [x]))}
            </p>
          ) : null}

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <nav aria-label="Status" className="flex flex-wrap gap-1 rounded-lg border border-line bg-surface p-1 text-sm shadow-card">
                {TABS.map((t) => (
                  <Link key={t.id} href={href({ status: t.id === "open" ? null : t.id })} aria-current={tab === t.id ? "page" : undefined}
                    className={`flex items-center gap-1.5 rounded-md px-3 py-1 ${tab === t.id ? "bg-surface-2 font-medium text-ink" : "text-ink-2 hover:text-ink"}`}>
                    {t.label}<span className="rounded-full bg-surface-2 px-1.5 text-xs tabular-nums text-muted">{count(t.id)}</span>
                  </Link>
                ))}
              </nav>
              {(sevFilter || catFilter) && (
                <Link href={href({ severity: null, category: null })} className="chip hover:text-ink">
                  {[sevFilter && SEVERITY[sevFilter].label, catFilter && CATEGORY[catFilter]].filter(Boolean).join(" · ")} ✕
                </Link>
              )}
            </div>
            {shown.length ? (
              shown.map((i, n) => <SiteIssueCard key={i.id} issue={i} editable={editable} defaultOpen={n === 0 && tab === "open"} />)
            ) : (
              <div className="card grid place-items-center gap-2 px-6 py-12 text-center">
                <span className="grid size-12 place-items-center rounded-full bg-good-wash text-xl text-good-ink">✓</span>
                <p className="font-medium">{tab === "open" && !sevFilter && !catFilter ? "Nothing to fix right now" : "Nothing here"}</p>
                <p className="max-w-md text-sm text-ink-2">No issues match this filter.</p>
              </div>
            )}
          </div>

          {trend.length >= 2 && (
            <Panel title="Health score over time" description={`${trend.length} audits`}>
              <ScoreTrend points={trend} />
            </Panel>
          )}

          <Panel title="Pages crawled" description={`Latest audit · ${pages.length} URLs${stats.sitemap_urls ? ` · ${stats.sitemap_urls} in sitemap` : ""}`} flush>
            <details>
              <summary className="cursor-pointer px-5 py-3 text-sm font-medium text-accent">Show pages</summary>
              <div className="max-h-128 overflow-auto">
                <table className="w-full min-w-190 text-sm">
                  <thead>
                    <tr><th className="th">URL</th><th className="th">Status</th><th className="th">Title</th>
                      <th className="th text-right">Words</th><th className="th text-right">Load</th><th className="th text-right">Issues</th></tr>
                  </thead>
                  <tbody>
                    {pages.map((p) => (
                      <tr key={p.url}>
                        <td className="td max-w-xs break-all">
                          <a href={p.url} target="_blank" rel="noopener noreferrer nofollow" className="text-accent hover:underline">{p.url.replace(/^https?:\/\/[^/]+/, "") || "/"}</a>
                          {p.depth === null && <span className="chip ml-1.5">sitemap only</span>}
                        </td>
                        <td className="td whitespace-nowrap">
                          <span className={`badge ${p.status === 200 ? "badge-good" : p.status >= 300 && p.status < 400 || p.redirect ? "badge-warn" : "badge-bad"}`}>
                            {p.redirect && p.status === 200 ? "redirect" : p.status || "error"}
                          </span>
                          {p.noindex && <span className="badge badge-neutral ml-1">noindex</span>}
                        </td>
                        <td className="td max-w-xs truncate text-ink-2" title={p.title}>{p.title || "—"}</td>
                        <td className="td text-right tabular-nums">{p.words ?? "—"}</td>
                        <td className="td text-right tabular-nums">{(p.ms / 1000).toFixed(1)} s</td>
                        <td className={`td text-right tabular-nums ${p.issues.length ? "font-medium" : "text-muted"}`} title={p.issues.join(", ")}>{p.issues.length}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </Panel>
        </>
      )}

      {audits.length > 0 && (
        <Panel title="Audit history" description="Last 30 audits" flush>
          <div className="overflow-x-auto">
            <table className="w-full min-w-160">
              <thead>
                <tr><th className="th">Started</th><th className="th">How</th><th className="th">Status</th>
                  <th className="th text-right">Score</th><th className="th text-right">Pages</th><th className="th text-right">Issues</th><th className="th text-right">Took</th></tr>
              </thead>
              <tbody>
                {audits.map((a) => {
                  const issuesN = Object.values(a.counts ?? {}).reduce((n, v) => n + (v ?? 0), 0);
                  const st = a.status === "done" ? "badge-good" : a.status === "failed" ? "badge-bad" : "badge-accent";
                  return (
                    <tr key={a.id}>
                      <td className="td whitespace-nowrap">{dateTime(a.started_at)}</td>
                      <td className="td">{a.trigger === "cron" ? "Scheduled" : "Run audit"}</td>
                      <td className="td"><span className={`badge ${st}`} title={a.error ?? undefined}>{a.status === "done" ? "Done" : a.status === "failed" ? "Failed" : "Running"}</span></td>
                      <td className={`td text-right font-medium tabular-nums ${scoreTone(a.score)}`}>{a.score ?? "—"}</td>
                      <td className="td text-right tabular-nums">{a.pages_crawled || "—"}</td>
                      <td className="td text-right tabular-nums">{a.status === "done" ? issuesN : "—"}</td>
                      <td className="td text-right tabular-nums text-muted">{a.stats?.duration_s ? `${Math.round(a.stats.duration_s)} s` : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
