import type { HeroData } from '../../logic/loadout';
import type { LayerInput } from '../../logic/layers';
import type { TeamMods } from '../../logic/damage';

interface SupportBonus {
  skill: string;
  grade: number;
  attributes?: Record<string, number>;
  mods?: TeamMods;
  needs?: 'heal' | 'summon' | 'shield';
}

// 仅处理默认支援计划实际包含的施放。改写既有技能的「提高至」不能作为加算项再次加入。
const rules: SupportBonus[] = [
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
