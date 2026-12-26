import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import { resolveHeroFormula, type HeroFormulas } from '../formulas/hero';

/** 同一元素 139 在四个子动作内复用。以子动作和形态区分实际段，不能将 12 次施放折为一次，
 * 也不能把 10300205 下无等级覆盖、无窗口的终结副本算进来。旧键保留原来的独立段语义。 */
export function compileRuby(skill: ParsedSkill, damage: DamageComponent[], formulas: HeroFormulas, grade: number) {
  const block = '10300201:1';
  const parent = damage.find(d => d.key === block && d.reference);
  const old = damage.filter(d => d.block === block);
  if (!parent || old.length !== 2 || !skill.description.includes('至多12连段')) {
    throw Error(`红宝石强化普攻缺少动作或正文 Lv${skill.level}`);
  }
  // 终结标签 hit1~4；其余 11 段共 (920-4×40)/20=38 击。
  // 一定弦从第七段起步，按前六段三击、后续四击估算，每三个动作共用一个子技能。
  const chain = Array.from({ length: 12 }, (_,i): DamageComponent => {
    const owner = String(10300201 + Math.floor(i/3)), element = i === 11 ? 103002140 : 103002139;
    const template = old.find(d => d.nativeElementId === element);
    const rule = resolveHeroFormula(formulas, { skillId: owner, elementId: element, level: skill.level }, grade);
    if (!template || rule?.kind !== 'damage' || rule.basis !== 'ATK' || rule.gradeBonusBp !== (grade >= 6 ? 1500 : 0)) {
      throw Error(`红宝石强化普攻公式变化 ${owner}/${element}@${skill.level}`);
    }
    const stage = i + 1, hits = stage <= 6 ? 3 : 4, name = `强化普攻 第${stage}段${stage === 12 ? '（终结）' : ''}`;
    return { ...template, key: `10300201:burst:${stage}`, name, label: `${name} · ${rule.ratio}% ×${hits}`,
      ratio: rule.ratio, hits, hitFrames: undefined, hitEvidence: 'ratio', rubyStage: stage, nativeSkillId: owner,
      formula: { id: rule.evidence.formula, rows: rule.evidence.rows, ratio: rule.ratio, baseRatio: rule.baseRatio, gradeBonusBp: rule.gradeBonusBp },
      sourceText: `${parent.sourceText} · 按整套合计与终结倍率推算，本段按${hits}击估算。` };
  });
  const total = chain.reduce((sum, d) => sum + d.formula!.baseRatio * d.hits, 0);
  if (Math.abs(total - parent.ratio) > 0.001) throw Error(`红宝石强化普攻合计不符 Lv${skill.level}`);
  skill.legacyDamage = [...(skill.legacyDamage ?? []), ...old];
  const at = damage.indexOf(old[0]);
  if (damage[at + 1] !== old[1]) throw Error('红宝石旧版强化段顺序变化');
  damage.splice(at, old.length, ...chain);
}
