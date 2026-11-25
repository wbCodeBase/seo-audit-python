import type { FixImpact, FixKind, FixStatus } from "@/lib/types";

export const KIND: Record<FixKind, { label: string; short: string; icon: React.ReactNode }> = {
  citation_gap: {
    label: "Get featured", short: "Sources",
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>,
  },
  content_gap: {
    label: "Content gap", short: "Content",
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5M9 13h7M9 17h5" /></svg>,
  },
  losing_ground: {
    label: "Losing ground", short: "Trend",
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden><path d="m3 7 6 6 4-4 8 8" /><path d="M21 11v6h-6" /></svg>,
  },
  crawler_blocked: {
    label: "Technical", short: "Technical",
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>,
  },
};

export const IMPACT: Record<FixImpact, { label: string; cls: string; dot: string }> = {
  high: { label: "High impact", cls: "bg-critical-wash text-critical-ink", dot: "bg-critical" },
  medium: { label: "Medium", cls: "bg-warn-wash text-warn-ink", dot: "bg-warn" },
  low: { label: "Low", cls: "bg-surface-2 text-ink-2", dot: "bg-muted" },
};

export const STATUS: Record<FixStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  done: "Done",
  ignored: "Ignored",
};
