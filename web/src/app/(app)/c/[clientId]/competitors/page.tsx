import type { Metadata } from "next";
import { requireClient } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { shortDate } from "@/lib/format";
import { todayIST } from "@/lib/filters";
import type { Competitor, CompetitorSov, Relationship } from "@/lib/types";
import { ActionForm } from "@/components/action-form";
import { ActionButton } from "@/components/row-actions";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/empty-state";
import { addCompetitor, setRelationship } from "./actions";

export const metadata: Metadata = { title: "Competitors" };

const REL: Record<Relationship, { label: string; cls: string }> = {
  direct: { label: "Direct", cls: "badge-bad" },
  indirect: { label: "Indirect", cls: "badge-warn" },
  self: { label: "Us (alias)", cls: "badge-accent" },
  ignored: { label: "Ignored", cls: "badge-neutral" },
  pending: { label: "Needs review", cls: "badge-neutral" },
};

function Avatar({ name }: { name: string }) {
  let hue = 0;
  for (const ch of name) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg text-xs font-semibold text-white"
      style={{ background: `hsl(${hue} 45% 45%)` }}>
      {(name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

function Choices({ clientId, c, options }: { clientId: number; c: Competitor; options: Relationship[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((r) => (
        <ActionButton key={r} className="btn px-2.5 py-1 text-xs"
          label={r === "self" ? "It's us" : r === "ignored" ? "Ignore" : r === "direct" ? "Direct" : r === "indirect" ? "Indirect" : "Review"}
          action={setRelationship.bind(null, clientId, c.id, r)} />
      ))}
    </div>
  );
}

export default async function CompetitorsPage(props: PageProps<"/c/[clientId]/competitors">) {
  const { clientId } = await props.params;
  const { client, editable } = await requireClient(clientId);
  const supabase = await createClient();
  const [{ data }, { data: sov }] = await Promise.all([
    supabase
      .from("competitors")
      .select("id, client_id, key, name, domain, relationship, source, times_seen, first_seen_at, last_seen_at")
      .eq("client_id", client.id)
      .order("times_seen", { ascending: false }),
    // All-time count of answers that named each tracked competitor.
    supabase.rpc("geo_competitor_sov", { p_client: client.id, p_from: "2000-01-01", p_to: todayIST() }),
  ]);
  const all = (data ?? []) as Competitor[];
  const named = new Map(((sov ?? []) as CompetitorSov[]).map((r) => [r.competitor_id, r.mentions]));
  const pending = all.filter((c) => c.relationship === "pending");
  const tracked = all.filter((c) => ["direct", "indirect", "self"].includes(c.relationship))
    .sort((a, b) => (named.get(b.id) ?? 0) - (named.get(a.id) ?? 0));
  const ignored = all.filter((c) => c.relationship === "ignored");
  const maxNamed = Math.max(1, ...tracked.map((c) => named.get(c.id) ?? 0));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Competitors"
        description="Brands ChatGPT and Claude recommend alongside (or instead of) you. Direct competitors count towards share of voice."
        actions={
          <div className="flex gap-2 text-xs">
            <span className="badge badge-bad">{tracked.filter((c) => c.relationship === "direct").length} direct</span>
            <span className="badge badge-warn">{tracked.filter((c) => c.relationship === "indirect").length} indirect</span>
            {pending.length > 0 && <span className="badge badge-accent">{pending.length} to review</span>}
          </div>
        }
      />

      <Panel
        title="Suggested by AI answers"
        description="Brands the AI named that you don't track yet. Decide what each one is."
      >
        {pending.length === 0 ? (
          <p className="text-sm text-muted">Nothing to review right now.</p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {pending.map((c) => (
              <li key={c.id} className="flex flex-col gap-3 rounded-xl border border-line p-4">
                <div className="flex items-start gap-3">
                  <Avatar name={c.name} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{c.name}</p>
                    <p className="truncate text-xs text-muted">
                      {c.domain ?? "no website named"} · seen in {c.times_seen} answer{c.times_seen === 1 ? "" : "s"}
                      {c.last_seen_at ? `, last ${shortDate(c.last_seen_at)}` : ""}
                    </p>
                  </div>
                </div>
                {editable && <Choices clientId={client.id} c={c} options={["direct", "indirect", "self", "ignored"]} />}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Tracked competitors" description="Sorted by how many answers named them (all time)" flush>
        {tracked.length === 0 ? (
          <EmptyState title="No competitors tracked yet" icon="⚑">Review the suggestions above or add one below.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px]">
              <thead>
                <tr>
                  <th className="th">Competitor</th>
                  <th className="th">Type</th>
                  <th className="th w-64">Answers naming them</th>
                  {editable && <th className="th text-right">Change</th>}
                </tr>
              </thead>
              <tbody>
                {tracked.map((c) => {
                  const n = named.get(c.id) ?? 0;
                  return (
                    <tr key={c.id}>
                      <td className="td">
                        <div className="flex items-center gap-3">
                          <Avatar name={c.name} />
                          <div className="min-w-0">
                            <div className="truncate font-medium">{c.name}</div>
                            {c.domain && c.domain !== c.name && <div className="truncate text-xs text-muted">{c.domain}</div>}
                          </div>
                        </div>
                      </td>
                      <td className="td"><span className={`badge ${REL[c.relationship].cls}`}>{REL[c.relationship].label}</span></td>
                      <td className="td">
                        <div className="flex items-center gap-3">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                            <div className="h-full rounded-full bg-series-2" style={{ width: `${(n / maxNamed) * 100}%` }} />
                          </div>
                          <span className="w-10 text-right text-sm tabular-nums">{n}</span>
                        </div>
                      </td>
                      {editable && (
                        <td className="td text-right">
                          {c.source === "sheet" ? (
                            <span className="text-xs text-muted">Listed in the sheet</span>
                          ) : (
                            <div className="inline-flex">
                              <Choices clientId={client.id} c={c}
                                options={(["direct", "indirect", "ignored"] as Relationship[]).filter((r) => r !== c.relationship)} />
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {editable && (
        <Panel title="Add a competitor" description="Track a brand even before the AI names it">
          <ActionForm action={addCompetitor.bind(null, client.id)} resetOnSuccess className="grid gap-3 md:grid-cols-4 md:items-end">
            <div>
              <label className="label" htmlFor="c-domain">Domain</label>
              <input id="c-domain" name="domain" required className="input" placeholder="competitor.com" />
            </div>
            <div>
              <label className="label" htmlFor="c-name">Name (as written in text)</label>
              <input id="c-name" name="name" className="input" placeholder="Competitor Inc" />
            </div>
            <div>
              <label className="label" htmlFor="c-rel">Type</label>
              <select id="c-rel" name="relationship" className="input">
                <option value="direct">Direct</option>
                <option value="indirect">Indirect</option>
              </select>
            </div>
            <button className="btn-primary">Add competitor</button>
          </ActionForm>
        </Panel>
      )}

      {ignored.length > 0 && (
        <details className="card p-5 text-sm">
          <summary className="cursor-pointer font-medium">Ignored ({ignored.length})</summary>
          <ul className="mt-3 divide-y divide-line">
            {ignored.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 py-2">
                <span>{c.name}{c.domain && c.domain !== c.name ? ` · ${c.domain}` : ""}</span>
                {editable && <ActionButton className="btn px-2.5 py-1 text-xs" label="Restore for review"
                  action={setRelationship.bind(null, client.id, c.id, "pending")} />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
