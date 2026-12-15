import type { AxisLedgerRow } from '../../logic/axis';
import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import { actionOf, castSequence } from '../engine/casts';
import { isSummonHit } from '../formulas/summons';

interface Follow {
  label: string;
  select: (d: DamageComponent) => boolean;
}
const basic = (id: string, stage: number, label: string): Follow => ({ label,
  select: d => d.nativeSkillId === `${id}0${stage}` && actionOf(d) === '普攻' && d.nativeAction !== '强化普攻' });
const block = (key: string, label: string): Follow => ({ label, select: d => (d.block ?? d.key) === key });
const rules: Record<string, (d: DamageComponent, action: string) => Follow | undefined> = {
  '10100722': (_, action) => action === '精准防御' ? basic('101007', 3, '精准防御后直接接普攻第三段') : undefined,
  '10101001': d => (d.block ?? d.key) === '10101001:4' ? basic('101010', 3, '特殊重击后接普攻第三段') : undefined,
  '10101021': (_, action) => action === '完美招架' ? basic('101010', 3, '完美招架后接普攻第三段') : undefined,
  '10900112': (_, action) => action === '追击' ? basic('109001', 4, '星鸣追击后接普攻第四段') : undefined,
  '10900121': (_, action) => action === '追击' ? basic('109001', 4, '入场追击后接普攻第四段') : undefined,
  '10900221': (_, action) => action === '星携技' ? { label: '入场后接普攻第五段', select: d => d.basicStage === 5 } : undefined,
  '10900201': d => d.nativeElementId === 109002377 || d.nativeElementId === 109002439
    ? { label: '投枪结束后接普攻第五段', select: d => d.basicStage === 5 } : undefined,
  '11200121': (_, action) => action === '极限反击' ? basic('112001', 2, '极限反击后接普攻第二段') : undefined,
  '19900101': (_, action) => action === '突刺' ? basic('199001', 3, '突刺后接普攻第三段') : undefined,
  '19900112': (_, action) => action === '突刺' ? basic('199001', 3, '突刺后接普攻第三段') : undefined,
  '19900312': (_, action) => action === '星鸣技' ? block('19900301:charge:3', '星鸣后接第三段蓄力') : undefined,
  '19900313': (_, action) => action === '星决技' ? block('19900301:charge:3', '星决后接第三段蓄力') : undefined,
};

type Row = Pick<AxisLedgerRow, 'component' | 'parent' | 'skipped' | 'derived' | 'signal' | 'time'>;
export interface Continuation { label: string; parts: DamageComponent[]; from: number }

/** 仅从已执行动作生成连段建议。可选按键不自动计入；录入时存实际组件键，旧轴依旧可逐组选择命中。 */
export function continuations(skills: readonly ParsedSkill[], rows: readonly Row[]) {
  const result = new Map<number, Continuation>();
  if (!rows.length) return result;
  const basics = skills.find(s => s.kind === '普攻')?.damage.filter(d => !d.reference && !d.inactiveVariant && !d.mark && !d.markParent && !d.secondary && !isSummonHit(d));
  if (!basics?.length) return result;
  const casts = castSequence(rows.map(r => r.component));
  let active: Continuation | undefined, savedStage = 0, bondUntil = -1;
  for (const [i, row] of rows.entries()) {
    const d = row.component, index = row.parent ?? i, now = row.time ?? 0;
    if (row.derived && row.derived !== '普攻自动追击') continue;
    if (row.skipped && !d.mark && !d.markParent) { active = undefined; savedStage = 0; result.delete(index); continue; }
    if (row.signal?.kind === 'bond') bondUntil = now + 10;
    if (casts[i].start || (!row.derived && actionOf(d) === '突刺')) active = undefined;
    if (!row.derived && !d.mark && !d.markParent && !d.secondary && !isSummonHit(d)) {
      const skill = d.key.split(':')[0], kind = actionOf(d);
      let follow = rules[skill]?.(d, kind);
      if (skill.startsWith('101010') && now < bondUntil && follow) {
        follow = { label: '结缘期间接强化普攻第三段', select: c => c.nativeElementId === 101010128 };
      }
      if (skill === '10100801' && kind === '普攻') savedStage = Number(d.nativeSkillId?.slice(-2)) || 0;
      else if (d.balanceStage && savedStage > 0 && savedStage < 4) follow = basic('101008', savedStage + 1, `强化重击后续接普攻第${savedStage + 1}段`);
      else savedStage = 0;
      if (follow) {
        const parts = basics.filter(follow.select);
        if (parts.length) active = { label: follow.label, parts, from: index };
      }
    }
    if (active) result.set(index, active);
    else result.delete(index);
  }
  return result;
}
