interface Axis { id: string; name: string }

/** 六维因子影响图：只画所选因子带来的增量，不暴露奇波本体面板。 */
export default function PetHexagon({ axes, deltas, goals }: { axes: Axis[]; deltas: Record<string, number>; goals?: Record<string, number> }) {
  const cx = 100;
  const cy = 86;
  const radius = 46;
  const labelRadius = 66;
  const n = axes.length;
  const angle = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const at = (i: number, r: number) => [cx + Math.cos(angle(i)) * r, cy + Math.sin(angle(i)) * r] as const;
  const max = Math.max(1, ...axes.map((a) => Math.abs(deltas[a.id] ?? 0)));
  const short = (name: string) => name.replace(/值|率|强度/g, "");
  const fmt = (id: string, value: number) => {
    const shown = id === "7" ? (value / 100).toLocaleString("zh-CN", { maximumFractionDigits: 1 }) + "%" : Math.round(value).toLocaleString("zh-CN");
    return `${value > 0 ? "+" : ""}${shown}`;
  };
  const ring = (r: number) => axes.map((_, i) => at(i, r).join(",")).join(" ");
  const shape = axes.map((a, i) => {
    const scale = goals ? goals[a.id] : max;
    const share = scale > 0 ? (deltas[a.id] ?? 0) / scale : 0;
    return at(i, Math.min(1, Math.max(0, share)) * radius).join(",");
  }).join(" ");

  return (
    <svg className="pet-hexagon" viewBox="0 0 200 180" role="img" aria-label={goals ? "当前六维相对于目标的完成度" : "所选因子对六维的影响"}>
      {[radius, radius * 0.66, radius * 0.33].map((r) => (
        <polygon key={r} points={ring(r)} fill="none" stroke="var(--border-soft)" strokeWidth={0.8} />
      ))}
      {axes.map((a, i) => {
        const [x, y] = at(i, radius);
        return <line key={a.id} x1={cx} y1={cy} x2={x} y2={y} stroke="var(--border-soft)" strokeWidth={0.8} />;
      })}
      {(goals || max > 1) && <polygon points={shape} fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth={1.2} />}
      {axes.map((a, i) => {
        const [x, y] = at(i, labelRadius);
        const anchor = x > cx + 10 ? "start" : x < cx - 10 ? "end" : "middle";
        const value = deltas[a.id] ?? 0;
        return (
          <g key={a.id}>
            <text x={x} y={y - 2} textAnchor={anchor} fontSize={8} fill="var(--fg-faint)">{short(a.name)}</text>
            <text x={x} y={y + 9} textAnchor={anchor} fontSize={10} fontWeight={700} fill={value > 0 ? "var(--accent)" : value < 0 ? "var(--danger, #e06c75)" : "var(--fg-faint)"}>
              {goals ? goals[a.id] > 0 && a.id in deltas ? `${Math.round(value / goals[a.id] * 100)}%` : "—" : value === 0 ? "—" : fmt(a.id, value)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
