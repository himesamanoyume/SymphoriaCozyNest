import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import { resolveHeroFormula, type HeroFormulas } from '../formulas/hero';
import { observedHits } from '../formulas/hits';

/** 同一投枪的 hit3 有并列元素。1007/1008 检查同一状态的正反条件，不能把两条引爆相加。
 * 109002439 与普通 377 的差逐级等于正文的持印增量；状态 438 与实战时间窗口的对应仍是估算。 */
export function compileCourage(skill: ParsedSkill, damage: DamageComponent[], formulas: HeroFormulas, grade: number) {
  const basics = damage.filter(d => d.block === '10900201:0');
  if (basics.length !== 14 || basics.some(d => !d.basicStage) || basics[13].nativeElementId !== 109002326) {
    throw Error(`夏儿普攻轨道缺失 Lv${skill.level}`);
  }
  const base = damage.find(d => d.nativeElementId === 109002377 && d.block === '10900201:3');
  if (!base) throw Error(`夏儿投枪基础轨道缺失 Lv${skill.level}`);
  const skillId = '10900241', level = skill.level;
  const part = (elementId: number, hits: number, name: string, secondary = false): DamageComponent => {
    const rule = resolveHeroFormula(formulas, { skillId, elementId, level }, grade);
    const config = formulas.elements[elementId];
    if (rule?.kind !== 'damage' || config?.type !== 1 || config.element !== 8 || rule.gradeBonusBp !== (grade >= 2 ? 1500 : 0)) {
      throw Error(`投枪元素或定弦参数变化 ${elementId}@${level}`);
    }
    return { key: `10900201:spear:${elementId}`, name, label: `${name} · ${rule.ratio}% ×${hits}`,
      category: '重击', type: 'normal', basis: rule.basis, canCrit: true, element: '光', ratio: rule.ratio, hits,
      native: true, nativeSkillId: skillId, nativeElementId: elementId, recovery: config.recovery, nativeAction: '重击',
      hitEvidence: 'contacts', block: base.block, secondary, sourceText: `投枪 · 元素 ${elementId}，使用同级公式，按完整命中估算。`,
      formula: { id: rule.evidence.formula, rows: rule.evidence.rows, ratio: rule.ratio, baseRatio: rule.baseRatio, gradeBonusBp: rule.gradeBonusBp } };
  };
  const upgraded = part(109002439, 1, '勇毅 · 投枪强化引爆');
  const held = part(109002394, 1, '勇毅 · 持印投枪引爆');
  const increases = /投枪伤害提高([\d.]+)%.*?改为([\d.]+)%/.exec(skill.description);
  if (held.formula!.baseRatio - base.formula!.baseRatio !== Number(increases?.[1])
    || upgraded.formula!.baseRatio - base.formula!.baseRatio !== Number(increases?.[2])) throw Error(`投枪增量不匹配 Lv${level}`);
  base.heldVariant = held;
  base.chargedVariant = upgraded;
  if (grade < 1) return;
  const hits = observedHits(skillId, 109002420, level);
  if (hits !== 4) throw Error(`一定弦连击窗口不符 Lv${level}`);
  const extra = [part(109002420, hits, '投枪连击 · 四击', true), part(109002421, 1, '投枪连击 · 光伤', true)];
  // 一定弦正文200%是一级数值，实际使用对应普攻等级覆盖。422/440 与421同倍率，只取一次。
  if (Math.abs(extra.reduce((n, d) => n + d.formula!.baseRatio * d.hits, 0) - 200 * (1 + (level - 1) / 10)) > 0.001) {
    throw Error(`一定弦连击倍率不符 Lv${level}`);
  }
  base.followHits = extra;
}
