import { requireClient } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { RunNow } from "@/components/run-now";
import { ExternalIcon } from "@/components/shell/icons";

export default async function ClientLayout(props: LayoutProps<"/c/[clientId]">) {
  const { clientId } = await props.params;
  const { client, editable, manageable } = await requireClient(clientId);

  let activeQuestions = 0;
  if (manageable) {
    const supabase = await createClient();
    const { count } = await supabase
      .from("questions")
      .select("id", { count: "exact", head: true })
      .eq("client_id", client.id)
      .eq("active", true);
    activeQuestions = count ?? 0;
  }

  let hue = 0;
  for (const ch of client.name) hue = (hue * 31 + ch.charCodeAt(0)) % 360;

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden
              className="grid size-11 shrink-0 place-items-center rounded-xl text-lg font-semibold text-white shadow-card"
              style={{ background: `linear-gradient(135deg, hsl(${hue} 60% 50%), hsl(${(hue + 40) % 360} 60% 42%))` }}
            >
              {(client.name.trim()[0] ?? "?").toUpperCase()}
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-semibold tracking-tight">{client.name}</h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-ink-2">
                <a href={`https://${client.domain}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-accent">
                  {client.domain} <ExternalIcon className="size-3" />
                </a>
                {client.brand && <span className="chip">Brand: {client.brand}</span>}
                {!editable && <span className="chip">View only</span>}
              </div>
            </div>
          </div>
        </div>
        {manageable && (
          <div className="flex justify-end">
            <RunNow clientId={client.id} activeQuestions={activeQuestions} />
          </div>
        )}
      </header>
      {props.children}
    </div>
  );
}
