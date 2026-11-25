"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { RefreshIcon } from "@/components/shell/icons";

/** Rebuilds this client's fixes now (normally done nightly). */
export function RefreshFixes({ clientId }: { clientId: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [, startRefresh] = useTransition();

  async function run() {
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/fixes", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: clientId }),
      });
      const d = await res.json().catch(() => ({ ok: false, error: `Unexpected response (${res.status}).` }));
      if (!d.ok) setMsg(String(d.error ?? "Refresh failed."));
      else startRefresh(() => router.refresh());
    } catch {
      setMsg("Couldn't reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      {msg && <span className="text-xs text-critical-ink">{msg}</span>}
      <button onClick={run} disabled={busy} className="btn">
        <RefreshIcon className={`size-4 ${busy ? "animate-spin" : ""}`} /> {busy ? "Analysing…" : "Refresh"}
      </button>
    </div>
  );
}
