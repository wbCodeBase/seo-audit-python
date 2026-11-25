import { ENGINES } from "@/lib/types";

/**
 * Real user view (DataForSEO) is on hold: while off, the UI shows only the
 * API engines (ChatGPT · API, Claude · API) and hides "API vs real", the
 * data-source switch and real-view engine choices. Turn it back on with
 * NEXT_PUBLIC_REAL_VIEW_ENABLED=true (build-time, used by client components too).
 */
export const REAL_VIEW_ENABLED = process.env.NEXT_PUBLIC_REAL_VIEW_ENABLED === "true";

export const VISIBLE_ENGINES = REAL_VIEW_ENABLED ? ENGINES : ENGINES.filter((e) => e.source === "api");
