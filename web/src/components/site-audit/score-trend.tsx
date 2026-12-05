"use client";

import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";

type Point = { date: string; score: number; issues: number; pages: number };

// One series (overall health score, 0–100) → no legend; the panel title names
// it. Hover shows score, open issues and pages; a table view sits underneath.
export function ScoreTrend({ points }: { points: Point[] }) {
  const data = points.map((p) => ({
    ...p,
    label: new Date(p.date).toLocaleDateString([], { day: "numeric", month: "short" }),
  }));
  return (
    <div>
      <LineChart responsive data={data} style={{ width: "100%", height: 220 }} margin={{ top: 8, right: 16, bottom: 0, left: -16 }}>
        <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" tick={{ fill: "var(--muted)", fontSize: 12 }} tickLine={false} axisLine={{ stroke: "var(--axis)" }} minTickGap={24} />
        <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={{ fill: "var(--muted)", fontSize: 12 }} tickLine={false} axisLine={false} />
        <Tooltip
          cursor={{ stroke: "var(--axis)" }}
          contentStyle={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, fontSize: 12, boxShadow: "0 8px 24px rgba(16,24,40,.12)" }}
          labelStyle={{ color: "var(--ink)", fontWeight: 600 }}
          itemStyle={{ color: "var(--ink-2)" }}
          formatter={(value, _name, item) => {
            const p = item.payload as Point;
            return [`${value} / 100 · ${p.issues} issues · ${p.pages} pages`, "Health score"];
          }}
        />
        <Line type="monotone" dataKey="score" name="Health score" stroke="var(--series-1)" strokeWidth={2}
          dot={{ r: 4, strokeWidth: 0, fill: "var(--series-1)" }} activeDot={{ r: 6, stroke: "var(--surface)", strokeWidth: 2 }}
          isAnimationActive={false} />
      </LineChart>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-xs font-medium text-accent">Show as table</summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="w-full">
            <thead><tr><th className="th">Audit</th><th className="th text-right">Score</th><th className="th text-right">Issues</th><th className="th text-right">Pages</th></tr></thead>
            <tbody>
              {[...data].reverse().map((p) => (
                <tr key={p.date}>
                  <td className="td">{p.label}</td>
                  <td className="td text-right tabular-nums">{p.score}</td>
                  <td className="td text-right tabular-nums">{p.issues}</td>
                  <td className="td text-right tabular-nums">{p.pages}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
