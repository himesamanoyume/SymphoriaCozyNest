import type { ReactNode } from 'react';

export interface TrackedStatus {
  label: string;
  ok: boolean;
  /** 还没有可判定的目标时用中性标签，而不是把“未达成”当成失败。 */
  idle?: boolean;
}

/** 设施与笔记共用的卡片外壳：标题、序号、右上状态、最右侧关闭。 */
export default function TrackedCard({ title, icon, index, status, onRemove, className, children }: {
  title: string;
  icon?: string;
  index?: number;
  status: TrackedStatus;
  onRemove: () => void;
  className?: string;
  children: ReactNode;
}) {
  return <article className={`t-card ${status.ok ? 'done' : ''} ${className ?? ''}`}>
    <header className="t-head">
      {icon && <img className="labor-icon" src={icon} alt="" loading="lazy" />}
      <span className="t-name">{title}</span>
      {index !== undefined && <span className="t-index">#{index}</span>}
      <span className={`t-status ${status.idle ? 'idle' : status.ok ? 'ok' : 'no'}`}>{status.label}</span>
      <button type="button" className="t-close" onClick={onRemove} aria-label={`移除${title}`} title="移除">×</button>
    </header>
    <div className="t-body">{children}</div>
  </article>;
}
