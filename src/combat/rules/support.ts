import type { HeroData } from '../../logic/loadout';
import type { LayerInput } from '../../logic/layers';
import type { TeamMods } from '../../logic/damage';
import type { EffectAmount } from '../../logic/effects';
import { resolveAmount } from '../../logic/effects';

interface SupportScale {
  attributes: readonly string[];
  amount: EffectAmount;
  upgrade?: { grade: number; extra: number };
}

// 按技能正文的「基础生命值上限」使用来源白值，不借主控面板。连续缩放仍待实测取整。
// 107002266/267 与 107002284/285 参数 B、H 分别是 3200/1600、4800/3200。
const healthScale = (base: number, per: number, cap: number): EffectAmount => ({
  base, cap, scale: { attribute: '5', basis: 'sourceBase', per, gain: 100 },
});
const scales: Record<string, SupportScale> = {
  '10700213': { attributes: ['53', '55'], amount: healthScale(1600, 1000, 3200), upgrade: { grade: 4, extra: 1600 } },
  '10700261': { attributes: ['53', '55'], amount: healthScale(400, 4000, 800) },
  '10800212': { attributes: ['7'], amount: healthScale(1000, 1600, 2000) },
  '10800261': { attributes: ['8'], amount: healthScale(1500, 1000, 3000), upgrade: { grade: 6, extra: 3000 } },
};

export function scaleSupport(skillId: string, attributes: Record<string, number>, hero: HeroData, level: number, grade: number) {
  const rule = scales[skillId];
  if (!rule || !rule.attributes.some(id => attributes[id])) return;
  const base = hero.base[Math.min(hero.base.length, Math.max(1, level)) - 1]?.['5'];
  if (base == null) return;
  const hp = hero.grades.reduce((n, g) => n + (g.grade <= grade ? g.attributes['5'] ?? 0 : 0), base);
  const amount = resolveAmount(rule.amount, { sourceBase: { '5': hp }, sourceTotal: {} });
  if (amount === null) return;
  const extra = rule.upgrade && grade >= rule.upgrade.grade ? rule.upgrade.extra : 0;
  for (const id of rule.attributes) if (attributes[id]) attributes[id] = amount + extra;
}

interface SupportBonus {
  skill: string;
  grade: number;
  attributes?: Record<string, number>;
  mods?: TeamMods;
  needs?: 'heal' | 'summon' | 'shield';
}

// 仅处理默认支援计划实际包含的施放。改写既有技能的「提高至」不能作为加算项再次加入。
const rules: SupportBonus[] = [
  { skill: '10200122', grade: 2, attributes: { '53': 1500 } },
  { skill: '10800322', grade: 2, mods: { vulnerabilityElement: { 雷: 15 } } },
  { skill: '10700313', grade: 6, attributes: { '127': 1800 } },
  { skill: '10800212', grade: 1, needs: 'summon', attributes: { '8': 2000 } },
  { skill: '11100113', grade: 4, mods: { vulnerability: 15 } },
  { skill: '11200212', grade: 4, needs: 'heal', attributes: { '127': 1000 } },
  { skill: '10800513', grade: 2, needs: 'shield', attributes: { '21': 1000 } },
  { skill: '19900113', grade: 6, mods: { allElement: 15 } },
  { skill: '19900812', grade: 6, attributes: { '1229': 600 } },
];

export function supportGrades(hero: HeroData, grade: number, casts: readonly { id?: string }[], facts: LayerInput) {
  return rules.flatMap(rule => {
    if (rule.grade > grade || !casts.some(cast => cast.id === rule.skill)) return [];
    if (rule.needs && !facts.kit?.[rule.needs]) return [];
    const source = hero.grades.find(g => g.grade === rule.grade);
    return source ? [{ ...rule, source }] : [];
  });
}
