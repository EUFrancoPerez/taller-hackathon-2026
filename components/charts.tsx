"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const AXIS = { fontSize: 11, fill: "#8a8a93" };
// dataviz reference palette (light). SVG fill attributes don't resolve CSS vars, so use hex.
const SERIES_1 = "#257de0";
const SERIES_2 = "#f47230";

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="mb-2 flex gap-4 text-[11.5px] text-muted">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px]" style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

function TooltipBox({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-line bg-white px-3 py-2 text-[12px] shadow-sm">
      <div className="mb-1 text-muted">{label}</div>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex items-center gap-2 text-ink">
          <span className="h-2 w-2 rounded-[2px]" style={{ background: p.color ?? p.fill }} />
          {p.name}
          <span className="ml-auto pl-3 tabular-nums">{p.value}</span>
        </div>
      ))}
    </div>
  );
}

/** PRs opened vs merged per week. */
export function ThroughputChart({ data }: { data: { week: string; opened: number; merged: number }[] }) {
  return (
    <div>
      <Legend
        items={[
          { label: "Opened", color: SERIES_1 },
          { label: "Merged", color: SERIES_2 },
        ]}
      />
      <div className="h-[180px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barGap={2} barCategoryGap="28%" margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="#f1f1f3" />
            <XAxis dataKey="week" tick={AXIS} axisLine={false} tickLine={false} />
            <YAxis allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} />
            <Tooltip content={<TooltipBox />} cursor={{ fill: "#f6f6f8" }} />
            <Bar dataKey="opened" name="Opened" fill={SERIES_1} radius={[4, 4, 0, 0]} maxBarSize={14} isAnimationActive={false} />
            <Bar dataKey="merged" name="Merged" fill={SERIES_2} radius={[4, 4, 0, 0]} maxBarSize={14} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

const SEVERITY_SERIES = [
  { key: "critical", label: "Critical", color: "#dc3c3d" },
  { key: "high", label: "High", color: "#f18a59" },
  { key: "moderate", label: "Moderate", color: "#fbb315" },
  { key: "low", label: "Low / unrated", color: "#c4c4cc" },
];

/** Findings per ecosystem, stacked by severity (status palette — labelled, never color alone). */
export function SeverityByEcosystemChart({ data }: { data: { ecosystem: string; critical: number; high: number; moderate: number; low: number }[] }) {
  const h = Math.max(120, data.length * 34 + 30);
  return (
    <div>
      <Legend items={SEVERITY_SERIES.map((s) => ({ label: s.label, color: s.color }))} />
      <div style={{ height: h }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" barCategoryGap="30%" margin={{ top: 0, right: 8, left: 8, bottom: 0 }}>
            <CartesianGrid horizontal={false} stroke="#f1f1f3" />
            <XAxis type="number" allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} />
            <YAxis type="category" dataKey="ecosystem" tick={{ ...AXIS, fill: "#52525b" }} axisLine={false} tickLine={false} width={84} />
            <Tooltip content={<TooltipBox />} cursor={{ fill: "#f6f6f8" }} />
            {SEVERITY_SERIES.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                stackId="sev"
                fill={s.color}
                stroke="#ffffff"
                strokeWidth={2}
                radius={i === SEVERITY_SERIES.length - 1 ? [0, 4, 4, 0] : 0}
                maxBarSize={16}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
