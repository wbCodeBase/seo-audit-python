"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ComponentType } from "react";
import type { MemberRole } from "@/lib/types";
import { REAL_VIEW_ENABLED } from "@/lib/features";
import {
  AnswerIcon, AuditIcon, BuildingIcon, ChartIcon, ChevronIcon, CloseIcon, CoinIcon, CompareIcon, GearIcon, GridIcon,
  LogoutIcon, MenuIcon, PulseIcon, QuestionIcon, ShieldIcon, TargetIcon, UsersIcon,
} from "./icons";
import { ThemeToggle } from "./theme-toggle";

type Item = { href: string; label: string; icon: ComponentType<{ className?: string }>; badge?: number; exact?: boolean };

export interface SidebarProps {
  role: "admin" | "client";
  memberRoles: Record<number, MemberRole>;
  clients: { id: number; name: string; domain: string }[];
  openFixes: Record<number, number>;
  /** Clients with the site audit enabled → open site issues (badge). */
  siteAudit: Record<number, number>;
  email: string;
  theme: "light" | "dark";
}

function Avatar({ name, size = "size-7" }: { name: string; size?: string }) {
  let hue = 0;
  for (const ch of name) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span aria-hidden className={`grid ${size} shrink-0 place-items-center rounded-lg text-xs font-semibold text-white`}
      style={{ background: `linear-gradient(135deg, hsl(${hue} 60% 50%), hsl(${(hue + 40) % 360} 60% 42%))` }}>
      {(name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

function ClientPicker({ clients, current }: { clients: SidebarProps["clients"]; current?: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const active = clients.find((c) => c.id === current);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  function go(id: number) {
    const section = current ? pathname.split("/").slice(3).join("/") : "";
    setOpen(false);
    setQ("");
    router.push(`/c/${id}${section ? "/" + section : ""}`);
  }

  const shown = clients.filter((c) => `${c.name} ${c.domain}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 rounded-xl border border-line bg-surface px-2.5 py-2 text-left shadow-card hover:bg-surface-2"
      >
        {active ? <Avatar name={active.name} /> : <span className="grid size-7 place-items-center rounded-lg bg-surface-2 text-muted"><BuildingIcon /></span>}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{active?.name ?? "Select a client"}</span>
          <span className="block truncate text-xs text-muted">{active?.domain ?? `${clients.length} clients`}</span>
        </span>
        <ChevronIcon className="size-4 text-muted" />
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
          {clients.length > 6 && (
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients…"
              className="w-full border-b border-line bg-transparent px-3 py-2 text-sm focus:outline-none" />
          )}
          <ul role="listbox" className="max-h-72 overflow-y-auto p-1">
            {shown.map((c) => (
              <li key={c.id}>
                <button role="option" aria-selected={c.id === current} onClick={() => go(c.id)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-surface-2 ${c.id === current ? "bg-surface-2 font-medium" : ""}`}>
                  <Avatar name={c.name} size="size-6" />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                </button>
              </li>
            ))}
            {!shown.length && <li className="px-2 py-2 text-sm text-muted">No match.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function NavGroup({ title, items, pathname, qs, onNavigate }: {
  title: string; items: Item[]; pathname: string; qs: string; onNavigate: () => void;
}) {
  return (
    <div>
      <p className="eyebrow mb-1.5 px-2.5">{title}</p>
      <ul className="space-y-0.5">
        {items.map((it) => {
          const active = it.exact ? pathname === it.href : pathname === it.href || pathname.startsWith(it.href + "/");
          const Icon = it.icon;
          return (
            <li key={it.href}>
              <Link
                href={it.href + qs}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={`group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors ${active ? "bg-accent/10 font-medium text-accent" : "text-ink-2 hover:bg-surface-2 hover:text-ink"}`}
              >
                <Icon className={`size-4 ${active ? "text-accent" : "text-muted group-hover:text-ink"}`} />
                <span className="flex-1">{it.label}</span>
                {!!it.badge && (
                  <span className={`min-w-5 rounded-full px-1.5 text-center text-[11px] font-semibold tabular-nums ${active ? "bg-accent text-accent-ink" : "bg-critical-wash text-critical-ink"}`}>
                    {it.badge}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Sidebar(props: SidebarProps) {
  const { role, memberRoles, clients, openFixes, siteAudit, email, theme } = props;
  const params = useParams<{ clientId?: string }>();
  const pathname = usePathname();
  const search = useSearchParams();
  const [open, setOpen] = useState(false);
  const clientId = params.clientId ? Number(params.clientId) : undefined;
  const isAdmin = role === "admin";
  const manager = clientId !== undefined && (isAdmin || memberRoles[clientId] === "manager");
  const range = search.get("range");
  const qs = range ? `?range=${range}` : "";

  const base = clientId ? `/c/${clientId}` : "";
  const clientItems: Item[] = clientId ? [
    { href: base, label: "Overview", icon: GridIcon, exact: true },
    { href: `${base}/fixes`, label: "What to fix", icon: TargetIcon, badge: openFixes[clientId] },
    ...(clientId in siteAudit ? [{ href: `${base}/site-audit`, label: "Site audit", icon: AuditIcon, badge: siteAudit[clientId] }] : []),
    { href: `${base}/questions`, label: "Questions", icon: QuestionIcon },
    { href: `${base}/answers`, label: "Answers", icon: AnswerIcon },
    { href: `${base}/competitors`, label: "Competitors", icon: UsersIcon },
    ...(REAL_VIEW_ENABLED ? [{ href: `${base}/compare`, label: "API vs real", icon: CompareIcon }] : []),
    ...(manager ? [{ href: `${base}/live`, label: "Live check", icon: PulseIcon }] : []),
    ...(manager ? [{ href: `${base}/usage`, label: "Usage", icon: CoinIcon }] : []),
    ...(isAdmin ? [{ href: `${base}/settings`, label: "Settings", icon: GearIcon }] : []),
  ] : [];
  const adminItems: Item[] = isAdmin ? [
    { href: "/clients", label: "Clients", icon: BuildingIcon },
    { href: "/admin/users", label: "Users", icon: ShieldIcon },
    { href: "/admin/usage", label: "Spend", icon: ChartIcon },
  ] : clients.length > 1 ? [{ href: "/clients", label: "All clients", icon: BuildingIcon }] : [];

  const panel = (
    <div className="flex h-full flex-col gap-5 overflow-y-auto px-3 py-4">
      <Link href="/" className="flex items-center gap-2 px-1.5">
        <span className="grid size-8 place-items-center rounded-lg bg-linear-to-br from-accent to-series-3 text-sm font-bold text-white shadow-card">AI</span>
        <span className="leading-tight">
          <span className="block text-sm font-semibold">AI Visibility</span>
          <span className="block text-[11px] text-muted">ChatGPT · Claude</span>
        </span>
      </Link>

      {clients.length > 0 && <ClientPicker clients={clients} current={clientId} />}

      <nav aria-label="Main" className="flex flex-1 flex-col gap-5">
        {clientItems.length > 0 && <NavGroup title="Client" items={clientItems} pathname={pathname} qs={qs} onNavigate={() => setOpen(false)} />}
        {adminItems.length > 0 && <NavGroup title={isAdmin ? "Workspace" : "Clients"} items={adminItems} pathname={pathname} qs="" onNavigate={() => setOpen(false)} />}
      </nav>

      <div className="space-y-3 border-t border-line pt-4">
        <ThemeToggle initial={theme} />
        <div className="flex items-center gap-2">
          <Link href="/account" className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-surface-2" title="Account and password">
            <Avatar name={email || "?"} size="size-7" />
            <span className="min-w-0">
              <span className="block truncate text-xs font-medium">{email}</span>
              <span className="block text-[11px] text-muted">{isAdmin ? "Admin" : "Member"}</span>
            </span>
          </Link>
          <form action="/auth/signout" method="post">
            <button className="btn-ghost px-2" title="Sign out" aria-label="Sign out"><LogoutIcon /></button>
          </form>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile top bar */}
      <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-surface/90 px-4 py-2.5 backdrop-blur lg:hidden">
        <button onClick={() => setOpen(true)} className="btn-ghost px-2" aria-label="Open menu"><MenuIcon className="size-5" /></button>
        <span className="text-sm font-semibold">AI Visibility</span>
      </div>

      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 border-r border-line bg-sidebar lg:block">{panel}</aside>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button className="absolute inset-0 bg-black/40" aria-label="Close menu" onClick={() => setOpen(false)} />
          <aside className="relative h-full w-72 max-w-[85%] border-r border-line bg-sidebar shadow-xl">
            <button onClick={() => setOpen(false)} className="btn-ghost absolute right-2 top-3 px-2" aria-label="Close menu"><CloseIcon /></button>
            {panel}
          </aside>
        </div>
      )}
    </>
  );
}
