import { useMemo, useState } from "react";
import type { AxisGroup, AxisLedgerRow } from "../logic/axis";
import { axisShareParts, type AxisShareDimension, type AxisShareEntry } from "../logic/axisShare";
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

/** 输出轴结算顶部：按组 / 技能 / 类型 / 元素 / 每一段看整体伤害占比。 */
export default function AxisShareSummary({ entries, rows, groups }: Props) {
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
      <div className="axis-share-bar" role="img" aria-label={`${label}伤害占比`}>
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
      </div>
      <ul className="axis-share-legend" aria-label={`${label}伤害占比明细`}>
        {parts.map((part) => (
          <li key={part.key}>
            <i
              className={`axis-share-dot ${part.tone ? `skill-text-${part.tone}` : ""}`}
              style={part.color ? { background: part.color } : undefined}
            />
            <span className="axis-share-label" onClick={(event) => showHint(`${part.label} · ${pct(part.share)}`, event.currentTarget)}>{part.label}</span>
            <b>{pct(part.share)}</b>
            <small>{Math.round(part.damage).toLocaleString("zh-CN")}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}
