import type { Metadata } from "next";
import Link from "next/link";
import { getViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { shiftDays, todayIST } from "@/lib/filters";
import { pct, score } from "@/lib/format";
import type { MetricsRow } from "@/lib/types";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { addClient } from "./actions";

export const metadata: Metadata = { title: "Clients" };

function hueOf(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

function Mini({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <p className="text-[11px] text-muted">{label}</p>
      <p className="text-sm font-semibold tabular-nums">{value}</p>
    </div>
  );
}

export default async function ClientsPage() {
  const viewer = await getViewer();
  const supabase = await createClient();
  const to = todayIST();
  const from = shiftDays(to, -29);

  const [summaries, { data: questions }, { data: fixes }] = await Promise.all([
    Promise.all(
      viewer.clients.map(async (c) => {
        const { data } = await supabase.rpc("geo_metrics", { p_client: c.id, p_from: from, p_to: to });
        return [c.id, (data?.[0] ?? null) as MetricsRow | null] as const;
      }),
    ),
    supabase.from("questions").select("client_id").eq("active", true),
    supabase.from("fixes").select("client_id").eq("status", "open").eq("active", true),
  ]);
  const byClient = new Map(summaries);
  const count = (rows: { client_id: number }[] | null) => {
    const m = new Map<number, number>();
    for (const r of rows ?? []) m.set(r.client_id, (m.get(r.client_id) ?? 0) + 1);
    return m;
  };
  const questionCount = count(questions);
  const fixCount = count(fixes);

  const scored = summaries.map(([, m]) => m?.visibility_score).filter((v): v is number => v != null);
  const avg = scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null;
  const totalAnswers = summaries.reduce((n, [, m]) => n + (m?.answers ?? 0), 0);
  const totalFixes = [...fixCount.values()].reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Workspace"
        title="Clients"
        description="How visible each brand is in ChatGPT and Claude answers over the last 30 days."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Clients", value: viewer.clients.length },
          { label: "Average visibility", value: score(avg) },
          { label: "Answers analysed", value: totalAnswers.toLocaleString() },
          { label: "Open fixes", value: totalFixes },
        ].map((s) => (
          <div key={s.label} className="card p-4">
            <p className="eyebrow">{s.label}</p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight">{s.value}</p>
          </div>
        ))}
      </div>

      {viewer.clients.length === 0 ? (
        <div className="card"><EmptyState title="No clients yet">Add your first client below to start tracking.</EmptyState></div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {viewer.clients.map((c) => {
            const m = byClient.get(c.id);
            const vis = m?.visibility_score ?? null;
            const hue = hueOf(c.name);
            const open = fixCount.get(c.id) ?? 0;
            return (
              <Link key={c.id} href={`/c/${c.id}`} className="card group flex flex-col p-5 transition-shadow hover:shadow-md">
                <div className="flex items-start gap-3">
                  <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl font-semibold text-white"
                    style={{ background: `linear-gradient(135deg, hsl(${hue} 60% 50%), hsl(${(hue + 40) % 360} 60% 42%))` }}>
                    {(c.name.trim()[0] ?? "?").toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold group-hover:text-accent">{c.name}</p>
                    <p className="truncate text-xs text-muted">{c.domain}</p>
                  </div>
                  {open > 0 && <span className="badge badge-bad">{open} to fix</span>}
                </div>

                <div className="mt-5 flex items-end justify-between gap-3">
                  <div>
                    <p className="text-[11px] text-muted">Visibility score</p>
                    <p className="text-3xl font-semibold tabular-nums tracking-tight">{score(vis)}</p>
                  </div>
                  <p className="text-xs text-muted">{m?.answers ?? 0} answers</p>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                  <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(0, Math.min(100, vis ?? 0))}%` }} />
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-4">
                  <Mini label="Mention rate" value={pct(m?.mention_rate)} />
                  <Mini label="Share of voice" value={pct(m?.share_of_voice)} />
                  <Mini label="Questions" value={questionCount.get(c.id) ?? 0} />
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {viewer.role === "admin" && (
        <details className="card group overflow-hidden" open={viewer.clients.length === 0}>
          <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4">
            <span>
              <span className="block text-sm font-semibold">Add a client</span>
              <span className="block text-xs text-muted">Name, website and the brand name as AI writes it</span>
            </span>
            <span className="btn-primary pointer-events-none">+ New client</span>
          </summary>
          <div className="border-t border-line p-5">
            <ActionForm action={addClient} resetOnSuccess className="grid gap-3 md:grid-cols-4 md:items-end">
              <div>
                <label className="label" htmlFor="name">Name</label>
                <input id="name" name="name" required className="input" placeholder="SaasWorx" />
              </div>
              <div>
                <label className="label" htmlFor="domain">Domain</label>
                <input id="domain" name="domain" required className="input" placeholder="saasworx.ai" />
              </div>
              <div>
                <label className="label" htmlFor="brand">Brand name (as written in text)</label>
                <input id="brand" name="brand" className="input" placeholder="SaasWorx" />
              </div>
              <button className="btn-primary">Add client</button>
            </ActionForm>
          </div>
        </details>
      )}
    </div>
  );
}
