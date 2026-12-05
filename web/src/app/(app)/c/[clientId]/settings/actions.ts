"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { friendlyError, type ActionResult } from "@/lib/action-result";
import { createClient } from "@/lib/supabase/server";
import { ENGINE_KEYS } from "@/lib/types";
import { VISIBLE_ENGINES } from "@/lib/features";

const cleanDomain = (v: string) =>
  v.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];

export async function updateClient(clientId: number, _: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const domain = cleanDomain(String(formData.get("domain") ?? ""));
  const brand = String(formData.get("brand") ?? "").trim() || null;
  const aliases = String(formData.get("aliases") ?? "")
    .split(",").map((a) => a.trim()).filter(Boolean).slice(0, 20);
  if (!name || !domain.includes(".")) return { error: "Enter a name and a domain like example.com." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("clients")
    .update({ name, domain, brand, aliases, updated_at: new Date().toISOString() })
    .eq("id", clientId);
  if (error) return { error: friendlyError(error) };
  revalidatePath("/", "layout");
  return { ok: "Saved. Changes apply from the next run." };
}

/** Which engines this client is tracked on, and its monthly spending cap. */
export async function updateTracking(clientId: number, _: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin();
  const picked = formData.getAll("engines").map(String).filter((e) => ENGINE_KEYS.includes(e));
  if (picked.length === 0) return { error: "Choose at least one engine." };
  const rawBudget = String(formData.get("budget") ?? "").trim();
  const budget = rawBudget === "" ? null : Number(rawBudget);
  if (budget != null && (!Number.isFinite(budget) || budget < 0 || budget > 100000)) {
    return { error: "Budget must be a dollar amount, or empty for no cap." };
  }
  const supabase = await createClient();
  const { error } = await supabase.from("clients").update({
    engines: VISIBLE_ENGINES.every((e) => picked.includes(e.key)) ? [] : picked,
    monthly_budget_usd: budget,
    updated_at: new Date().toISOString(),
  }).eq("id", clientId);
  if (error) return { error: friendlyError(error) };
  revalidatePath(`/c/${clientId}`, "layout");
  return { ok: "Saved. The next run uses these engines and stops before passing the budget." };
}

/** Technical / SEO site audit for this client: on/off (admins only), page
 *  limit and how often the scheduled audit runs. */
export async function updateSiteAudit(clientId: number, _: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin();
  const enabled = formData.get("enabled") === "on";
  const maxPages = Number(formData.get("max_pages"));
  const frequency = String(formData.get("frequency") ?? "weekly");
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 100) return { error: "Pages must be a whole number from 1 to 100." };
  if (!["off", "weekly", "monthly"].includes(frequency)) return { error: "Choose how often to audit." };
  const supabase = await createClient();
  const { error } = await supabase.from("clients").update({
    site_audit_enabled: enabled,
    site_audit_max_pages: maxPages,
    site_audit_frequency: frequency,
    updated_at: new Date().toISOString(),
  }).eq("id", clientId);
  if (error) {
    if (/site_audit/.test(error.message ?? "")) return { error: "Run the database update first (alembic upgrade head)." };
    return { error: friendlyError(error) };
  }
  revalidatePath("/", "layout");
  return { ok: enabled ? "Saved. Site audit is on: run the first audit from the Site audit page." : "Saved. Site audit is off." };
}
