import { endsAt } from './events';
import type { AxisEntry, AxisLedgerRow } from '../../logic/axis';
import { actionOf, castSequence } from './casts';
import type { SupportPlan } from '../optimizer/supportPlan';
import { healingPulse, mittiPulse, vitalityTimes, vitalitySpawnMs } from '../../data/combatRules';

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
  member?: number;
  skill: string;
  action: string;
  cast: number;
  origin: number;
  time: number;
  heal: boolean;
  energy: number;
}
interface Periodic { interval: number; ticks: number; heal?: boolean; energy?: number; immediate?: boolean; offsets?:readonly number[] }
export const periodic: Readonly<Record<string, Periodic>> = {
  '10800222': { interval: 2, ticks: vitalityTimes.length, heal: true, offsets:vitalityTimes },
  '11200213': { interval: healingPulse.interval/1000, ticks: Math.ceil(healingPulse.ms/healingPulse.interval),
    heal: true, energy: healingPulse.energy, immediate:healingPulse.immediate },
  '10800312': { interval: mittiPulse.interval/1000, ticks: mittiPulse.ms/mittiPulse.interval, energy:1 },
  '10101061': { interval: 1, ticks: 10, energy: 3 },
};

export interface SupportPulse { member: number; skill: string; action: string; resolved: number; energy: number }
/** 以交接为零点，已等待首跳的治疗只留下余下次数。相同来源刷新不重开第二份周期。 */
export function supportPulses(plan?: SupportPlan) {
  const sources = new Map<string, SupportPulse>();
  for (const step of plan?.steps ?? []) {
    const skill = step.skill === '10101013' ? '10101061' : step.skill;
    const rule = periodic[skill];
    if (!rule || step.chase || step.extension) continue;
    const action = skill === '10800222' ? '星携技' : skill === '10800312' ? '星鸣技' : '星决技';
    sources.set(`${step.member}:${skill}`, { member: step.member, skill, action, energy: rule.energy ?? 0, resolved: rule.immediate || (rule.heal && plan?.waitForHeal !== false) ? 1 : 0 });
  }
  return [...sources.values()];
}

type Row = Pick<AxisLedgerRow, 'time' | 'parent' | 'component' | 'skipped' | 'signal'>;
/** 周期治疗、回能按首次到点后触发，同技能重新施放时刷新。只分配两行间已发生的事件，
 * 不修改输出轴、不会把周期伤害截断，也不将每秒事件展开为与间隔秒数等长的数组。 */
export function pulseSchedule(rows: readonly Row[], casts = castSequence(rows.map(r => r.component)), supports: readonly SupportPulse[] = []) {
  const due = new Map<number, Pulse[]>();
  const pending = new Map<string, { base: Pulse; fired: number; replacedAt?:number }>();
  for (const { member, skill, action, resolved } of supports) {
    const rule = periodic[skill];
    const elapsed=resolved && rule.offsets ? rule.offsets[resolved-1]/1000 : resolved*rule.interval;
    pending.set(`${member}:${skill}`, { base: { member, skill, action, origin: 0, cast: -1 - member, time: -elapsed,
      heal: !!rule.heal, energy: rule.energy ?? 0 }, fired: resolved });
  }
  for (const [i, row] of rows.entries()) {
    const time = row.time;
    if (time === undefined) continue;
    const pulses: Pulse[] = [];
    for (const [id, state] of pending) {
      const { ticks, interval, offsets } = periodic[state.base.skill];
      while (state.fired < ticks) {
        const next = offsets ? Math.round(state.base.time*1000+offsets[state.fired])/1000 : endsAt(state.base.time,(state.fired + 1) * interval);
        if(state.replacedAt!==undefined && next>=state.replacedAt-1e-9){pending.delete(id);break;}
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
    // 立即触发的首跳已随本行施放结算。复用与交接相同的计数基准，余下九跳在 2 至 18 秒。
    const fired=rule.immediate?1:0;
    if(skill==='10800222') {
      const prior=pending.get(skill);
      if(prior)pending.set(`${skill}:${i}`,{...prior,replacedAt:endsAt(time,vitalitySpawnMs/1000)});
    }
    pending.set(skill, { fired, base: { skill, action, cast, origin: (row.parent ?? i) + 1, time:endsAt(time,-fired*rule.interval),
      heal: !!rule.heal, energy: rule.energy ?? 0 } });
  }
  return due;
}
