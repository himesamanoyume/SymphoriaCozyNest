import type { DragEvent, PointerEvent, ReactNode } from 'react';
import { Card, CardHead } from '../ui/Card';

export interface TrackedStatus {
  label: string;
  ok: boolean;
  /** 还没有可判定的目标时用中性标签，而不是把“未达成”当成失败。 */
  idle?: boolean;
}

export type CardDragHandle = {
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
};

/**
 * 按在这些地方不开始拖动：标题、序号、状态标签里的文字要能选中复制，
 * 按钮与输入控件也照旧点按。标题栏的其余部分（滑块、图标、空隙）都是拖动区。
 */
const DRAG_BLOCKERS = '.t-name,.t-status,.t-index,button,a,input,select,textarea,.cbx';

/** 设施与笔记共用的卡片外壳：标题、序号、右上状态、最右侧关闭。 */
export default function TrackedCard({ title, icon, index, status, onRemove, className, children, dragHandle }: {
  title: string;
  icon?: string;
  index?: number;
  status: TrackedStatus;
  onRemove: () => void;
  className?: string;
  children: ReactNode;
  dragHandle?: CardDragHandle;
}) {
  /**
   * 按下时决定这一按是不是拖动：整条标题栏都能拖（触屏长按不再需要瞄准小滑块），
   * 但按在文字上时让位给文本选择，这样名字和状态仍然能复制。
   */
  const armDrag = (event: PointerEvent<HTMLElement>) => {
    if (!dragHandle) return;
    const target = event.target as HTMLElement;
    event.currentTarget.draggable = !target.closest(DRAG_BLOCKERS);
  };

  return <Card variant="tracked" className={`${status.ok ? 'done' : ''} ${className ?? ''}`}>
    <CardHead
      variant="tracked"
      draggable={!!dragHandle}
      onPointerDown={armDrag}
      onDragStart={dragHandle?.onDragStart}
      onDragEnd={dragHandle?.onDragEnd}
    >
      {dragHandle && (
        <span className="t-grip" title="按住任意标题区域拖动调整顺序">
          ⠿
        </span>
      )}
      {icon && <img className="labor-icon" src={icon} alt="" loading="lazy" />}
      <span className="t-name">{title}</span>
      {index !== undefined && <span className="t-index">#{index}</span>}
      <span className={`t-status ${status.idle ? 'idle' : status.ok ? 'ok' : 'no'}`}>{status.label}</span>
      <button type="button" className="t-close" onClick={onRemove} aria-label={`移除${title}`} title="移除">×</button>
    </CardHead>
    <div className="t-body">{children}</div>
  </Card>;
}
