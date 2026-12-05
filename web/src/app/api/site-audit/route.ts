import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { callGeo } from "@/lib/geo-api";

// A 100-page crawl plus link checks takes 1–4 minutes.
export const maxDuration = 300;

/** "Run audit" on the Site audit page: admins and this client's managers
 *  (checked in the database). The engine refuses clients an admin hasn't
 *  enabled, and a second audit while one is running. */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 });
  }
  const clientId = typeof body.client_id === "number" && Number.isInteger(body.client_id) && body.client_id > 0 ? body.client_id : null;
  if (!clientId) return NextResponse.json({ ok: false, error: "client_id required." }, { status: 400 });
  const { data: can, error } = await supabase.rpc("can_manage_client", { cid: clientId });
  if (error || can !== true) {
    return NextResponse.json({ ok: false, error: "Only admins and this client's managers can run site audits." }, { status: 403 });
  }
  const { status, body: result } = await callGeo({ action: "site_audit_run", client_id: clientId, trigger: "manual" });
  return NextResponse.json(result, { status: status >= 200 && status < 600 ? status : 502 });
}
