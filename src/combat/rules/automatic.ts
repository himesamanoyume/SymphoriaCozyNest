import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import type { AxisEntry } from '../../logic/axis';
import type { HeroAction } from '../engine/heroActions';
import { actionOf } from '../engine/casts';

/** 只挂同一档的实际段，不能把旧版合计行、相同倍率的其他变体当作派生。 */
export function bindAutomaticActions(hero: string, skills: ParsedSkill[]) {
  if (hero==='108002') {
    const skill=skills.find(s=>s.id==='10800213');
    const body=skill?.damage.find(d=>d.key==='10800213:0' && !d.reference);
    const moves=skill?.damage.filter(d=>d.summon && !d.reference && !d.inactiveVariant);
    if (body && moves?.map(d=>d.nativeSkillId).join(',')==='31096304,31096301,31096302,31096303') body.spiritMoves=moves;
  }
  if (hero === '107001') {
    for (const skill of skills) {
      const heavy = skill.id === '10700101';
      if (!heavy && skill.id !== '10700112') continue;
      const response = skill.damage.find(d => d.nativeSkillId === (heavy ? '48005602' : '48005603'));
      if (!response) continue;
      for (const d of skill.damage) {
        if (d.reference || d.inactiveVariant || d.mark || d.secondary) continue;
        if (heavy ? d.nativeElementId === 107001081 : d.nativeSkillId === '10700142') d.lumiResponse = response;
      }
    }
  }
  if (hero === '101007') {
    const basic = skills.find(s => s.id === '10100701');
    const rows = basic?.damage.filter(d => !d.reference && !d.inactiveVariant) ?? [];
    const first = rows.find(d => d.nativeSkillId === '10100701');
    const next = rows.filter(d => d.nativeSkillId === '10100702');
    if (first && next.length && basic?.description.includes('自动追击，触发普攻第二段')) first.automaticBasic = next;
  }
  if (hero === '101014') {
    const echo = skills.find(s => s.id === '10101412');
    if (!echo) return;
    const attacks = echo.damage.filter(d => d.summon && !d.summonCast && !d.reference && !d.inactiveVariant);
    const cycles = [1, 2, 3].map(stage => attacks.filter(d => {
      const key = d.block ?? d.key;
      return key === `10101412:${stage}` || (stage === 3 && key === '10101412:4');
    }));
    if (cycles.some(parts => !parts.length)) return;
    for (const skill of skills) for (const d of skill.damage) {
      if (d.reference || d.secondary || d.mark || d.markParent) continue;
      if (d.summonCast || (skill.id === '10101413' && !d.summon && actionOf(d) === '星决技')) d.coffinCycles = cycles;
    }
  }
}

/** 手填第二段任意组时沿用玩家命中选择；完整省略时才补全一次，仍按一次普攻而非追击类技能。 */
export function boxingActions(entries: AxisEntry[]) {
  const actions: HeroAction[] = [];
  for (const [parent, row] of entries.entries()) {
    actions.push({ parent, row });
    const next = row.component.automaticBasic;
    if (!next || row.component.reference || row.component.inactiveVariant || !row.component.hits) continue;
    let i = parent + 1;
    while (entries[i] && passive(entries[i].component)) i++;
    if (entries[i]?.component.nativeSkillId === '10100702') continue;
    for (const component of next) actions.push({ parent, derived: '普攻自动追击',
      row: { component, hits: row.hits, consume: {}, produce: {} }, note: '普攻第一段命中，自动接第二段。已手填第二段时不再自动追加。' });
  }
  return actions;
}
function passive(d: DamageComponent) {
  return d.reference || d.inactiveVariant || d.secondary || d.mark || d.markParent;
}
