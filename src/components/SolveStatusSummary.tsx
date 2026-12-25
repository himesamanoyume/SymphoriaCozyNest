import type { ReactNode } from 'react';
import ComputeScheme from './ComputeScheme';
import type { ComputeBackend } from '../logic/computeBackend';

interface Props {
  backend: ComputeBackend | null;
  pending?: boolean;
  children?: ReactNode;
  className?: string;
}

/** 两页共用的求解结果状态行：左侧固定显示计算方案，后面接实时进度或结果摘要。 */
export default function SolveStatusSummary({ backend, pending = false, children, className }: Props) {
  return <div className={`solve-summary${className ? ` ${className}` : ''}`} role="status">
    <ComputeScheme backend={backend} pending={pending} />
    {children}
  </div>;
}
