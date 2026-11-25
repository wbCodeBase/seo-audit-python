import { Fragment, type ReactNode } from "react";
import type { LiveEntity } from "./types";

/**
 * Renders an AI answer (markdown from the APIs, plain text from the browser)
 * as readable blocks, with the client's brand and competitors highlighted.
 * Text is never injected as HTML — every piece is a React text node.
 */
type Term = { kind: "you" | "competitor"; name: string };

function buildMatcher(entities: LiveEntity[]) {
  const lookup = new Map<string, Term>();
  for (const e of entities) {
    for (const a of e.aliases) {
      const k = a.trim().toLowerCase();
      if (k.length >= 2 && !(lookup.has(k) && lookup.get(k)!.kind === "you")) lookup.set(k, { kind: e.type, name: e.name });
    }
  }
  if (!lookup.size) return null;
  const alts = [...lookup.keys()].sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return { re: new RegExp(`(?<![a-z0-9])(${alts.join("|")})(?![a-z0-9])`, "gi"), lookup };
}

type Matcher = ReturnType<typeof buildMatcher>;

function highlight(text: string, m: Matcher, key: string): ReactNode[] {
  if (!m) return [text];
  const out: ReactNode[] = [];
  let last = 0;
  m.re.lastIndex = 0;
  for (let hit = m.re.exec(text); hit; hit = m.re.exec(text)) {
    const term = m.lookup.get(hit[0].toLowerCase());
    if (!term) continue;
    if (hit.index > last) out.push(text.slice(last, hit.index));
    out.push(
      <mark
        key={`${key}-${hit.index}`}
        title={term.kind === "you" ? "Your brand" : `Competitor: ${term.name}`}
        className={term.kind === "you"
          ? "rounded bg-accent/15 px-0.5 font-semibold text-ink ring-1 ring-accent/30"
          : "rounded bg-series-2/15 px-0.5 text-ink ring-1 ring-series-2/30"}
      >
        {hit[0]}
      </mark>,
    );
    last = hit.index + hit[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function inline(raw: string, m: Matcher, key: string): ReactNode[] {
  // Keep link text, drop link targets; split on **bold**.
  const text = raw.replace(/\[([^\]]+)\]\((?:https?:)?[^)]*\)/g, "$1").replace(/`([^`]+)`/g, "$1");
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4
      ? <strong key={`${key}-b${i}`} className="font-semibold">{highlight(part.slice(2, -2), m, `${key}-b${i}`)}</strong>
      : <Fragment key={`${key}-t${i}`}>{highlight(part, m, `${key}-t${i}`)}</Fragment>,
  );
}

type Block =
  | { t: "h"; text: string }
  | { t: "p"; text: string }
  | { t: "ul" | "ol"; items: string[] }
  | { t: "table"; rows: string[] };

function blocks(text: string): Block[] {
  const out: Block[] = [];
  for (const line of text.replace(/\r/g, "").split("\n")) {
    const s = line.trim();
    const prev = out[out.length - 1];
    if (!s || /^-{3,}$/.test(s)) continue;
    const h = s.match(/^#{1,6}\s+(.*)$/);
    const ul = s.match(/^[-*•]\s+(.*)$/);
    const ol = s.match(/^\d+[.)]\s+(.*)$/);
    if (h) {
      out.push({ t: "h", text: h[1] });
    } else if (ul) {
      if (prev?.t === "ul") prev.items.push(ul[1]);
      else out.push({ t: "ul", items: [ul[1]] });
    } else if (ol) {
      if (prev?.t === "ol") prev.items.push(ol[1]);
      else out.push({ t: "ol", items: [ol[1]] });
    } else if (s.startsWith("|") || s.includes("\t")) {
      if (/^\|?[\s:|-]+\|?$/.test(s)) continue; // markdown table divider
      if (prev?.t === "table") prev.rows.push(s);
      else out.push({ t: "table", rows: [s] });
    } else {
      out.push({ t: "p", text: s });
    }
  }
  return out;
}

export function AnswerText({ text, entities }: { text: string; entities: LiveEntity[] }) {
  const m = buildMatcher(entities);
  if (!text.trim()) return <p className="text-sm text-muted">The engine returned no text.</p>;
  return (
    <div className="space-y-3 text-[0.9375rem] leading-relaxed text-ink">
      {blocks(text).map((b, i) => {
        const k = `blk${i}`;
        if (b.t === "h") return <h4 key={k} className="pt-1 text-sm font-semibold text-ink">{inline(b.text, m, k)}</h4>;
        if (b.t === "p") return <p key={k}>{inline(b.text, m, k)}</p>;
        if (b.t === "table") {
          const rows = b.rows.map((r) => r.replace(/^\||\|$/g, "").split(/\||\t/).map((c) => c.trim()));
          return (
            <div key={k} className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-sm">
                <tbody>
                  {rows.map((cells, ri) => (
                    <tr key={ri} className={ri === 0 ? "bg-surface-2 font-medium" : "border-t border-line"}>
                      {cells.map((c, ci) => <td key={ci} className="px-3 py-1.5 align-top">{inline(c, m, `${k}-${ri}-${ci}`)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        const List = b.t === "ul" ? "ul" : "ol";
        return (
          <List key={k} className={`space-y-1.5 pl-5 ${b.t === "ul" ? "list-disc" : "list-decimal"} marker:text-muted`}>
            {b.items.map((it, j) => <li key={j}>{inline(it, m, `${k}-${j}`)}</li>)}
          </List>
        );
      })}
    </div>
  );
}
