import type { Metadata } from "next";
import { requireAdmin, requireClient } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { dateTime } from "@/lib/format";
import { shiftDays, todayIST } from "@/lib/filters";
import { REAL_VIEW_ENABLED, VISIBLE_ENGINES } from "@/lib/features";
import { appLabel, SOURCE_LABEL } from "@/lib/types";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/empty-state";
import { updateClient, updateSiteAudit, updateTracking } from "./actions";

export const metadata: Metadata = { title: "Settings" };

type RunRow = { id: string; trigger: string; status: string; started_at: string; finished_at: string | null };

const STATUS: Record<string, { label: string; cls: string }> = {
  done: { label: "Done", cls: "badge-good" },
  partial: { label: "Partly done", cls: "badge-warn" },
  failed: { label: "Failed", cls: "badge-bad" },
  running: { label: "Running / unfinished", cls: "badge-accent" },
};
const label = (key: string) => (REAL_VIEW_ENABLED ? appLabel(key) : appLabel(key).replace(" · API", ""));

export default async function SettingsPage(props: PageProps<"/c/[clientId]/settings">) {
  const { clientId } = await props.params;
  await requireAdmin();
  const { client } = await requireClient(clientId);
  const supabase = await createClient();

  const since = shiftDays(todayIST(), -60);
  const [{ data: full }, { data: site, error: siteError }, { data: answers }] = await Promise.all([
    supabase.from("clients").select("aliases, engines, monthly_budget_usd").eq("id", client.id).maybeSingle(),
    supabase.from("clients").select("site_audit_enabled, site_audit_max_pages, site_audit_frequency").eq("id", client.id).maybeSingle(),
    supabase.from("answers").select("run_id, error, ai_app").eq("client_id", client.id)
      .gte("created_at", since).limit(5000),
  ]);

  // Group this client's answers by run; runs cover all clients, so count only ours.
  const perRun = new Map<string, { answers: number; errors: number; apps: Set<string> }>();
  for (const a of answers ?? []) {
    const r = perRun.get(a.run_id) ?? { answers: 0, errors: 0, apps: new Set<string>() };
    r.answers++;
    if (a.error) r.errors++;
    r.apps.add(a.ai_app);
    perRun.set(a.run_id, r);
  }
  const { data: runs } = perRun.size
    ? await supabase.from("runs").select("id, trigger, status, started_at, finished_at")
        .in("id", [...perRun.keys()]).order("started_at", { ascending: false }).limit(30)
    : { data: [] as RunRow[] };
  const enabled = (full?.engines as string[] | undefined) ?? [];
  const groups = REAL_VIEW_ENABLED ? (["observed", "api"] as const) : (["api"] as const);

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" description="Client details, which AI apps to track, the monthly budget and run history." />

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Client details" description="How we recognise this brand in AI answers">
          <ActionForm action={updateClient.bind(null, client.id)} className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="s-name">Name</label>
                <input id="s-name" name="name" required defaultValue={client.name} className="input" />
              </div>
              <div>
                <label className="label" htmlFor="s-domain">Domain</label>
                <input id="s-domain" name="domain" required defaultValue={client.domain} className="input" />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="s-brand">Brand name (as written in answers)</label>
              <input id="s-brand" name="brand" defaultValue={client.brand ?? ""} className="input" />
            </div>
            <div>
              <label className="label" htmlFor="s-aliases">Other names (comma-separated)</label>
              <input id="s-aliases" name="aliases" defaultValue={((full?.aliases as string[]) ?? []).join(", ")}
                className="input" placeholder="WhiteBunnie, White Bunnie Digital" />
              <p className="mt-1.5 text-xs text-muted">
                Other spellings or older names that should count as your brand. If this client also comes from the
                Google Sheet, its name must match the sheet&apos;s Project column.
              </p>
            </div>
            <div><button className="btn-primary">Save details</button></div>
          </ActionForm>
        </Panel>

        <Panel title="AI apps & budget" description="Where we ask this client's questions, and the monthly spending cap">
          <ActionForm action={updateTracking.bind(null, client.id)} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              {groups.map((src) => (
                <fieldset key={src} className="space-y-2 text-sm">
                  <legend className="label">{REAL_VIEW_ENABLED ? SOURCE_LABEL[src] : "AI apps"}</legend>
                  {VISIBLE_ENGINES.filter((e) => e.source === src).map((e) => (
                    <label key={e.key} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2 hover:bg-surface-2">
                      <input type="checkbox" name="engines" value={e.key} className="accent-[var(--accent)]"
                        defaultChecked={enabled.length === 0 || enabled.includes(e.key)} />
                      <span className="font-medium">{label(e.key)}</span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
            <div className="max-w-xs">
              <label className="label" htmlFor="s-budget">Monthly budget (USD, empty = no cap)</label>
              <input id="s-budget" name="budget" type="number" min="0" step="0.5" className="input"
                defaultValue={(full?.monthly_budget_usd as number | null) ?? ""} placeholder="e.g. 25" />
            </div>
            <p className="text-xs text-muted">
              {REAL_VIEW_ENABLED
                ? "Real-user engines also need DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD on the engine server. When the budget would be passed, real-user answers are kept and API ones dropped first."
                : "Each answer is asked through the official ChatGPT and Claude APIs with web search on. A run stops before it would pass the budget."}
            </p>
            <button className="btn-primary">Save</button>
          </ActionForm>
        </Panel>
      </div>

      <Panel title="Site audit" description={`Technical and SEO crawl of ${client.domain}, with issues tracked over time. Off until you enable it.`}>
        {siteError ? (
          <p className="text-sm text-ink-2">Run the database update on the server first: <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs">alembic upgrade head</code>.</p>
        ) : (
          <ActionForm action={updateSiteAudit.bind(null, client.id)} className="flex flex-wrap items-end gap-4">
            <label className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2 text-sm hover:bg-surface-2">
              <input type="checkbox" name="enabled" defaultChecked={site?.site_audit_enabled ?? false} className="accent-[var(--accent)]" />
              <span className="font-medium">Enable site audit for this client</span>
            </label>
            <div className="w-32">
              <label className="label" htmlFor="s-pages">Max pages</label>
              <input id="s-pages" name="max_pages" type="number" min="1" max="100" step="1" className="input" defaultValue={site?.site_audit_max_pages ?? 100} />
            </div>
            <div className="w-48">
              <label className="label" htmlFor="s-freq">Scheduled audit</label>
              <select id="s-freq" name="frequency" className="input" defaultValue={site?.site_audit_frequency ?? "weekly"}>
                <option value="weekly">Every week</option>
                <option value="monthly">Every month</option>
                <option value="off">Manual only</option>
              </select>
            </div>
            <button className="btn-primary">Save</button>
            <p className="basis-full text-xs text-muted">
              Clients see a Site audit page in their menu once this is on. Admins and the client&apos;s managers can run an audit any time; editors can mark issues done or ignored. Core Web Vitals need PAGESPEED_API_KEY on the engine server.
            </p>
          </ActionForm>
        )}
      </Panel>

      <Panel title="Run history" description="Last 60 days · nightly runs start at 21:00 IST; Run now appears here too" flush>
        {(runs ?? []).length === 0 ? (
          <EmptyState title="No runs yet" icon="▷">Press Run now at the top of the page to collect answers.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px]">
              <thead>
                <tr>
                  <th className="th">Started</th>
                  <th className="th">How</th>
                  <th className="th">Status</th>
                  <th className="th text-right">Answers</th>
                  <th className="th text-right">Failed</th>
                  <th className="th">AI apps</th>
                </tr>
              </thead>
              <tbody>
                {((runs ?? []) as RunRow[]).map((r) => {
                  const c = perRun.get(r.id)!;
                  const s = STATUS[r.status] ?? { label: r.status, cls: "badge-neutral" };
                  return (
                    <tr key={r.id}>
                      <td className="td whitespace-nowrap">{dateTime(r.started_at)}</td>
                      <td className="td">{r.trigger === "cron" ? "Nightly" : r.trigger === "import" ? "Imported" : "Run now"}</td>
                      <td className="td"><span className={`badge ${s.cls}`}>{s.label}</span></td>
                      <td className="td text-right tabular-nums">{c.answers}</td>
                      <td className={`td text-right tabular-nums ${c.errors ? "font-medium text-critical-ink" : "text-muted"}`}>{c.errors}</td>
                      <td className="td">
                        <div className="flex flex-wrap gap-1">{[...c.apps].sort().map((a) => <span key={a} className="chip">{label(a)}</span>)}</div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
