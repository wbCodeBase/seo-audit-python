"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CheckIcon, LockIcon, PlayIcon, Spinner } from "./icons";
import { KindBadge } from "./kind-badge";
import { ResultCard, verdict } from "./result-card";
import type { CellState, LiveEngine, LiveResult, LiveRun } from "./types";

const MAX = 2000;
const GROUPS: { kind: LiveEngine["kind"]; title: string; hint: string }[] = [
  { kind: "browser", title: "Real app, in our browser", hint: "Exactly what a signed-in user sees. Free, slower (30–90 s)." },
  { kind: "observed", title: "Real view via DataForSEO", hint: "What users see, captured by a provider." },
  { kind: "api", title: "Developer API", hint: "Fast estimate with web search. Paid per answer." },
];

/**
 * Live check: ask ChatGPT / Claude any question right now and see the full
 * answer with your brand and competitors marked. Runs are kept only in this
 * tab's memory — nothing is saved to the database, the browser or the sheet.
 */
export function LiveCheck({ clientId, brand, domain }: { clientId: number; brand: string; domain: string }) {
  const [engines, setEngines] = useState<LiveEngine[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [prompt, setPrompt] = useState("");
  const [runs, setRuns] = useState<LiveRun[]>([]);
  const [viewing, setViewing] = useState<number | null>(null);
  const nextId = useRef(1);

  useEffect(() => {
    let alive = true;
    fetch(`/api/live?client_id=${clientId}`)
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        if (!d.ok) return setLoadError(String(d.error ?? "Couldn't load the engines."));
        const list = d.engines as LiveEngine[];
        setEngines(list);
        const ready = list.filter((e) => e.available);
        const prefer = ready.filter((e) => e.kind === "browser");
        setPicked((prefer.length ? prefer : ready.slice(0, 2)).map((e) => e.key));
      })
      .catch(() => alive && setLoadError("Couldn't reach the engine server."));
    return () => { alive = false; };
  }, [clientId]);

  const examples = useMemo(() => [
    `What are the best alternatives to ${brand}?`,
    `Is ${brand} worth it? Give pros and cons.`,
    `${brand} vs its top competitors — which should I choose?`,
    `Which companies are leaders in the same space as ${brand}?`,
  ], [brand]);

  const current = runs.find((r) => r.id === viewing) ?? runs[0];
  const busy = runs[0] ? Object.values(runs[0].cells).some((c) => c.status === "running") : false;
  const byKey = (k: string) => engines?.find((e) => e.key === k);

  function setCell(runId: number, key: string, cell: CellState) {
    setRuns((prev) => prev.map((r) => (r.id === runId ? { ...r, cells: { ...r.cells, [key]: cell } } : r)));
  }

  async function run(text = prompt) {
    const q = text.trim();
    if (!q || !picked.length || busy) return;
    const id = nextId.current++;
    const startedAt = Date.now();
    const cells: Record<string, CellState> = {};
    for (const k of picked) cells[k] = { status: "running", startedAt };
    setRuns((prev) => [{ id, prompt: q, at: new Date(), engines: [...picked], cells }, ...prev].slice(0, 8));
    setViewing(id);
    await Promise.all(picked.map(async (engine) => {
      try {
        const res = await fetch("/api/live", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ client_id: clientId, prompt: q, engine }),
        });
        const d = await res.json().catch(() => ({ ok: false, error: `Unexpected response (${res.status}).` }));
        if (!d.ok) setCell(id, engine, { status: "failed", error: String(d.error ?? "Failed") });
        else setCell(id, engine, { status: "done", result: d as LiveResult });
      } catch {
        setCell(id, engine, { status: "failed", error: "Lost the connection to the server." });
      }
    }));
  }

  function toggle(key: string) {
    setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key]));
  }

  return (
    <div className="space-y-6">
      {/* Hero + composer */}
      <section className="card relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-linear-to-br from-accent/10 via-transparent to-series-3/10" />
        <div className="relative space-y-5 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Live check</h2>
              <p className="mt-1 max-w-xl text-sm text-ink-2">
                Ask ChatGPT and Claude anything, right now, and see the full answer with <strong className="font-medium text-ink">{brand}</strong> and its competitors highlighted.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink-2" title="Results stay in this browser tab only. Closing or reloading the page clears them.">
              <LockIcon className="size-3.5" /> Private · nothing is saved
            </span>
          </div>

          <form
            onSubmit={(e) => { e.preventDefault(); run(); }}
            className="rounded-xl border border-line bg-surface shadow-sm focus-within:border-accent"
          >
            <label htmlFor="live-prompt" className="sr-only">Question to ask</label>
            <textarea
              id="live-prompt"
              value={prompt}
              maxLength={MAX}
              rows={3}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); run(); } }}
              placeholder={`Ask what a buyer would ask, e.g. “${examples[0]}”`}
              className="block w-full resize-y rounded-t-xl bg-transparent px-4 py-3 text-[0.9375rem] text-ink placeholder:text-muted focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2">
              <span className="text-xs tabular-nums text-muted">{prompt.length}/{MAX} · Ctrl+Enter to run</span>
              <button type="submit" disabled={!prompt.trim() || !picked.length || busy} className="btn-primary px-4">
                {busy ? <Spinner /> : <PlayIcon />} {busy ? "Running…" : `Ask ${picked.length || ""} engine${picked.length === 1 ? "" : "s"}`}
              </button>
            </div>
          </form>

          <div className="flex flex-wrap gap-2">
            {examples.map((x) => (
              <button key={x} type="button" onClick={() => setPrompt(x)} className="rounded-full border border-line bg-surface px-3 py-1 text-xs text-ink-2 hover:border-accent hover:text-ink">
                {x}
              </button>
            ))}
          </div>

          {/* Engine picker */}
          {loadError ? (
            <p className="rounded-lg bg-critical-wash p-3 text-sm text-critical-ink">{loadError}</p>
          ) : !engines ? (
            <p className="flex items-center gap-2 text-sm text-ink-2"><Spinner /> Loading engines…</p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-3">
              {GROUPS.map((g) => {
                const list = engines.filter((e) => e.kind === g.kind);
                if (!list.length) return null;
                return (
                  <fieldset key={g.kind} className="space-y-2">
                    <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">{g.title}</legend>
                    <p className="-mt-1 mb-2 text-xs text-muted">{g.hint}</p>
                    {list.map((e) => {
                      const on = picked.includes(e.key);
                      return (
                        <button
                          key={e.key}
                          type="button"
                          disabled={!e.available}
                          aria-pressed={on}
                          onClick={() => toggle(e.key)}
                          title={e.available ? undefined : e.reason}
                          className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed ${on ? "border-accent bg-accent/10" : "border-line bg-surface hover:bg-surface-2"} ${e.available ? "" : "opacity-60"}`}
                        >
                          <span className={`grid size-5 shrink-0 place-items-center rounded border ${on ? "border-accent bg-accent text-accent-ink" : "border-line"}`}>
                            {on && <CheckIcon className="size-3.5" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium">{e.label.split(" · ")[0]}</span>
                            <span className="block truncate text-xs text-muted">{e.available ? `Cost ${e.cost}` : e.reason}</span>
                          </span>
                        </button>
                      );
                    })}
                  </fieldset>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Results */}
      {current ? (
        <section className="space-y-4" aria-label="Results">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Question</p>
              <p className="mt-0.5 text-base font-medium">“{current.prompt}”</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {current.engines.map((k) => {
                const c = current.cells[k];
                const label = byKey(k)?.label.split(" · ")[0] ?? k;
                const v = c?.status === "done" ? verdict(c.result) : c?.status === "failed" ? { tone: "bad", text: "Failed" } : null;
                return (
                  <span key={k} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs">
                    <span className="font-medium">{label}</span>
                    {v ? (
                      <span className={v.tone === "good" ? "text-good-ink" : v.tone === "bad" ? "text-critical-ink" : "text-ink-2"}>{v.text}</span>
                    ) : <Spinner className="size-3" />}
                  </span>
                );
              })}
            </div>
          </div>

          <div className={`grid gap-4 ${current.engines.length > 1 ? "xl:grid-cols-2" : ""}`}>
            {current.engines.map((k) => {
              const e = byKey(k);
              const c = current.cells[k];
              return e && c ? <ResultCard key={`${current.id}-${k}`} engine={e} cell={c} prompt={current.prompt} /> : null;
            })}
          </div>

          {runs.length > 1 && (
            <div className="card p-4">
              <h3 className="mb-2 text-sm font-semibold">Earlier in this session</h3>
              <ul className="divide-y divide-line">
                {runs.map((r) => (
                  <li key={r.id}>
                    <button
                      onClick={() => setViewing(r.id)}
                      className={`flex w-full items-center justify-between gap-3 py-2 text-left text-sm ${r.id === current.id ? "font-medium text-ink" : "text-ink-2 hover:text-ink"}`}
                    >
                      <span className="truncate">{r.prompt}</span>
                      <span className="shrink-0 text-xs tabular-nums text-muted">{r.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ) : (
        <section className="card grid place-items-center gap-3 px-6 py-14 text-center">
          <div className="flex gap-2">
            {(engines ?? []).filter((e) => e.available).slice(0, 4).map((e) => <KindBadge key={e.key} kind={e.kind} label={e.label.split(" · ")[0]} />)}
          </div>
          <p className="max-w-md text-sm text-ink-2">
            Pick the engines, type a question your buyers would ask, and compare the answers side by side.
            We highlight where <strong className="font-medium text-ink">{brand}</strong> ({domain}) appears and which sites each AI trusts.
          </p>
        </section>
      )}
    </div>
  );
}
