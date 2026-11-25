import type { Metadata } from "next";
import { requireClient } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { parseFilters, rpcArgs, selectedApps } from "@/lib/filters";
import { REAL_VIEW_ENABLED } from "@/lib/features";
import { sourceOf, type CompetitorSov, type Fix, type MatrixCell, type MetricsRow } from "@/lib/types";
import { FiltersBar } from "@/components/dashboard/filters-bar";
import { StatTiles } from "@/components/dashboard/stat-tiles";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { ByAppBars, CompetitorBars } from "@/components/dashboard/bars";
import { GeoMatrix } from "@/components/dashboard/geo-matrix";
import { TopFixes } from "@/components/fixes/top-fixes";
import { Panel } from "@/components/ui/panel";

export const metadata: Metadata = { title: "Overview" };

export default async function OverviewPage(props: PageProps<"/c/[clientId]">) {
  const { clientId } = await props.params;
  const { client } = await requireClient(clientId);
  const sp = await props.searchParams;
  const supabase = await createClient();
  const { data: appRows } = await supabase.from("daily_metrics").select("ai_app").eq("client_id", client.id);
  const allApps = [...new Set((appRows ?? []).map((r) => r.ai_app as string))].sort();
  // Real user view is on hold: only API engines are shown until it's switched back on.
  const apps = REAL_VIEW_ENABLED ? allApps : allApps.filter((a) => sourceOf(a) === "api");
  const hasObserved = apps.some((a) => sourceOf(a) === "observed");
  const defaultSource = !REAL_VIEW_ENABLED ? "api" : hasObserved ? "observed" : "all";
  const filters = parseFilters({ ...sp, source: REAL_VIEW_ENABLED ? (sp.source ?? defaultSource) : "api" });
  const args = rpcArgs(client.id, filters);

  const [total, trend, byApp, comps, matrix, topicRows, fixRows] = await Promise.all([
    supabase.rpc("geo_metrics", { ...args, p_group: "total" }),
    supabase.rpc("geo_metrics", { ...args, p_group: "day" }),
    supabase.rpc("geo_metrics", { ...args, p_group: "app" }),
    supabase.rpc("geo_competitor_sov", args),
    supabase.rpc("geo_matrix", args),
    supabase.from("questions").select("topic").eq("client_id", client.id).not("topic", "is", null),
    supabase.from("fixes").select("*").eq("client_id", client.id).eq("status", "open").eq("active", true)
      .order("score", { ascending: false }).limit(20),
  ]);
  const impactRank = { high: 0, medium: 1, low: 2 } as const;
  const topFixes = ((fixRows.data ?? []) as Fix[])
    .sort((a, b) => impactRank[a.impact] - impactRank[b.impact] || b.score - a.score);

  const error = [total, trend, byApp, comps, matrix].find((r) => r.error)?.error;
  const totalRow = ((total.data ?? []) as MetricsRow[])[0] ?? null;
  const topics = [...new Set((topicRows.data ?? []).map((r) => r.topic as string))].sort();
  const chosen = selectedApps(filters);
  const matrixApps = chosen ? apps.filter((a) => chosen.includes(a)) : apps;

  return (
    <div className="space-y-5">
      <FiltersBar apps={apps} topics={topics} defaultSource={defaultSource} />
      {REAL_VIEW_ENABLED && !hasObserved && (
        <p className="rounded-lg bg-warn-wash px-4 py-2.5 text-sm text-warn-ink">
          These numbers come from the AI vendors&apos; developer APIs, which don&apos;t always match what people see in
          the apps. Turn on the real ChatGPT view in Settings to track what people actually see.
        </p>
      )}
      {error && (
        <p className="rounded-lg bg-critical-wash px-4 py-2.5 text-sm text-critical-ink">
          Couldn&apos;t load all metrics: {error.message}
        </p>
      )}
      {totalRow?.estimated && (
        <p className="rounded-lg bg-warn-wash px-4 py-2.5 text-sm text-warn-ink">
          This period includes imported sheet history, which only recorded links: there, “named” means the AI
          cited your site.
        </p>
      )}

      <StatTiles total={totalRow} />

      {!fixRows.error && <TopFixes fixes={topFixes} clientId={client.id} />}

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel title="Visibility over time" description="Daily score, mention rate and share of voice (0–100)" className="lg:col-span-2">
          <TrendChart rows={(trend.data ?? []) as MetricsRow[]} />
        </Panel>
        <Panel title="By AI app" description="How each engine treats you">
          <ByAppBars rows={(byApp.data ?? []) as MetricsRow[]} />
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel title="Questions × AI apps" description="Latest answer per question — click a cell to read it" className="lg:col-span-2" flush>
          <GeoMatrix cells={(matrix.data ?? []) as MatrixCell[]} apps={matrixApps} clientId={client.id} />
        </Panel>
        <Panel title="Share of voice" description="You vs. the competitors AI names">
          <CompetitorBars you={totalRow?.share_of_voice ?? null} yourName={client.brand || client.name}
            rows={(comps.data ?? []) as CompetitorSov[]} />
        </Panel>
      </div>
    </div>
  );
}
