export interface HexAxis {
  id: string;
  name: string;
}

/** 六维图共用的几何计算：顶点、网格环与文字对齐。 */
export function hexGeometry(
  axes: HexAxis[],
  { cx, cy, labelRadius }: { cx: number; cy: number; labelRadius: number },
) {
  const count = axes.length;
  const angle = (index: number) => -Math.PI / 2 + (index * 2 * Math.PI) / count;
  const at = (index: number, r: number) =>
    [cx + Math.cos(angle(index)) * r, cy + Math.sin(angle(index)) * r] as const;
  const ring = (r: number) => axes.map((_, index) => at(index, r).join(",")).join(" ");
  const anchor = (x: number) => (x > cx + 10 ? "start" : x < cx - 10 ? "end" : "middle");
  return { at, ring, anchor, labelRadius };
}

export const shortAxisName = (name: string) => name.replace(/值|率|强度/g, "");
