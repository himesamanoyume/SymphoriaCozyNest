import { useSyncExternalStore } from 'react';
import { combatLoadingText, subscribeCombatLoading } from '../data/combatLoading';

/** 路由代码和数据加载阶段沿用同一条提示。 */
export default function CombatLoading({ page }: { page: 'builds' | 'rotation' }) {
  const text = useSyncExternalStore(subscribeCombatLoading, () => combatLoadingText(page));
  return <div className="empty" role="status" aria-atomic="true">{text}</div>;
}
