import { BoltIcon, BrowserIcon } from "./icons";
import type { EngineKind } from "./types";

const STYLE: Record<EngineKind, string> = {
  browser: "border-accent/40 bg-accent/10 text-accent",
  observed: "border-good/40 bg-good-wash text-good-ink",
  api: "border-line bg-surface-2 text-ink-2",
};

export function KindBadge({ kind, label }: { kind: EngineKind; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${STYLE[kind]}`}>
      {kind === "api" ? <BoltIcon className="size-3" /> : <BrowserIcon className="size-3" />}
      {label}
    </span>
  );
}
