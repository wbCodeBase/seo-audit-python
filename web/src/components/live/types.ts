export type EngineKind = "browser" | "api" | "observed";

export interface LiveEngine {
  key: string;
  label: string;
  kind: EngineKind;
  kind_label: string;
  family: string;
  available: boolean;
  reason: string;
  cost: string;
}

export interface LiveEntity {
  type: "you" | "competitor";
  name: string;
  mentioned: boolean;
  position: number | null;
  cited: boolean;
  aliases: string[];
}

export interface LiveCitation {
  position: number;
  url: string;
  domain: string;
  title: string;
}

export interface LiveResult {
  ok: boolean;
  engine: string;
  label: string;
  kind: EngineKind;
  kind_label: string;
  model: string;
  error: string | null;
  duration_s: number;
  answer_text: string;
  grounded: boolean;
  citations: LiveCitation[];
  entities: LiveEntity[];
  client_domain: string;
}

export type CellState =
  | { status: "running"; startedAt: number }
  | { status: "done"; result: LiveResult }
  | { status: "failed"; error: string };

export interface LiveRun {
  id: number;
  prompt: string;
  at: Date;
  engines: string[];
  cells: Record<string, CellState>;
}
