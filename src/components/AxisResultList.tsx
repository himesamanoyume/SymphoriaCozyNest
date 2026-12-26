import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { useVirtualizer } from '@tanstack/react-virtual';
import { MARK_ICON } from '../logic/icons';
import { showHint } from '../ui/Hint';

export function markChanges(before: Record<string, number>, after: Record<string, number>) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .map(element => ({ element, from: before[element] ?? 0, to: after[element] ?? 0 }))
    .filter(change => change.from !== change.to);
}

export function MarkChangeChips({ changes }: { changes: ReturnType<typeof markChanges> }) {
  return <>{changes.map(({ element, from, to }) => <span key={element}
    className={`mark-chip axis-mark-chip ${to < from ? 'spend' : 'gain'}`}
    onClick={event => showHint(`${element}印记 ${from} → ${to}`, event.currentTarget)}>
    {MARK_ICON[element] && <img className="mark-icon" src={MARK_ICON[element]} alt="" loading="lazy" />}
    {element}<b>{to < from ? '−' : '+'}{Math.abs(to - from)}</b>
  </span>)}</>;
}

export function HeldMarks({ marks }: { marks: Record<string, number> }) {
  const held = Object.entries(marks).filter(([, count]) => count > 0);
  return <span className="axis-result-held" role="note" onClick={event => showHint('这一段结算后当前持有的印记', event.currentTarget)}>
    <span className="axis-result-held-label">持有</span>
    {held.length ? held.map(([element, count]) => <span key={element} className="axis-held-chip">
      {MARK_ICON[element] && <img className="mark-icon" src={MARK_ICON[element]} alt="" loading="lazy" />}
      {element}<b>{count}</b>
    </span>) : <span className="axis-result-held-empty">—</span>}
  </span>;
}

/** 「输出轴结算」最多显示 20 行，超出时整块区域滚动（滚动条只在 >20 行时出现）。 */
export const AXIS_RESULT_MAX_ROWS = 20;

interface WindowProps<T> {
  rows: readonly T[];
  renderRow: (row:T) => ReactNode;
}

const BUFFER = 50;
const GAP = 3;
const ESTIMATE = 48;

/** 先确定窗口再构造行，印记换行和容器宽度变化由实际尺寸校正。 */
function WindowedResults<T>({ rows, renderRow }: WindowProps<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const windowed = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length, getScrollElement: () => ref.current,
    estimateSize: () => ESTIMATE, gap: GAP, overscan: BUFFER,
    initialRect: { width: 0, height: AXIS_RESULT_MAX_ROWS * (ESTIMATE + GAP) },
    anchorTo: 'end', directDomUpdates: true, directDomUpdatesMode: 'position',
    measureElement: (node, entry) => entry?.borderBoxSize[0]?.blockSize ?? node.getBoundingClientRect().height,
  });
  useLayoutEffect(() => {
    const list = ref.current!;
    const style = getComputedStyle(list);
    const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    let width = list.clientWidth;
    const measure = () => {
      const items = Array.from(list.querySelectorAll<HTMLElement>('.axis-result-item'));
      if (!items.length) return;
      // 只测当前窗口，首屏按原有的前 20 行限高；在中部换宽度时按当地 20 行重算。
      const heights = items.map(item => item.getBoundingClientRect().height);
      const shown = heights.slice(0, AXIS_RESULT_MAX_ROWS);
      list.style.maxHeight = `${Math.ceil(shown.reduce((a,b)=>a+b,0) + (shown.length-1)*GAP + padding)}px`;
      windowed.measure();
      items.forEach((item,i) => windowed.resizeItem(Number(item.dataset.index), heights[i]));
    };
    measure();
    // 重算会触发末尾锚定和行高校正；通过虚拟列表重置，避免旧偏移随后覆盖 scrollTop。
    windowed.scrollToOffset(0);
    const resize = new ResizeObserver(() => {
      if (width === list.clientWidth) return;
      width = list.clientWidth;
      measure();
    });
    resize.observe(list);
    return () => resize.disconnect();
  }, [rows, windowed]);
  return <div className="axis-result axis-result-window" ref={ref} role="list">
    <div className="axis-result-space" ref={windowed.containerRef}>
      {windowed.getVirtualItems().map(item => <div key={item.key} ref={windowed.measureElement}
        className="axis-result-item" data-index={item.index} role="listitem" aria-posinset={item.index+1} aria-setsize={rows.length}>
        {renderRow(rows[item.index])}
      </div>)}
    </div>
  </div>;
}

export default function AxisResultList<T>(props: WindowProps<T> | { rows: ReactNode[] }) {
  if (!('renderRow' in props)) return <MeasuredResults rows={props.rows} />;
  if (props.rows.length <= AXIS_RESULT_MAX_ROWS + BUFFER) return <MeasuredResults rows={props.rows.map(props.renderRow)} />;
  return <WindowedResults {...props} />;
}

/**
 * 行高随内容变化（名字换行、印记换行），所以不在 CSS 里写死 20 行的高度：
 * 渲染后量出前 20 行的实际高度当 max-height，行数 ≤ 20 时清掉高度、不出滚动条。
 * 内边距也算进去：行的高亮边框画在框外，要有缝才不会被滚动区裁掉。
 */
function MeasuredResults({ rows }: {rows:ReactNode[]}) {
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
