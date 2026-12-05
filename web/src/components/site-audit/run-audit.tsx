"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { RefreshIcon } from "@/components/shell/icons";

/** Crawls the client's site now (normally weekly / monthly). One call; the
 *  crawl takes 1–4 minutes, so it shows elapsed time while it waits. */
export function RunAudit({ clientId, maxPages, running }: { clientId: number; maxPages: number; running: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [msg, setMsg] = useState<{ tone: "bad" | "good"; text: string } | null>(null);
  const [, startRefresh] = useTransition();

  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    const id = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);

  async function run() {
    setBusy(true);
    setElapsed(0);
    setMsg(null);
    try {
      const res = await fetch("/api/site-audit", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: clientId }),
      });
      const d = await res.json().catch(() => ({ ok: false, error: `Unexpected response (${res.status}).` }));
      if (!d.ok) setMsg({ tone: "bad", text: String(d.error ?? "The audit failed.") });
      else {
        const parts = [`Score ${d.score}`, `${d.pages} pages`];
        if (d.new) parts.push(`${d.new} new`);
        if (d.resolved) parts.push(`${d.resolved} fixed`);
        if (d.reopened) parts.push(`${d.reopened} came back`);
        setMsg({ tone: "good", text: parts.join(" · ") });
      }
      startRefresh(() => router.refresh());
    } catch {
      setMsg({ tone: "bad", text: "Couldn't reach the server." });
    } finally {
      setBusy(false);
    }
  }

  const label = busy ? `Crawling… ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}` : running ? "Audit running…" : "Run audit";
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {msg && <span className={`text-xs ${msg.tone === "bad" ? "text-critical-ink" : "text-good-ink"}`} role="status">{msg.text}</span>}
      {busy && <span className="text-xs text-muted">Up to {maxPages} pages · usually under a minute, keep this tab open</span>}
      <button onClick={run} disabled={busy || running} className="btn-primary">
        <RefreshIcon className={`size-4 ${busy ? "animate-spin" : ""}`} /> {label}
      </button>
    </div>
  );
}
