import type { Metadata } from "next";
import Link from "next/link";
import { requireClient } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { REAL_VIEW_ENABLED, VISIBLE_ENGINES } from "@/lib/features";
import { appLabel, SOURCE_LABEL, type Question } from "@/lib/types";
import { ActionForm } from "@/components/action-form";
import { ActionButton } from "@/components/row-actions";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { addQuestion, deleteQuestion, setQuestionActive, updateQuestion } from "./actions";

export const metadata: Metadata = { title: "Questions" };

const FREQ_LABEL: Record<string, string> = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" };
const STAGE: Record<string, { label: string; cls: string }> = {
  TOFU: { label: "Awareness", cls: "badge-accent" },
  MOFU: { label: "Consideration", cls: "badge-warn" },
  BOFU: { label: "Decision", cls: "badge-good" },
};
const shortLabel = (key: string) => (REAL_VIEW_ENABLED ? appLabel(key) : appLabel(key).replace(" · API", ""));

function EngineChecks({ selected, small = false }: { selected: string[] | null; small?: boolean }) {
  const groups = REAL_VIEW_ENABLED ? (["observed", "api"] as const) : (["api"] as const);
  return (
    <div className={`grid gap-x-4 gap-y-1 sm:grid-cols-2 ${small ? "text-xs" : "text-sm"}`}>
      {groups.map((src) => (
        <div key={src} className="space-y-1.5">
          {REAL_VIEW_ENABLED && <div className="text-xs text-muted">{SOURCE_LABEL[src]}</div>}
          {VISIBLE_ENGINES.filter((e) => e.source === src).map((e) => (
            <label key={e.key} className="flex items-center gap-2">
              <input type="checkbox" name="ai_apps" value={e.key} className="accent-[var(--accent)]"
                defaultChecked={!selected || selected.length === 0 || selected.includes(e.key)} /> {shortLabel(e.key)}
            </label>
          ))}
        </div>
      ))}
    </div>
  );
}

function ScheduleFields({ q, idPrefix }: { q?: Question; idPrefix: string }) {
  return (
    <>
      <div>
        <label className="label" htmlFor={`${idPrefix}-freq`}>How often</label>
        <select id={`${idPrefix}-freq`} name="frequency" defaultValue={q?.frequency ?? "daily"} className="input">
          <option value="daily">Daily</option>
          <option value="weekly">Weekly (cheaper)</option>
          <option value="monthly">Monthly (cheapest)</option>
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`${idPrefix}-country`}>Market (country code)</label>
        <input id={`${idPrefix}-country`} name="country" defaultValue={q?.country ?? ""} maxLength={2}
          className="input" placeholder="us, in, gb…" />
      </div>
    </>
  );
}

function StageFields({ q, idPrefix }: { q?: Question; idPrefix: string }) {
  return (
    <select id={`${idPrefix}-stage`} name="funnel_stage" defaultValue={q?.funnel_stage ?? ""} className="input" aria-label="Funnel stage">
      <option value="">—</option>
      <option value="TOFU">Awareness (TOFU)</option>
      <option value="MOFU">Consideration (MOFU)</option>
      <option value="BOFU">Decision (BOFU)</option>
    </select>
  );
}

export default async function QuestionsPage(props: PageProps<"/c/[clientId]/questions">) {
  const { clientId } = await props.params;
  const { client, editable } = await requireClient(clientId);
  const supabase = await createClient();
  const { data } = await supabase
    .from("questions")
    .select("id, client_id, kind, text, topic, funnel_stage, tags, active, ai_apps, source, frequency, country, created_at")
    .eq("client_id", client.id)
    .order("active", { ascending: false })
    .order("created_at", { ascending: false });
  const questions = (data ?? []) as Question[];
  const active = questions.filter((q) => q.active).length;
  const topics = new Set(questions.map((q) => q.topic).filter(Boolean)).size;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Questions"
        description="The buyer questions we ask ChatGPT and Claude for this client. Write them the way a real buyer would."
        actions={
          <div className="flex gap-2 text-xs">
            <span className="badge badge-good">{active} active</span>
            <span className="badge badge-neutral">{questions.length - active} paused</span>
            <span className="badge badge-neutral">{topics} topics</span>
          </div>
        }
      />

      {editable && (
        <details className="card overflow-hidden" open={questions.length === 0}>
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4">
            <span>
              <span className="block text-sm font-semibold">Add a buyer question</span>
              <span className="block text-xs text-muted">e.g. “Which CRM is best for a 20-person startup?”</span>
            </span>
            <span className="btn-primary pointer-events-none">+ New question</span>
          </summary>
          <div className="border-t border-line p-5">
            <ActionForm action={addQuestion.bind(null, client.id)} resetOnSuccess className="grid gap-4 md:grid-cols-6">
              <div className="md:col-span-6">
                <label className="label" htmlFor="text">Question</label>
                <input id="text" name="text" required maxLength={500} className="input"
                  placeholder="Who are the most reliable NetSuite partners for a mid-size manufacturer in India?" />
              </div>
              <div className="md:col-span-2">
                <label className="label" htmlFor="topic">Topic</label>
                <input id="topic" name="topic" className="input" placeholder="NetSuite" />
              </div>
              <div>
                <label className="label" htmlFor="new-stage">Funnel stage</label>
                <StageFields idPrefix="new" />
              </div>
              <div className="md:col-span-3">
                <label className="label" htmlFor="tags">Tags (comma-separated)</label>
                <input id="tags" name="tags" className="input" placeholder="partners, india" />
              </div>
              <ScheduleFields idPrefix="new" />
              <fieldset className="md:col-span-4">
                <legend className="label">Ask on</legend>
                <EngineChecks selected={null} />
              </fieldset>
              <div className="md:col-span-6">
                <button className="btn-primary">Add question</button>
              </div>
            </ActionForm>
          </div>
        </details>
      )}

      <section className="card overflow-x-auto">
        {questions.length === 0 ? (
          <EmptyState title="No questions yet" icon="?">Add the first buyer question above, then press Run now.</EmptyState>
        ) : (
          <table className="w-full min-w-[760px]">
            <thead>
              <tr>
                <th className="th">Question</th>
                <th className="th">Topic · stage</th>
                <th className="th">Asked on</th>
                <th className="th">Status</th>
                {editable && <th className="th text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {questions.map((q) => (
                <tr key={q.id} className={q.active ? "" : "opacity-60"}>
                  <td className="td max-w-md">
                    <Link href={`/c/${client.id}/answers?question=${q.id}`} className="font-medium hover:text-accent">{q.text}</Link>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {q.source === "sheet" && <span className="chip" title="Managed in the Google Sheet">From sheet</span>}
                      {q.tags.map((t) => <span key={t} className="chip">{t}</span>)}
                    </div>
                  </td>
                  <td className="td">
                    <div className="space-y-1">
                      {q.topic ? <div className="text-sm">{q.topic}</div> : <div className="text-muted">—</div>}
                      {q.funnel_stage && STAGE[q.funnel_stage] && (
                        <span className={`badge ${STAGE[q.funnel_stage].cls}`}>{STAGE[q.funnel_stage].label}</span>
                      )}
                    </div>
                  </td>
                  <td className="td">
                    <div className="flex flex-wrap gap-1">
                      {(q.ai_apps.length ? q.ai_apps.filter((a) => VISIBLE_ENGINES.some((e) => e.key === a)) : VISIBLE_ENGINES.map((e) => e.key))
                        .map((a) => <span key={a} className="chip">{shortLabel(a)}</span>)}
                    </div>
                    <div className="mt-1 text-xs text-muted">
                      {FREQ_LABEL[q.frequency] ?? q.frequency}{q.country ? ` · ${q.country.toUpperCase()}` : ""}
                    </div>
                  </td>
                  <td className="td">
                    <span className={`badge ${q.active ? "badge-good" : "badge-neutral"}`}>
                      <span className={`size-1.5 rounded-full ${q.active ? "bg-good" : "bg-muted"}`} />
                      {q.active ? "Active" : "Paused"}
                    </span>
                  </td>
                  {editable && (
                    <td className="td text-right">
                      {q.source === "platform" ? (
                        <div className="inline-flex flex-col items-end gap-2">
                          <div className="flex gap-1.5">
                            <ActionButton label={q.active ? "Pause" : "Resume"} className="btn px-2.5 py-1 text-xs"
                              action={setQuestionActive.bind(null, client.id, q.id, !q.active)} />
                            <ActionButton label="Delete" className="btn px-2.5 py-1 text-xs text-critical-ink"
                              confirm="Delete this question and all its past answers?"
                              action={deleteQuestion.bind(null, client.id, q.id)} />
                          </div>
                          <details className="text-left">
                            <summary className="cursor-pointer text-right text-xs font-medium text-accent">Edit</summary>
                            <ActionForm action={updateQuestion.bind(null, client.id, q.id)} className="mt-2 grid w-80 gap-2">
                              <textarea name="text" required maxLength={500} rows={3} defaultValue={q.text}
                                className="input" aria-label="Question" />
                              <input name="topic" defaultValue={q.topic ?? ""} placeholder="Topic" className="input" aria-label="Topic" />
                              <StageFields q={q} idPrefix={`q${q.id}`} />
                              <input name="tags" defaultValue={q.tags.join(", ")} placeholder="Tags" className="input" aria-label="Tags" />
                              <ScheduleFields q={q} idPrefix={`q${q.id}`} />
                              <EngineChecks selected={q.ai_apps} small />
                              <button className="btn-primary">Save changes</button>
                            </ActionForm>
                          </details>
                        </div>
                      ) : (
                        <span className="text-xs text-muted">Edit in the sheet</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
