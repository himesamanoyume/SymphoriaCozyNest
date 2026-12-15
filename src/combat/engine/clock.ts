import type { AxisEntry, AxisLedgerRow } from '../../logic/axis';
import { actionOf, castSequence } from './casts';

/** 一条记录只消耗一次延迟，所有跟随派生沿用该行时刻。没有显式时间时保留顺序模型。 */
export function axisClock(entries: readonly AxisEntry[]) {
  if (!entries.some(e => e.delayMs !== undefined)) return;
  let elapsed = 0;
  return entries.map(({ delayMs = 0 }) => {
    if (!Number.isSafeInteger(delayMs) || delayMs < 0 || delayMs > 86_400_000) throw Error('输出轴行前间隔无效');
    elapsed += delayMs;
    return elapsed / 1000;
  });
}

interface Pulse {
  skill: string;
  action: string;
  cast: number;
  origin: number;
  time: number;
  heal: boolean;
  energy: number;
  party: boolean;
}
interface Periodic { interval: number; ticks: number; heal?: boolean; energy?: number; party?: boolean }
const periodic: Record<string, Periodic> = {
  '10800222': { interval: 2, ticks: 6, heal: true },
  '11200213': { interval: 2, ticks: 10, heal: true, energy: 1, party: true },
  '10800312': { interval: 1, ticks: 10, energy: 1, party: true },
  '10101061': { interval: 1, ticks: 10, energy: 3 },
};

type Row = Pick<AxisLedgerRow, 'time' | 'parent' | 'component' | 'skipped' | 'signal'>;
/** 周期治疗、回能按首次到点后触发，同技能重新施放时刷新。只分配两行间已发生的事件，
 * 不修改输出轴、不会把周期伤害截断，也不将每秒事件展开为与间隔秒数等长的数组。 */
export function pulseSchedule(rows: readonly Row[], casts = castSequence(rows.map(r => r.component))) {
  const due = new Map<number, Pulse[]>();
  const pending = new Map<string, { base: Pulse; fired: number }>();
  for (const [i, row] of rows.entries()) {
    const time = row.time;
    if (time === undefined) continue;
    const pulses: Pulse[] = [];
    for (const [id, state] of pending) {
      const { ticks, interval } = periodic[id];
      while (state.fired < ticks) {
        const next = state.base.time + (state.fired + 1) * interval;
        if (next > time + 1e-9) break;
        pulses.push({ ...state.base, time: Math.min(time, next) });
        state.fired++;
      }
      if (state.fired === ticks) pending.delete(id);
    }
    if (pulses.length) due.set(i, pulses.sort((a, b) => a.time - b.time));
    if (row.skipped) continue;
    const { cast, start } = casts[i], action = actionOf(row.component);
    const skill = row.signal?.kind === 'bond' ? '10101061' : row.component.key.split(':')[0];
    const rule = periodic[skill];
    if (!rule || (skill !== '10101061' && (!start || action !== (skill.endsWith('12') ? '星鸣技' : skill.endsWith('13') ? '星决技' : '星携技')))) continue;
    pending.set(skill, { fired: 0, base: { skill, action, cast, origin: (row.parent ?? i) + 1, time,
      heal: !!rule.heal, energy: rule.energy ?? 0, party: !!rule.party } });
  }
  return due;
}
