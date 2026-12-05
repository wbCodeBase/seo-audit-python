import type { SiteCategory, SiteSeverity } from "@/lib/types";

export const SEVERITY: Record<SiteSeverity, { label: string; cls: string; dot: string; rank: number }> = {
  critical: { label: "Critical", cls: "bg-critical text-white", dot: "bg-critical", rank: 0 },
  high: { label: "High", cls: "bg-critical-wash text-critical-ink", dot: "bg-critical", rank: 1 },
  medium: { label: "Medium", cls: "bg-warn-wash text-warn-ink", dot: "bg-warn", rank: 2 },
  low: { label: "Low", cls: "bg-surface-2 text-ink-2", dot: "bg-muted", rank: 3 },
};

export const SEVERITIES: SiteSeverity[] = ["critical", "high", "medium", "low"];

export const CATEGORY: Record<SiteCategory, string> = {
  indexing: "Crawling & indexing",
  onpage: "On-page SEO",
  content: "Content",
  links: "Links & redirects",
  performance: "Speed",
  security: "HTTPS & security",
  structured: "Structured data, social & AI",
};

export const CATEGORIES = Object.keys(CATEGORY) as SiteCategory[];

/** Text colour for a 0–100 health score. */
export function scoreTone(v: number | null | undefined) {
  if (v == null) return "text-muted";
  return v >= 85 ? "text-good-ink" : v >= 60 ? "text-warn-ink" : "text-critical-ink";
}

export function scoreStroke(v: number | null | undefined) {
  if (v == null) return "var(--line)";
  return v >= 85 ? "var(--good)" : v >= 60 ? "var(--warn)" : "var(--critical)";
}
