import { Suspense } from "react";
import { cookies } from "next/headers";
import { getViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Sidebar } from "@/components/shell/sidebar";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const viewer = await getViewer();
  const theme = (await cookies()).get("theme")?.value === "dark" ? "dark" : "light";

  // Open "What to fix" items per client, for the sidebar badge. RLS limits
  // this to the viewer's clients; a missing table (migration not run yet)
  // just means no badges.
  const openFixes: Record<number, number> = {};
  const supabase = await createClient();
  const { data } = await supabase.from("fixes").select("client_id").eq("status", "open").eq("active", true);
  for (const r of data ?? []) openFixes[r.client_id] = (openFixes[r.client_id] ?? 0) + 1;

  // Clients with the site audit on (menu item) and their open site issues
  // (badge). Before migration 0006 these queries fail → no menu item.
  const siteAudit: Record<number, number> = {};
  const [{ data: siteOn }, { data: siteOpen }] = await Promise.all([
    supabase.from("clients").select("id").eq("site_audit_enabled", true),
    supabase.from("site_issues").select("client_id").eq("status", "open").eq("active", true),
  ]);
  for (const c of siteOn ?? []) siteAudit[c.id] = 0;
  for (const r of siteOpen ?? []) if (r.client_id in siteAudit) siteAudit[r.client_id]++;

  return (
    <div className="flex min-h-screen flex-1 flex-col lg:flex-row">
      <Suspense fallback={<aside className="hidden w-64 shrink-0 border-r border-line bg-sidebar lg:block" />}>
        <Sidebar
          role={viewer.role}
          memberRoles={viewer.memberRoles}
          clients={viewer.clients.map(({ id, name, domain }) => ({ id, name, domain }))}
          openFixes={openFixes}
          siteAudit={siteAudit}
          email={viewer.email}
          theme={theme}
        />
      </Suspense>
      <main className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
      </main>
    </div>
  );
}
