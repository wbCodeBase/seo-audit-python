import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireClient } from "@/lib/auth";
import { LiveCheck } from "@/components/live/live-check";

export const metadata: Metadata = { title: "Live check" };

export default async function LivePage(props: PageProps<"/c/[clientId]/live">) {
  const { clientId } = await props.params;
  const { client, manageable } = await requireClient(clientId);
  if (!manageable) redirect(`/c/${client.id}`);
  return <LiveCheck clientId={client.id} brand={client.brand || client.name} domain={client.domain} />;
}
