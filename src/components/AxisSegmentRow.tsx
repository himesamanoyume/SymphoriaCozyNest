import type { DragEvent, MouseEvent, PointerEvent } from "react";
import AxisMarkEditor from "./AxisMarkEditor";
import type { AxisSegmentState } from "../logic/axis";
import type { DamageComponent, ParsedSkill } from "../logic/skills";

interface Handlers {
  onClick: (event: MouseEvent<HTMLDivElement>) => void;
  onDragStart: (event: DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
  onContextMenu: (event: MouseEvent<HTMLDivElement>) => void;
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerUp: () => void;
  onPointerMove: () => void;
  onPointerCancel: () => void;
  onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  onDragLeave: () => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
  onClose: () => void;
  onConsume: (value: Record<string, number>) => void;
  onProduce: (value: Record<string, number>) => void;
}

interface Props {
  segment: AxisSegmentState;
  index: number;
  found: { skill: ParsedSkill; component: DamageComponent };
  typeLabel: string;
  selected: boolean;
  dragging: boolean;
  merge: boolean;
  drop: "before" | "after" | null;
  handlers: Handlers;
}

/** 输出轴里的单条伤害段：标题、倍率、删除与消耗/产出印记。 */
export default function AxisSegmentRow({
  segment,
  index,
  found,
  typeLabel,
  selected,
  dragging,
  merge,
  drop,
  handlers,
}: Props) {
  const classes = [
    "axis-seg",
    selected ? "is-selected" : "",
    dragging ? "is-dragging" : "",
    merge ? "is-merge" : "",
    drop === "before" ? "drop-before" : drop === "after" ? "drop-after" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      data-seg-id={segment.id}
      className={classes}
      draggable
      onClick={handlers.onClick}
      onDragStart={handlers.onDragStart}
      onDragEnd={handlers.onDragEnd}
      onContextMenu={handlers.onContextMenu}
      onPointerDown={handlers.onPointerDown}
      onPointerUp={handlers.onPointerUp}
      onPointerMove={handlers.onPointerMove}
      onPointerCancel={handlers.onPointerCancel}
      onDragOver={handlers.onDragOver}
      onDragLeave={handlers.onDragLeave}
      onDrop={handlers.onDrop}
    >
      <div className="axis-seg-main">
        <span className="axis-order">{index + 1}</span>
        <b>{found.skill.title} · {found.component.name}</b>
        <span className="muted">{found.component.ratio}% · {typeLabel} · {found.component.element}</span>
      </div>
      <button type="button" className="axis-tab-close" aria-label="删除伤害段" title="删除伤害段" onClick={handlers.onClose}>×</button>
      <div className="axis-seg-marks">
        <AxisMarkEditor label="消耗" value={segment.consume} onChange={handlers.onConsume} />
        <AxisMarkEditor label="产出" value={segment.produce} onChange={handlers.onProduce} />
      </div>
    </div>
  );
}
