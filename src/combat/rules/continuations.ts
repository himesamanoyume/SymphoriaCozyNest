import { endsAt } from '../engine/events';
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
  '10100701': d => d.nativeSkillId === '10100704' ? block('10100701:2', '第四段转长按派生重击') : undefined,
  '10101001': d => (d.block ?? d.key) === '10101001:4' ? basic('101010', 3, '特殊重击后接普攻第三段') : undefined,
  '10101021': (_, action) => action === '完美招架' ? basic('101010', 3, '完美招架后接普攻第三段') : undefined,
  '10800201': d => d.nativeSkillId === '10800203' ? block('10800201:2', '普攻第三段后加速二段蓄力') : undefined,
  '10800212': (_, action) => action === '星鸣技' ? block('10800201:2', '星鸣后加速二段蓄力') : undefined,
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

type Row = Pick<AxisLedgerRow, 'component' | 'parent' | 'skipped' | 'derived' | 'signal' | 'time' | 'burst'>;
export interface Continuation { label: string; parts: DamageComponent[]; from: number }

/** 一次长按只展开一轮。红宝石取付款后的剩余段，结缘按当前形态，芃芃只补未录入的后续攻击组。 */
export function longPresses(skills: readonly ParsedSkill[], rows: readonly Row[]) {
  const result = new Map<number, Continuation>();
  const basic = skills.find(s => s.kind === '普攻');
  if (!basic || !['10300201', '10101001', '10100701'].includes(basic.id)) return result;
  const parts = basic.damage.filter(d => !d.reference && !d.inactiveVariant && !d.mark && !d.markParent && !d.secondary);
  const group = (key: string) => parts.filter(d => (d.block ?? d.key) === key);
  const fourth = parts.filter(d => d.nativeSkillId === '10100704');
  const bonded = [...group('10101001:1'), ...group('10101001:5')];
  let bondUntil = -1;
  for (const [i, row] of rows.entries()) {
    if (row.derived || row.skipped) continue;
    const d = row.component, index = row.parent ?? i, now = row.time ?? 0;
    const offer = (label: string, selected: DamageComponent[]) => {
      if (selected.length) result.set(index, { label, parts: selected, from: index });
    };
    if (row.burst) {
      const { first, last } = row.burst;
      offer(`长按强化普攻 · 第${first}${last === first ? '' : `至${last}`}段`, parts.filter(c => c.rubyStage && c.rubyStage >= first && c.rubyStage <= last));
    }
    if (d.nativeSkillId === '10100704') {
      const at = fourth.findIndex(c => c.key === d.key);
      if (at >= 0) offer('第四段持续连按至收尾', fourth.slice(at + 1));
    }
    if (basic.id !== '10101001') continue;
    if (row.signal?.kind === 'bond') bondUntil = endsAt(now,10);
    if (now < bondUntil) {
      const at = bonded.findIndex(c => c.key === d.key);
      offer('结缘长按 · 普攻连段接强化特殊重击', bonded.slice(at === bonded.length - 1 ? 0 : at + 1));
    } else if (d.block === '10101001:2') {
      const heavy = group(d.block), at = heavy.findIndex(c => c.key === d.key);
      if (at === heavy.length - 1) offer('保持长按 · 再施放一次重击', heavy);
      else if (at >= 0) offer('保持长按 · 完成本次重击', heavy.slice(at + 1));
    }
  }
  return result;
}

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
    if (row.signal?.kind === 'bond') bondUntil = endsAt(now,10);
    if (casts[i].start || (!row.derived && actionOf(d) === '突刺')) active = undefined;
    if (!row.derived && !d.mark && !d.markParent && !d.secondary && (!isSummonHit(d) || (d.summonCast && casts[i].start))) {
      const skill = d.key.split(':')[0], kind = actionOf(d);
      let follow = rules[skill]?.(d, kind);
      if (kind === '极限反击' && skill === '10400121') follow = block('10400101:5', '极限反击后派生跃击');
      if (d.chiyoThird) follow = { label: '接普攻第三段', select: c => c.basicStage === 3 };
      if (skill === '10101021' && kind === '极限反击') {
        follow = now < bondUntil ? block('10101001:5', '极限反击后长按派生强化特殊重击')
          : block('10101001:4', '极限反击后长按派生特殊重击');
      }
      if (skill.startsWith('101010') && kind !== '极限反击' && now < bondUntil && follow) {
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
