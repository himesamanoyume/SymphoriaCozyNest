import type { DragEvent, MouseEvent, PointerEvent } from "react";
import AxisMarkEditor from "./AxisMarkEditor";
import Hint from "../ui/Hint";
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
  onHits: (value: number) => void;
  onConsume: (value: Record<string, number>) => void;
  onProduce: (value: Record<string, number>) => void;
  onDelayMs?: (value: number) => void;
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
  timed?: boolean;
  ownerLabel?: string;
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
  timed = false,
  ownerLabel,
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
        {ownerLabel && <span className="axis-seg-owner">{ownerLabel}</span>}
        <b>{found.skill.title} · {found.component.name}</b>
        <span className="muted">{found.component.ratio}% · {typeLabel} · {found.component.element}</span>
      </div>
      <button type="button" className="axis-tab-close" aria-label="删除伤害段" onClick={handlers.onClose}>×</button>
      <div className="axis-seg-marks">
        {timed && <label className="axis-seg-time">
          <Hint text="行前等待：这一段开始前额外等待的时间（秒），不是动作时长。动作会按技能时长与可衔接点结算，到衔接点立即开始下一段">
            行前
          </Hint>
          <input
            type="number"
            min={0}
            step={0.1}
            value={String(Math.round((segment.delayMs ?? 0) / 100) / 10)}
            onChange={(e) => handlers.onDelayMs?.(Math.max(0, Math.round((Number(e.target.value) || 0) * 1000)))}
          />
          <span className="axis-seg-hits-unit">秒</span>
        </label>}
        <label className="axis-seg-hits">
          <Hint text="这一段同时对几名敌人造成伤害：范围伤害填敌人数，伤害按这个倍数累计（1–20）">命中</Hint>
          <input
            type="number"
            min={1}
            max={20}
            value={segment.hits ?? 1}
            onChange={(e) => handlers.onHits(Number(e.target.value) || 1)}
          />
          <span className="axis-seg-hits-unit">次</span>
        </label>
        <AxisMarkEditor label="消耗" value={found.component.petSpend && !segment.keepPetMarks && found.component.requiredMarks
          ? found.component.requiredMarks : segment.consume} onChange={handlers.onConsume} />
        <AxisMarkEditor label="产出" value={segment.produce} onChange={handlers.onProduce} />
      </div>
    </div>
  );
}
