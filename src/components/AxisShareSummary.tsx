import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from '@tanstack/react-virtual';
import type { AxisGroup, AxisLedgerRow } from "../logic/axis";
import { axisShareParts, type AxisShareDimension, type AxisShareEntry, type AxisSharePart } from "../logic/axisShare";
import { showHint } from "../ui/Hint";

const DIMENSIONS: { id: AxisShareDimension; label: string }[] = [
  { id: "group", label: "伤害组" },
  { id: "skill", label: "技能" },
  { id: "type", label: "类型" },
  { id: "element", label: "元素" },
  { id: "row", label: "每一段" },
];

const pct = (share: number) =>
  share > 0 && share < 0.0001 ? "<0.01%" : `${(share * 100).toFixed(2)}%`;

interface Props {
  entries: AxisShareEntry[];
  rows: AxisLedgerRow[];
  groups: AxisGroup[];
}

function legendItem(part: AxisSharePart, index: number, count: number) {
  return <li key={part.key} aria-posinset={index+1} aria-setsize={count}>
    <i className={`axis-share-dot ${part.tone ? `skill-text-${part.tone}` : ''}`}
      style={part.color ? {background:part.color} : undefined} />
    <span className="axis-share-label" onClick={event => showHint(`${part.label} · ${pct(part.share)}`,event.currentTarget)}>{part.label}</span>
    <b>{pct(part.share)}</b>
    <small>{Math.round(part.damage).toLocaleString('zh-CN')}</small>
  </li>;
}

function LongLegend({ parts, label }: {parts: AxisSharePart[]; label: string}) {
  const ref=useRef<HTMLUListElement>(null);
  const [columns,setColumns]=useState(1);
  const layout=useVirtualizer({count:Math.ceil(parts.length/columns),getScrollElement:()=>ref.current,
    estimateSize:()=>18,overscan:8,initialRect:{width:0,height:168}});
  useLayoutEffect(()=>{layout.scrollToOffset(0);},[layout,parts]);
  useLayoutEffect(()=>{
    const list=ref.current!;
    const resize=new ResizeObserver(()=>setColumns(getComputedStyle(list).gridTemplateColumns.split(' ').length));
    resize.observe(list);
    return ()=>resize.disconnect();
  },[]);
  const items=layout.getVirtualItems();
  const first=items[0]?.index??0, end=first+items.length;
  return <ul className="axis-share-legend axis-share-window" aria-label={`${label}伤害占比明细`} ref={ref}>
    {first>0 && <li aria-hidden="true" className="axis-share-gap" style={{height:first*18-2}} />}
    {parts.slice(first*columns,end*columns).map((part,i)=>legendItem(part,first*columns+i,parts.length))}
    {end<layout.options.count && <li aria-hidden="true" className="axis-share-gap" style={{height:(layout.options.count-end)*18-2}} />}
  </ul>;
}

/** 长轴用一条渐变绘制，命中位置仍按每段的原始占比定位，避免堆叠大量不足一像素的标签。 */
function LongBar({parts,label}: {parts:AxisSharePart[];label:string}) {
  const ref=useRef<HTMLDivElement>(null);
  const tones=useMemo(()=>[...new Set(parts.map(p=>p.tone).filter(Boolean))],[parts]);
  useLayoutEffect(()=>{
    const bar=ref.current!;
    const paint=()=>{
      const colors=new Map(tones.map((tone,i)=>[tone,getComputedStyle(bar.children[i]).color]));
      let end=0;
      const stops=parts.map(part=>{
        const start=end;
        end+=part.share*100;
        return `${part.color??colors.get(part.tone)??'currentColor'} ${start}% ${end}%`;
      });
      bar.style.backgroundImage=`linear-gradient(to right,${stops.join(',')})`;
    };
    paint();
    const theme=new MutationObserver(paint);
    theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
    return ()=>theme.disconnect();
  },[parts,tones]);
  return <div ref={ref} className="axis-share-bar" role="img" aria-label={`${label}伤害占比`} onClick={event=>{
    const rect=event.currentTarget.getBoundingClientRect();
    let fraction=(event.clientX-rect.left)/rect.width;
    const part=parts.find(p=>(fraction-=p.share)<0);
    if (part) showHint(`${part.label} · ${pct(part.share)} · ${Math.round(part.damage).toLocaleString('zh-CN')}`,event.currentTarget);
  }}>{tones.map(tone=><span hidden key={tone} className={`skill-text-${tone}`} />)}</div>;
}

/** 输出轴结算顶部：按组 / 技能 / 类型 / 元素 / 每一段看整体伤害占比。 */
export default memo(function AxisShareSummary({ entries, rows, groups }: Props) {
  const hasGroups = entries.some(
    (entry) => !!entry.groupId && groups.some((group) => group.id === entry.groupId),
  );
  const dimensions = DIMENSIONS.filter((item) => item.id !== "group" || hasGroups);
  const [picked, setPicked] = useState<AxisShareDimension | null>(null);
  const fallback: AxisShareDimension = hasGroups ? "group" : "skill";
  const dimension = picked && dimensions.some((item) => item.id === picked) ? picked : fallback;
  const parts = useMemo(
    () => axisShareParts(entries, rows, groups, dimension),
    [entries, rows, groups, dimension],
  );
  if (!parts.length) return null;

  const total = parts.reduce((sum, part) => sum + part.damage, 0);
  const label = dimensions.find((item) => item.id === dimension)?.label ?? "";
  const countLabel = dimension === "row"
    ? `${parts.length} 段`
    : dimension === "group"
      ? `${parts.length} 组`
      : dimension === "skill"
        ? `${parts.length} 个技能`
        : dimension === "type"
          ? `${parts.length} 类`
          : `${parts.length} 种`;

  return (
    <div className="axis-share">
      <div className="axis-share-head">
        <span className="axis-share-title">伤害占比</span>
        <div className="axis-share-tabs" role="tablist" aria-label="伤害占比维度">
          {dimensions.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              className={item.id === dimension ? "on" : ""}
              aria-selected={item.id === dimension}
              onClick={() => setPicked(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span className="axis-share-total">
          {countLabel} · 总伤 <b>{Math.round(total).toLocaleString("zh-CN")}</b>
        </span>
      </div>
      {parts.length>120 ? <LongBar parts={parts} label={label} /> : <div className="axis-share-bar" role="img" aria-label={`${label}伤害占比`}>
        {parts.map((part, index) => {
          const previous = parts[index - 1];
          const sameAsPrevious = !!previous && previous.color === part.color && previous.tone === part.tone;
          return (
            <span
              key={part.key}
              className={`axis-share-seg ${part.tone ? `skill-text-${part.tone}` : ""}`}
              style={{
                width: `${part.share * 100}%`,
                ...(part.color ? { background: part.color } : {}),
                ...(sameAsPrevious ? { boxShadow: "inset 1px 0 0 var(--card)" } : {}),
              }}
              onClick={(event) => showHint(`${part.label} · ${pct(part.share)} · ${Math.round(part.damage).toLocaleString("zh-CN")}`, event.currentTarget)}
            />
          );
        })}
      </div>}
      {parts.length>120 ? <LongLegend parts={parts} label={label} /> : <ul className="axis-share-legend" aria-label={`${label}伤害占比明细`}>
        {parts.map((part,i)=>legendItem(part,i,parts.length))}
      </ul>}
    </div>
  );
});
