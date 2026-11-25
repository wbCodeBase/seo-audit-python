import type { Metadata } from "next";
import Link from "next/link";
import { requireClient } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { Fix, FixKind, FixStatus } from "@/lib/types";
import { FixCard } from "@/components/fixes/fix-card";
import { Evidence } from "@/components/fixes/evidence";
import { RefreshFixes } from "@/components/fixes/refresh-button";
import { KIND } from "@/components/fixes/meta";

export const metadata: Metadata = { title: "What to fix" };

const TABS: { id: FixStatus | "all"; label: string }[] = [
  { id: "open", label: "To do" },
  { id: "in_progress", label: "In progress" },
  { id: "done", label: "Done" },
  { id: "ignored", label: "Ignored" },
  { id: "all", label: "All" },
];
const IMPACT_RANK = { high: 0, medium: 1, low: 2 } as const;

function Stat({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: "bad" | "good" }) {
  return (
    <div className="card p-4">
      <p className="eyebrow">{label}</p>
      <p className={`mt-1.5 text-2xl font-semibold tabular-nums tracking-tight ${tone === "bad" ? "text-critical-ink" : tone === "good" ? "text-good-ink" : ""}`}>{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-muted">{hint}</p>}
    </div>
  );
}

export default async function FixesPage(props: PageProps<"/c/[clientId]/fixes">) {
  const { clientId } = await props.params;
  const { client, editable, manageable } = await requireClient(clientId);
  const sp = await props.searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const tab = (TABS.find((t) => t.id === one(sp.status))?.id ?? "open") as FixStatus | "all";
  const kindParam = one(sp.kind);
  const kind = kindParam && kindParam in KIND ? (kindParam as FixKind) : null;

  const supabase = await createClient();
  const { data, error } = await supabase.from("fixes").select("*").eq("client_id", client.id);
  const all = ((data ?? []) as Fix[]).sort((a, b) =>
    Number(b.active) - Number(a.active) || IMPACT_RANK[a.impact] - IMPACT_RANK[b.impact] || b.score - a.score);

  const live = all.filter((f) => f.active);
  const todo = live.filter((f) => f.status === "open");
  const high = todo.filter((f) => f.impact === "high").length;
  const affected = todo.reduce((n, f) => n + (f.evidence?.answers_affected ?? 0), 0);
  const done = all.filter((f) => f.status === "done").length;
  const updated = all.reduce<string | null>((m, f) => (!m || f.last_seen_at > m ? f.last_seen_at : m), null);
  const count = (s: FixStatus | "all") => (s === "all" ? all.length : all.filter((f) => f.status === s).length);

  const shown = all.filter((f) => (tab === "all" || f.status === tab) && (!kind || f.kind === kind) && (tab !== "open" || f.active));
  const base = `/c/${client.id}`;
  const href = (s: string, k: string | null) => {
    const q = new URLSearchParams();
    if (s !== "open") q.set("status", s);
    if (k) q.set("kind", k);
    const str = q.toString();
    return `${base}/fixes${str ? `?${str}` : ""}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">What to fix</h2>
          <p className="mt-1 max-w-2xl text-sm text-ink-2">
            Actions that would get {client.brand || client.name} into more ChatGPT and Claude answers, ranked by impact.
            Built from the last 28 days of answers{updated ? ` · updated ${new Date(updated).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}.
          </p>
        </div>
        {manageable && <RefreshFixes clientId={client.id} />}
      </div>

      {error ? (
        <div className="card p-6 text-sm">
          <p className="font-medium">What to fix isn&apos;t set up yet.</p>
          <p className="mt-1 text-ink-2">Run the database update on the server: <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs">alembic upgrade head</code>, then press Refresh.</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="To do" value={todo.length} hint={high ? `${high} high impact` : "Nothing urgent"} tone={high ? "bad" : undefined} />
            <Stat label="Answers affected" value={affected} hint="by open items" />
            <Stat label="Done" value={done} hint="marked by your team" tone={done ? "good" : undefined} />
            <Stat label="Top opportunity" value={todo[0] ? KIND[todo[0].kind].label : "—"} hint={todo[0]?.title} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <nav aria-label="Status" className="flex flex-wrap gap-1 rounded-lg border border-line bg-surface p-1 text-sm shadow-card">
              {TABS.map((t) => (
                <Link key={t.id} href={href(t.id, kind)} aria-current={tab === t.id ? "page" : undefined}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1 ${tab === t.id ? "bg-surface-2 font-medium text-ink" : "text-ink-2 hover:text-ink"}`}>
                  {t.label}
                  <span className="rounded-full bg-surface-2 px-1.5 text-xs tabular-nums text-muted">{count(t.id)}</span>
                </Link>
              ))}
            </nav>
            <div className="flex flex-wrap gap-1.5 text-xs">
              <Link href={href(tab, null)} className={`rounded-full border px-3 py-1 ${!kind ? "border-accent bg-accent/10 text-accent" : "border-line text-ink-2 hover:text-ink"}`}>All types</Link>
              {(Object.keys(KIND) as FixKind[]).map((k) => (
                <Link key={k} href={href(tab, k)} className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 ${kind === k ? "border-accent bg-accent/10 text-accent" : "border-line text-ink-2 hover:text-ink"}`}>
                  {KIND[k].icon}{KIND[k].label}
                </Link>
              ))}
            </div>
          </div>

          {shown.length ? (
            <div className="space-y-3">
              {shown.map((f, i) => (
                <FixCard key={f.id} fix={f} rank={i + 1} editable={editable} evidence={<Evidence fix={f} base={base} />} />
              ))}
            </div>
          ) : (
            <div className="card grid place-items-center gap-2 px-6 py-14 text-center">
              <span className="grid size-12 place-items-center rounded-full bg-good-wash text-xl text-good-ink">✓</span>
              <p className="font-medium">{all.length ? "Nothing here" : "No actions yet"}</p>
              <p className="max-w-md text-sm text-ink-2">
                {all.length
                  ? "No items match this filter."
                  : "Fixes appear after audits have collected a few answers. They refresh every night; managers can press Refresh to build them now."}
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
