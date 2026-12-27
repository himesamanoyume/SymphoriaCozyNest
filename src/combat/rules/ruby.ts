import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import { resolveHeroFormula, type HeroFormulas } from '../formulas/hero';
import { bindContactFrames } from '../formulas/contacts';

// 切换元素 208 至 229 分别指向下一段。最后一个动作从播放器 0 开始。
const burstFrames=[
  [17,21,26],[19,24,29],[26,31,36],[17,21,26],[19,24,29],[26,31,36],
  [17,21,25,29],[19,24,29,34],[26,31,35,39],[19,24,29,34],[26,31,36,40],[29,33,39,45],
];

/** 同一元素 139 在四个子动作内复用。以子动作和形态区分实际段，不能将 12 次施放折为一次，
 * 也不能把 10300205 下无等级覆盖、无窗口的终结副本算进来。旧键保留原来的独立段语义。 */
export function compileRuby(skill: ParsedSkill, parent: DamageComponent, old: DamageComponent[], formulas: HeroFormulas, grade: number) {
  if (old.length !== 2 || !skill.description.includes('至多12连段')) {
    throw Error(`红宝石强化普攻缺少动作或正文 Lv${skill.level}`);
  }
  const chain = burstFrames.map((hitFrames,i): DamageComponent => {
    const owner = String(10300201 + Math.floor(i/3)), element = i === 11 ? 103002140 : 103002139;
    const template = old.find(d => d.nativeElementId === element);
    const rule = resolveHeroFormula(formulas, { skillId: owner, elementId: element, level: skill.level }, grade);
    if (!template || rule?.kind !== 'damage' || rule.basis !== 'ATK' || rule.gradeBonusBp !== (grade >= 6 ? 1500 : 0)) {
      throw Error(`红宝石强化普攻公式变化 ${owner}/${element}@${skill.level}`);
    }
    const stage = i + 1, hits = hitFrames.length, name = `强化普攻 第${stage}段${stage === 12 ? '（终结）' : ''}`;
    return { ...template, key: `10300201:burst:${stage}`, name, label: `${name} · ${rule.ratio}% ×${hits}`,
      ratio: rule.ratio, hits, hitFrames, hitPlayer:i%3+Number(i<9), hitEvidence: 'windows', rubyStage: stage, nativeSkillId: owner,
      formula: { id: rule.evidence.formula, rows: rule.evidence.rows, ratio: rule.ratio, baseRatio: rule.baseRatio, gradeBonusBp: rule.gradeBonusBp },
      sourceText: `${parent.sourceText} · 按本段攻击判定全中估算。` };
  });
  for (const d of old) bindContactFrames(d);
  skill.legacyDamage = [...(skill.legacyDamage ?? []), ...old.map(d => ({ ...d, ratio: d.formula!.ratio,
    label: `${d.name} · ${d.formula!.ratio}% ×${d.hits}` }))];
  return chain;
}
