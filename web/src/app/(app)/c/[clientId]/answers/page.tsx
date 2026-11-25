import type { Metadata } from "next";
import Link from "next/link";
import { requireClient } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { dateTime } from "@/lib/format";
import { REAL_VIEW_ENABLED, VISIBLE_ENGINES } from "@/lib/features";
import { appLabel, SOURCE_LABEL, sourceOf } from "@/lib/types";
import { AnswerText } from "@/components/live/answer-text";
import type { LiveEntity } from "@/components/live/types";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Expandable } from "@/components/ui/expandable";

export const metadata: Metadata = { title: "Answers" };

const PAGE_SIZE = 20;

type Mention = {
  entity_type: string; entity_name: string; mentioned: boolean | null;
  mention_position: number | null; rank: number | null; cited: boolean;
};
type AnswerRow = {
  id: string;
  ai_app: string;
  model: string | null;
  repeat: number;
  question_id: number;
  question_text: string;
  answer_text: string | null;
  grounded: boolean;
  sentiment: number | null;
  created_at: string;
  usage: { observed?: { ai_overview_shown?: boolean; location_code?: number } } | null;
  mentions: Mention[];
  citations: { position: number; url: string; domain: string; title: string | null }[];
};

const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : null);
const label = (key: string) => (REAL_VIEW_ENABLED ? appLabel(key) : appLabel(key).replace(" · API", ""));

/** Words to highlight: a domain also matches its name part ("hubspot.com" → "hubspot"). */
function aliases(...names: (string | null | undefined)[]) {
  const out = new Set<string>();
  for (const n of names) {
    if (!n) continue;
    out.add(n);
    const m = n.match(/^([a-z0-9-]{3,})\.[a-z.]{2,}$/i);
    if (m) out.add(m[1]);
  }
  return [...out];
}

function Letter({ text }: { text: string }) {
  let hue = 0;
  for (const ch of text) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-md text-[11px] font-semibold text-white"
      style={{ background: `hsl(${hue} 45% 45%)` }}>
      {(text.replace(/^www\./, "")[0] ?? "?").toUpperCase()}
    </span>
  );
}

export default async function AnswersPage(props: PageProps<"/c/[clientId]/answers">) {
  const { clientId } = await props.params;
  const { client } = await requireClient(clientId);
  const sp = await props.searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
  const answerId = one(sp.answer);
  const app = one(sp.app);
  const questionId = Number(one(sp.question)) || null;
  const page = Math.max(1, Number(one(sp.page)) || 1);

  const supabase = await createClient();
  let query = supabase
    .from("answers")
    .select(
      "id, ai_app, model, repeat, question_id, question_text, answer_text, grounded, sentiment, created_at, usage, " +
        "mentions(entity_type, entity_name, mentioned, mention_position, rank, cited), " +
        "citations(position, url, domain, title)",
    )
    .eq("client_id", client.id)
    .is("error", null)
    .order("created_at", { ascending: false })
    .order("position", { referencedTable: "citations" })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE); // one extra row tells us if there's a next page
  if (answerId) query = query.eq("id", answerId);
  if (app) query = query.eq("ai_app", app);
  else if (!REAL_VIEW_ENABLED && !answerId) query = query.in("ai_app", VISIBLE_ENGINES.map((e) => e.key));
  if (questionId) query = query.eq("question_id", questionId);

  const [{ data, error }, { data: questions }] = await Promise.all([
    query,
    supabase.from("questions").select("id, text").eq("client_id", client.id).order("text"),
  ]);
  const rows = ((data ?? []) as unknown as AnswerRow[]);
  const hasNext = rows.length > PAGE_SIZE;
  const answers = rows.slice(0, PAGE_SIZE);

  const qs = (patch: Record<string, string | number | null>) => {
    const p = new URLSearchParams();
    const base = { app, question: questionId ?? "", page: "", ...patch } as Record<string, string | number | null>;
    for (const [k, v] of Object.entries(base)) if (v) p.set(k, String(v));
    const s = p.toString();
    return `/c/${client.id}/answers${s ? "?" + s : ""}`;
  };
  const ownSite = client.domain.replace(/^www\./, "");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Answers"
        description="Every answer ChatGPT and Claude gave to your questions — who they named, and which sites they trusted."
      />

      <form className="card flex flex-wrap items-end gap-3 px-4 py-3" action={`/c/${client.id}/answers`}>
        <div>
          <label className="label" htmlFor="a-app">AI app</label>
          <select id="a-app" name="app" defaultValue={app} className="input w-auto">
            <option value="">All</option>
            {VISIBLE_ENGINES.map((e) => <option key={e.key} value={e.key}>{label(e.key)}</option>)}
          </select>
        </div>
        <div className="min-w-64 flex-1">
          <label className="label" htmlFor="a-q">Question</label>
          <select id="a-q" name="question" defaultValue={questionId ?? ""} className="input">
            <option value="">All questions</option>
            {(questions ?? []).map((q) => <option key={q.id} value={q.id}>{q.text}</option>)}
          </select>
        </div>
        <button className="btn-primary">Apply</button>
        {(answerId || app || questionId) && <Link href={`/c/${client.id}/answers`} className="btn">Clear</Link>}
      </form>

      {error && <p className="rounded-lg bg-critical-wash px-4 py-2.5 text-sm text-critical-ink">{error.message}</p>}
      {answers.length === 0 && !error && (
        <div className="card"><EmptyState title="No answers match" icon="∅">Try another filter, or press Run now to collect answers.</EmptyState></div>
      )}

      {answers.map((a) => {
        const ours = a.mentions.filter((m) => m.entity_type !== "competitor");
        const named = ours.some((m) => m.mentioned ?? m.cited);
        const pos = Math.min(...ours.map((m) => m.mention_position ?? Infinity));
        const real = sourceOf(a.ai_app) === "observed";
        const noOverview = a.usage?.observed?.ai_overview_shown === false;
        const comps = a.mentions.filter((m) => m.entity_type === "competitor");
        const entities: LiveEntity[] = [
          { type: "you", name: client.brand || client.name, mentioned: named, position: null, cited: false,
            aliases: aliases(client.brand, client.domain, ...ours.map((m) => m.entity_name)) },
          ...comps.map((m) => ({ type: "competitor" as const, name: m.entity_name, mentioned: !!m.mentioned,
            position: m.mention_position, cited: m.cited, aliases: aliases(m.entity_name) })),
        ];
        const ranked = [...a.mentions].sort((x, y) => (x.mention_position ?? 999) - (y.mention_position ?? 999));
        const shown = ranked.filter((m) => m.mentioned || m.cited);
        return (
          <article key={a.id} className="card overflow-hidden">
            <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="min-w-0">
                <Link href={qs({ question: a.question_id, page: "" })} className="font-semibold hover:text-accent">{a.question_text}</Link>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                  <span className="font-medium text-ink-2">{label(a.ai_app)}</span>
                  {a.model && <span>· {a.model}</span>}
                  <span>· {dateTime(a.created_at)}</span>
                  {a.repeat > 1 && <span>· repeat {a.repeat}</span>}
                  {!real && !a.grounded && <span>· no web search</span>}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {REAL_VIEW_ENABLED && (
                  <span className={`badge ${real ? "badge-accent" : "badge-neutral"}`}>{SOURCE_LABEL[real ? "observed" : "api"]}</span>
                )}
                <span className={`badge ${named ? "badge-good" : "badge-bad"}`}>
                  {named ? `✓ Named${Number.isFinite(pos) ? ` #${pos}` : ""}` : "✕ Not named"}
                </span>
                {a.sentiment != null && (
                  <span className={`badge ${a.sentiment >= 60 ? "badge-good" : a.sentiment >= 40 ? "badge-neutral" : "badge-bad"}`}>
                    Sentiment {a.sentiment}
                  </span>
                )}
              </div>
            </header>

            <div className="grid lg:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="p-5">
                {noOverview ? (
                  <p className="text-sm text-ink-2">Google showed no AI answer for this search, so nobody was named.</p>
                ) : a.answer_text ? (
                  <Expandable initiallyOpen={Boolean(answerId)}>
                    <AnswerText text={a.answer_text} entities={entities} />
                  </Expandable>
                ) : (
                  <p className="text-sm text-muted">Answer text wasn&apos;t saved for this run (imported from the sheet).</p>
                )}
              </div>

              <aside className="space-y-5 border-t border-line bg-surface-2/40 p-5 lg:border-l lg:border-t-0">
                <div>
                  <p className="eyebrow mb-2">Brands named</p>
                  {shown.length === 0 ? <p className="text-sm text-muted">No tracked brand was named.</p> : (
                    <ol className="space-y-1.5">
                      {shown.map((m, i) => {
                        const you = m.entity_type !== "competitor";
                        return (
                          <li key={i} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm ${you ? "border-accent/40 bg-accent/5" : "border-line bg-surface"}`}>
                            <span className={`grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold ${you ? "bg-accent text-accent-ink" : "bg-surface-2"}`}>
                              {m.mention_position ?? "·"}
                            </span>
                            <span className="min-w-0 flex-1 truncate">{m.entity_name}</span>
                            {you && <span className="text-[11px] font-medium text-accent">You</span>}
                            {m.cited && <span className="text-[11px] text-good-ink" title="Their site was cited">cited</span>}
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>
                <div>
                  <p className="eyebrow mb-2">Sources ({a.citations.length})</p>
                  {a.citations.length === 0 ? <p className="text-sm text-muted">None — answered from memory.</p> : (
                    <ol className="space-y-1">
                      {a.citations.slice(0, 8).map((c) => {
                        const href = safeUrl(c.url);
                        const mine = c.domain === ownSite || c.domain.endsWith(`.${ownSite}`);
                        const inner = (
                          <>
                            <Letter text={c.domain} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium">{c.title || c.domain}</span>
                              <span className="block truncate text-[11px] text-muted">{c.domain}</span>
                            </span>
                            {mine && <span className="badge badge-good text-[10px]">You</span>}
                          </>
                        );
                        return (
                          <li key={c.position}>
                            {href ? (
                              <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-surface">{inner}</a>
                            ) : <div className="flex items-center gap-2 px-1.5 py-1">{inner}</div>}
                          </li>
                        );
                      })}
                      {a.citations.length > 8 && (
                        <li className="px-1.5 text-xs text-muted">+{a.citations.length - 8} more</li>
                      )}
                    </ol>
                  )}
                </div>
              </aside>
            </div>
          </article>
        );
      })}

      {(page > 1 || hasNext) && !answerId && (
        <nav className="flex items-center justify-between" aria-label="Pages">
          {page > 1 ? <Link className="btn" href={qs({ page: page - 1 })}>← Newer</Link> : <span />}
          <span className="text-xs text-muted">Page {page}</span>
          {hasNext ? <Link className="btn" href={qs({ page: page + 1 })}>Older →</Link> : <span />}
        </nav>
      )}
    </div>
  );
}
