import type { AxisSource, EffectProgram } from '../rules/axisEffects';
import type { ActiveBonus } from '../rules/supportGear';
import type { Event, StateChange } from './events';

export interface AxisChange extends StateChange {
  source?: AxisSource;
  /** 1 起算；没有命中时表示入场、施放、收支或行间事件。 */
  localHit?: number;
}

/** 仅展示获选分支时建立。状态键可以是内部计数器，不按技能名反推来源。 */
export function createJournal(program: EffectProgram) {
  const changes = new Map<number, AxisChange[]>();
  const owners = new Map(program.bonuses.map(b => [b.status, b.source]));
  const sources = new Map(program.bonuses.map(b => [b.source.id, b.source]));
  let index = -1, localHit: number | undefined;
  // 交错组的事件沿局部帧顺序推进，日志按同一组槽位归回编辑行，不能按原始循环下标标错命中。
  const order = new Map<number, { index: number; hit: number }[]>();
  function pair(first: number, second: number, slots: { index: number }[]) {
    let a = 0, b = 0;
    const assigned = slots.map(slot => ({ index: slot.index, hit: slot.index === first ? ++a : ++b }));
    order.set(first, assigned.slice(0, a));
    order.set(second, assigned.slice(a));
  }
  function push(change: StateChange, source = owners.get(change.status) ?? sources.get(change.status.split(':')[0])) {
    const slot = localHit ? order.get(index)?.[localHit - 1] : undefined;
    const line = slot?.index ?? index;
    const rows = changes.get(line) ?? [];
    rows.push({ ...change, source, localHit: slot?.hit ?? localHit });
    changes.set(line, rows);
  }
  function transfer(bonus: ActiveBonus, time: number, before: number, after: number) {
    const { effect } = bonus;
    push({ status: effect.status, before, after, time, cause: after ? 'grant' : 'expire',
      event: bonus.refreshOnHeal && after ? 'heal' : undefined }, effect.source);
  }
  return { changes, push, transfer, pair,
    row(i: number) { index = i; localHit = undefined; },
    hit(hit?: number) { localHit = hit; },
  };
}

const triggers: Partial<Record<Event['kind'], string>> = {
  cast: '施放', hit: '命中', spend: '实付印记', gain: '获得印记', pickup: '拾取', heal: '治疗',
  shield: '获盾', shieldLost: '破盾', highHp: '高生命', notHighHp: '离开高生命区间', will: '意志', wind: '风息', chase: '追击', inventory: '持有印记', break: '破坏架势',
  broken: '已破架势', restored: '架势恢复', second: '周期', critical: '暴击', hurt: '受击', dodge: '闪避',
};
export function changeNotes(changes?: AxisChange[]) {
  if (!changes?.length) return [];
  const lines: string[] = [];
  for (const { source, status, before, after, cause, time, localHit, event, reason } of changes) {
    const at = [time !== undefined ? `${Number(time.toFixed(3))}秒` : '', localHit ? `第${localHit}击后` : '', event && triggers[event]].filter(Boolean).join(' · ');
    const result = cause === 'expire' ? `到期 ${before} → ${after}层` : cause === 'reject' ? `未触发（${reason}）`
      : cause === 'remove' ? '已移除' : cause === 'consume' ? `消耗 ${before} → ${after}层`
      : before === after ? `刷新 ${after}层` : `${before} → ${after}层`;
    const label = source ? `${source.label} [${source.id}]` : `内部状态 ${status}`;
    const line = `${at ? `${at}：` : ''}${label} · ${result}`;
    if (line !== lines[lines.length - 1]) lines.push(line);
  }
  return lines;
}
