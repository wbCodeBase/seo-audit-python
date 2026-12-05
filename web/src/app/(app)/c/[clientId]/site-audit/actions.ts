"use server";

import { revalidatePath } from "next/cache";
import { canEdit, getViewer } from "@/lib/auth";
import { friendlyError, type ActionResult } from "@/lib/action-result";
import { createClient } from "@/lib/supabase/server";
import type { FixStatus } from "@/lib/types";

const STATUSES = new Set<FixStatus>(["open", "in_progress", "done", "ignored"]);

/** Mark a site issue open / in progress / done / ignored. Editors and up;
 *  the database enforces it too (RLS + column grants on site_issues). The
 *  next audit verifies "done": still failing → reopened. */
export async function setSiteIssueStatus(clientId: number, issueId: number, status: FixStatus): Promise<ActionResult> {
  const viewer = await getViewer();
  if (!canEdit(viewer, clientId)) return { error: "You don't have permission to change this client's issues." };
  if (!STATUSES.has(status)) return { error: "Unknown status." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("site_issues")
    .update({ status, status_changed_at: new Date().toISOString() })
    .eq("id", issueId)
    .eq("client_id", clientId);
  if (error) return { error: friendlyError(error) };
  revalidatePath(`/c/${clientId}`, "layout");
  return { ok: "Saved." };
}
