import { hexGeometry, shortAxisName, type HexAxis } from "./hexGeometry";

type Axis = HexAxis;

/** 多边形默认表示因子增量；传入 ranges 时按各项下限/上限归一显示实际六维数值。 */
export default function PetHexagon({ axes, deltas, goals, grades, totals, ranges }: {
  axes: Axis[];
  deltas: Record<string, number>;
  goals?: Record<string, number>;
  grades?: Record<string, string | null>;
  /** 有值时图上写当前培养的常驻总值，否则写因子加成 */
  totals?: Record<string, number>;
  /** 排轴直接填写模式：每项的下限/上限，按实际数值归一绘制而不是看因子增量。 */
  ranges?: Record<string, { min: number; max: number }>;
}) {
  const cx = 100;
  const cy = 86;
  const radius = 46;
  const labelRadius = 66;
  const { at, ring, anchor } = hexGeometry(axes, { cx, cy, labelRadius });
  const max = Math.max(1, ...axes.map((a) => Math.abs(deltas[a.id] ?? 0)));
  const fmt = (id: string, value: number) => {
    const shown = id === "7" ? (value / 100).toLocaleString("zh-CN", { maximumFractionDigits: 1 }) + "%" : Math.round(value).toLocaleString("zh-CN");
    return `${value > 0 ? "+" : ""}${shown}`;
  };
  /** 总值没有正负号，暴击率仍然按百分比显示。 */
  const fmtFixed = (id: string, value: number) =>
    id === "7"
      ? `${(value / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}%`
      : Math.round(value).toLocaleString("zh-CN");
  const shareOf = (id: string): number => {
    if (ranges) {
      const range = ranges[id];
      const total = totals?.[id] ?? 0;
      if (!range || range.max <= range.min) return range && total >= range.max ? 1 : 0;
      return (total - range.min) / (range.max - range.min);
    }
    const scale = goals ? goals[id] ?? 0 : max;
    return scale > 0 ? (deltas[id] ?? 0) / scale : 0;
  };
  const shape = axes.map((a, i) => at(i, Math.min(1, Math.max(0, shareOf(a.id))) * radius).join(",")).join(" ");

  return (
    <svg className="pet-hexagon" viewBox="0 0 200 180" role="img" aria-label={
      ranges ? "六维实际数值（按各项下限与上限限定）" : goals ? "当前六维相对于目标的完成度" : "所选因子对六维的影响"
    }>
      {[radius, radius * 0.66, radius * 0.33].map((r) => (
        <polygon key={r} points={ring(r)} fill="none" stroke="var(--border-soft)" strokeWidth={0.8} />
      ))}
      {axes.map((a, i) => {
        const [x, y] = at(i, radius);
        return <line key={a.id} x1={cx} y1={cy} x2={x} y2={y} stroke="var(--border-soft)" strokeWidth={0.8} />;
      })}
      {(ranges || goals || max > 1) && <polygon points={shape} fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth={1.2} />}
      {axes.map((a, i) => {
        const [x, y] = at(i, labelRadius);
        const value = deltas[a.id] ?? 0;
        const grade = grades?.[a.id] ?? null;
        const total = totals?.[a.id];
        const colorBasis = ranges && total !== undefined ? total - (ranges[a.id]?.min ?? 0) : value;
        const shown = goals
          ? (goals[a.id] > 0 && a.id in deltas ? `${Math.round(value / goals[a.id] * 100)}%` : "—")
          : total !== undefined
            ? fmtFixed(a.id, total)
            : (value === 0 ? "—" : fmt(a.id, value));
        return (
          <g key={a.id}>
            <text x={x} y={y - 2} textAnchor={anchor(x)} fontSize={8} fill="var(--fg-faint)">{shortAxisName(a.name)}</text>
            <text x={x} y={y + 9} textAnchor={anchor(x)} fontSize={10} fontWeight={700} fill={colorBasis > 0 ? "var(--accent)" : colorBasis < 0 ? "var(--danger, #e06c75)" : "var(--fg-faint)"}>
              {shown}
            </text>
            {grade && (
              <text x={x} y={y + 19} textAnchor={anchor(x)} fontSize={8.5} fontWeight={700}
                className={`potential-grade grade-${grade}`} fill="currentColor">
                {grade}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
