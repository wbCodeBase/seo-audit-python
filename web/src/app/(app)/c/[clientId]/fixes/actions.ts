"use server";

import { revalidatePath } from "next/cache";
import { canEdit, getViewer } from "@/lib/auth";
import { friendlyError, type ActionResult } from "@/lib/action-result";
import { createClient } from "@/lib/supabase/server";
import type { FixStatus } from "@/lib/types";

const STATUSES = new Set<FixStatus>(["open", "in_progress", "done", "ignored"]);

/** Mark a fix open / in progress / done / ignored. Editors and up; the
 *  database also enforces it (RLS + column grants on fixes). */
export async function setFixStatus(clientId: number, fixId: number, status: FixStatus): Promise<ActionResult> {
  const viewer = await getViewer();
  if (!canEdit(viewer, clientId)) return { error: "You don't have permission to change this client's fixes." };
  if (!STATUSES.has(status)) return { error: "Unknown status." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("fixes")
    .update({ status, status_changed_at: new Date().toISOString() })
    .eq("id", fixId)
    .eq("client_id", clientId);
  if (error) return { error: friendlyError(error) };
  revalidatePath(`/c/${clientId}`, "layout");
  return { ok: "Saved." };
}
