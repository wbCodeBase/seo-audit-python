import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { callGeo } from "@/lib/geo-api";

export const maxDuration = 300;

// One audit can take ~4 minutes, so a call starts another only while it's
// early. Runs hourly: whatever isn't reached is still due next hour, and a
// call with nothing due costs one database query.
const START_NEXT_WITHIN_MS = 60_000;

/**
 * Scheduled site audits (VPS scheduler / Vercel Cron, hourly). Audits enabled
 * clients whose weekly or monthly audit is due, one at a time (each is a
 * full crawl). "Authorization: Bearer <CRON_SECRET>".
 */
function authorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const plan = await callGeo({ action: "site_audit_plan" });
  if (!plan.body.ok) return NextResponse.json(plan.body, { status: 500 });
  const clients = (plan.body.clients as { id: number; name: string }[]) ?? [];
  const started = Date.now();
  const summary: Record<string, unknown>[] = [];
  for (const c of clients) {
    if (summary.length && Date.now() - started > START_NEXT_WITHIN_MS) break;
    const r = await callGeo({ action: "site_audit_run", client_id: c.id, trigger: "cron" });
    summary.push({ client: c.name, ok: r.body.ok, score: r.body.score, pages: r.body.pages, error: r.body.error });
  }
  return NextResponse.json({ ok: true, due: clients.length, audited: summary.length, clients: summary });
}
