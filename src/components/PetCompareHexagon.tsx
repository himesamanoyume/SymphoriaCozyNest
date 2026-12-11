import { hexGeometry, shortAxisName, type HexAxis } from "./hexGeometry";

type Axis = HexAxis;

const raw = (_id: string, value: number) => Math.round(value).toLocaleString('zh-CN');

/** 当前与目标两条六维轮廓；数值直接显示面板值，不再用百分比。 */
export default function PetCompareHexagon({ axes, current, target }: {
  axes: Axis[];
  current: Record<string, number>;
  target: Record<string, number>;
}) {
  const cx = 110, cy = 100, radius = 62, labelRadius = 84;
  const { at, ring, anchor } = hexGeometry(axes, { cx, cy, labelRadius });
  const max = Math.max(1, ...axes.flatMap(a => [current[a.id] ?? 0, target[a.id] ?? 0]));
  const points = (values: Record<string, number>) => axes.map((a, i) => {
    const share = max > 0 ? (values[a.id] ?? 0) / max : 0;
    return at(i, Math.min(1, Math.max(0, share)) * radius).join(',');
  }).join(' ');
  return <div className="note-hex-wrap">
    <svg className="note-hex" viewBox="-15 -5 250 210" role="img" aria-label="当前与目标的六维对比">
      {[radius, radius * .66, radius * .33].map(r => <polygon key={r} points={ring(r)} fill="none" stroke="var(--border-soft)" strokeWidth={.8} />)}
      {axes.map((a, i) => {
        const [x, y] = at(i, radius);
        return <line key={a.id} x1={cx} y1={cy} x2={x} y2={y} stroke="var(--border-soft)" strokeWidth={.8} />;
      })}
      <polygon points={points(current)} fill="color-mix(in srgb, var(--info) 18%, transparent)" stroke="var(--info)" strokeWidth={1.4} />
      <polygon points={points(target)} fill="color-mix(in srgb, var(--accent) 16%, transparent)" stroke="var(--accent)" strokeWidth={1.6} />
      {axes.map((a, i) => {
        const [x, y] = at(i, labelRadius);
        return <g key={a.id}>
          <text x={x} y={y - 3} textAnchor={anchor(x)} fontSize={9} fill="var(--fg-faint)">{shortAxisName(a.name)}</text>
          <text x={x} y={y + 8} textAnchor={anchor(x)} fontSize={9} fill="var(--fg-soft)">{raw(a.id, current[a.id] ?? 0)} / {raw(a.id, target[a.id] ?? 0)}</text>
        </g>;
      })}
    </svg>
    <div className="note-hex-legend"><span><i className="cur" />当前</span><span><i className="tgt" />目标</span></div>
  </div>;
}
