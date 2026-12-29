import { endsAt } from '../engine/events';
import type { AxisEntry } from '../../logic/axis';
import type { SupportPlan } from '../optimizer/supportPlan';
import { actionOf, castSequence } from '../engine/casts';
import type { EffectProgram } from './axisEffects';

export interface WillSource { grade: number; member?: number }

/** 支援施放只留下一个可继承状态。队友阶段不假定发生受击，也不把施放次数换成多次防御。 */
export function inheritedWill(plan: SupportPlan, team: readonly { heroId: string; grade: number }[]) {
  const source = plan.steps?.find(s => s.skill === '10200112' || s.skill === '10200113');
  const member = source?.member;
  if (member !== undefined && team[member]?.heroId === '102001') return { member, grade: team[member].grade };
}

/** 只把轴中明确录入的精准防御或完美招架视作受击。普通闪避、极限反击、受击开关不指定时点。 */
export function willTriggers(entries: readonly AxisEntry[], source: WillSource, clock?: readonly number[]) {
  const casts = castSequence(entries.map(e => e.component));
  const written = new Set<number>();
  for (const [i, row] of entries.entries()) if (!row.component.reference && row.produce['风']
    && ['精准防御', '完美招架'].includes(actionOf(row.component))) written.add(casts[i].cast);
  let ready = source.member !== undefined, granted = 0;
  const triggers = new Map<number, boolean>();
  for (const [i, { component: d }] of entries.entries()) {
    const { start, cast } = casts[i];
    if (!start) continue;
    const kind = actionOf(d);
    const now = clock?.[i] ?? 0;
    if (source.member === undefined && (kind === '星鸣技' || kind === '星决技')) { ready = true; granted = now; }
    if (source.grade < 1 && now >= endsAt(granted,24)) ready = false;
    if (!ready || (kind !== '精准防御' && kind !== '完美招架')) continue;
    triggers.set(i, !written.has(cast));
    ready = false;
  }
  return triggers;
}

/** 增益在自动防御触发时生效，先于反击。一定弦只取消时限，仍在触发后移除意志。 */
export function willProgram({ grade, member }: WillSource): EffectProgram {
  const source = { id: '10200161', level: 1, member, label: `${member === undefined ? '主控' : `队友${member}`} · 莉莉 · 精准命中`,
    text: '意志触发时，敌方风属性抗性降低15%，持续15秒。四定弦提高主控攻击力10%，六定弦替换为15%，持续24秒。' };
  const program: EffectProgram = { bonuses: [], triggers: [] };
  const on = { kind: 'will', actor: 'main' } as const;
  if (grade >= 1) {
    const status = '10200161:wind';
    program.bonuses.push({ source, status, resistanceReduction: { 风: 15 } });
    program.triggers.push({ id: status, on, actions: [{ grant: { id: status, mode: 'replace', max: 1, seconds: 15 }, amount: 1 }] });
  }
  if (grade >= 4) {
    const status = '10200161:attack';
    program.bonuses.push({ source, status, attributes: { 1001: grade >= 6 ? 1500 : 1000 } });
    program.triggers.push({ id: status, on, actions: [{ grant: { id: status, mode: 'replace', max: 1, seconds: 24 }, amount: 1 }] });
  }
  return program;
}
