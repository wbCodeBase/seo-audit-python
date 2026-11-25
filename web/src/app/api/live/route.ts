import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { callGeo } from "@/lib/geo-api";

// A browser engine opens a real ChatGPT / Claude window and waits for the
// full answer (up to ~3 min), so give it room. On a VPS there is no cap.
export const maxDuration = 300;

/**
 * Live check backend. Admins, or managers of the client (it can spend API
 * credit), checked in the database. GET ?client_id= lists engines; POST runs
 * one prompt on one engine. Results are returned, never stored.
 */
async function allowed(clientId: number | null) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return { ok: false, status: 401, error: "Not signed in." };
  if (!clientId) return { ok: false, status: 400, error: "client_id required." };
  const { data: can, error } = await supabase.rpc("can_manage_client", { cid: clientId });
  if (error || can !== true) return { ok: false, status: 403, error: "Only admins and this client's managers can use Live check." };
  return { ok: true, status: 200, error: "" };
}

const int = (v: unknown) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
};

export async function GET(request: NextRequest) {
  const gate = await allowed(int(request.nextUrl.searchParams.get("client_id")));
  if (!gate.ok) return NextResponse.json({ ok: false, error: gate.error }, { status: gate.status });
  const { status, body } = await callGeo({ action: "live_engines" });
  return NextResponse.json(body, { status: status >= 200 && status < 600 ? status : 502 });
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 });
  }
  const clientId = int(body.client_id);
  const gate = await allowed(clientId);
  if (!gate.ok) return NextResponse.json({ ok: false, error: gate.error }, { status: gate.status });
  if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 2000) {
    return NextResponse.json({ ok: false, error: "Write a prompt (up to 2,000 characters)." }, { status: 400 });
  }
  if (typeof body.engine !== "string" || !/^[a-z_]{2,30}$/.test(body.engine)) {
    return NextResponse.json({ ok: false, error: "Pick an engine." }, { status: 400 });
  }
  const { status, body: result } = await callGeo({
    action: "live_check", prompt: body.prompt, engine: body.engine, client_id: clientId!,
  });
  return NextResponse.json(result, { status: status >= 200 && status < 600 ? status : 502 });
}
