import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

/** 「输出轴结算」最多显示 20 行，超出时整块区域滚动（滚动条只在 >20 行时出现）。 */
export const AXIS_RESULT_MAX_ROWS = 20;

interface Props {
  rows: ReactNode[];
}

/**
 * 行高随内容变化（名字换行、印记换行），所以不在 CSS 里写死 20 行的高度：
 * 渲染后量出前 20 行的实际高度当 max-height，行数 ≤ 20 时清掉高度、不出滚动条。
 * 内边距也算进去：行的高亮边框画在框外，要有缝才不会被滚动区裁掉。
 */
export default function AxisResultList({ rows }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  const clamp = () => {
    const element = ref.current;
    if (!element) return;
    const items = Array.from(element.querySelectorAll<HTMLElement>(".axis-result-row"));
    if (items.length <= AXIS_RESULT_MAX_ROWS) {
      element.style.maxHeight = "";
      return;
    }
    const style = getComputedStyle(element);
    const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const first = items[0].getBoundingClientRect();
    const last = items[AXIS_RESULT_MAX_ROWS - 1].getBoundingClientRect();
    element.style.maxHeight = `${Math.ceil(last.bottom - first.top + padding)}px`;
  };

  useLayoutEffect(clamp, [rows]);
  useEffect(() => {
    window.addEventListener("resize", clamp);
    return () => window.removeEventListener("resize", clamp);
  }, []);

  return (
    <div className="axis-result" ref={ref}>
      {rows}
    </div>
  );
}
