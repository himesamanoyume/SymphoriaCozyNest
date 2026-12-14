import type { DamageComponent } from './skills';
import { computePetPanel, defaultPetBuild, petSkillText, selectedFactors, type PetBuild, type PetBuildData } from './petBuild';
import { petTechniques, plannedCastCount, type PetSkillData } from './team';
import { computeDamage, type DamageResult, type TargetProfile } from './damage';
import { resolvedAttributes } from './effects';
import { petExtraEffects, petSkillEffects } from './petEffects';
import { applyOpening, type PetOpening } from '../combat/rules/petOpening';

/** 一次特技内的多次命中只放大该段伤害，不能增加施放类增益层数。 */
function periodicHits(line: string): number {
  const interval = /每(?:隔)?([\d.]+)?秒/.exec(line);
  if (!interval) return 1;
  const limit = /最多(\d+)次/.exec(line);
  if (limit) return Number(limit[1]);
  const duration = /持续([\d.]+)秒/.exec(line);
  if (!duration) return 0; // 只有间隔、没有时长的接触伤害不猜次数
  const projectiles = /放出(\d+)枚[^，]+，攻击同一敌方，每枚/.exec(line);
  return Math.floor(Number(duration[1]) / Number(interval[1] ?? 1)) * Number(projectiles?.[1] ?? 1);
}

// 各段按全部投射物命中的理论上限。总计倍率不再乘枚数，第二段只有明确逐枚时才乘。
const projectiles: Record<string, number[]> = {
  '50005401': [6], '50005504': [6], '50005601': [9, 9], '50005801': [7],
  '50006701': [6, 1], '50006801': [8, 1], '50011701': [3, 1], '50011801': [6, 1],
  '50013801': [3], '50013901': [6], '50014001': [12], '50022001': [10, 1, 1],
  '50024901': [1, 5], '50051601': [8], '50051701': [8, 1], '50051801': [15, 1],
  '50054401': [6], '50060901': [1], '50061001': [3], '50061101': [9], '50075301': [6, 1],
};
export function petTechniqueDamage(pet: PetSkillData): DamageComponent[] {
  const skill = petTechniques(pet)[0];
  if (!skill) return [];
  const parts: DamageComponent[] = [];
  for (const line of petSkillText(skill).split(/[。；\n]/)) {
    if (/^\s*「[^」]+」[：:]/.test(line)) continue;
    if (/若已获得「缘聚」/.test(line)) continue; // 轴首没有九层「缘」的前置行动
    const ticks = periodicHits(line);
    if (!ticks) continue;
    for (const m of line.matchAll(/(?:(\d+)次\s*)?(\d+(?:\.\d+)?)\s*%\s*(攻击力|防御力|生命值上限)的?([火风地木冰水雷光暗无])属性伤害/g)) {
      parts.push({
        key: `${skill.id}:technique:${parts.length}`, name: skill.title, label: skill.title,
        basis: m[3] === '攻击力' ? 'ATK' : m[3] === '防御力' ? 'DEF' : 'MAXHP',
        ratio: Number(m[2]), hits: Number(m[1] ?? 1) * ticks * (projectiles[skill.id]?.[parts.length] ?? 1), element: m[4],
        type: 'normal', category: '奇波特技', canCrit: true, sourceText: line,
      });
    }
  }
  return parts;
}

export function petOutputPanel(data: PetBuildData, id: string, input?: PetBuild) {
  const profile = data.pets[id];
  if (!profile) return null;
  const build = input ?? defaultPetBuild(profile);
  const factors = selectedFactors(data, profile, build);
  const panel = computePetPanel(data, profile, build, factors);
  const totals: Record<string, number> = { '8': 15000, ...panel.total };
  for (const f of factors) {
    if (!f.static || f.unresolved) continue;
    for (const [id, value] of Object.entries(f.attributes)) {
      if (['8', '21', '29', '107', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60'].includes(id)) {
        totals[id] = (totals[id] ?? 0) + value;
      }
    }
  }
  return { level: panel.level, totals, base: panel.base, factors };
}

/** 轴首的奇波特技用奇波自身的面板及已建模的特技自身增益，不借用角色面板。 */
export function evaluatePetTechnique(
  data: PetBuildData | undefined,
  id: string | null,
  pet: PetSkillData | undefined,
  build: PetBuild | undefined,
  targetFor: (element: string) => TargetProfile,
  opening: PetOpening = { attributes: {}, allElement: 0 },
) {
  const parts: { component: DamageComponent; damage: number; result: DamageResult }[] = [];
  if (data && id && pet) {
    const panel = petOutputPanel(data, id, build);
    const skill = petTechniques(pet)[0];
    if (panel && skill) {
      const source = petSkillEffects.get(skill.id) ?? petExtraEffects.get(skill.id);
      if (source) {
        const bonus = resolvedAttributes(source, {
          targetKind: 'pet', targetElements: pet.element.split(/[、/]/), isSelf: true,
          sourceBase: panel.totals, sourceTotal: panel.totals,
        });
        for (const [attr, value] of Object.entries(bonus)) panel.totals[attr] = (panel.totals[attr] ?? 0) + value;
      }
      const mods = applyOpening(panel.totals, panel.base, data.pets[id].traits, panel.factors, opening);
      const times = plannedCastCount('特技', petSkillText(skill));
      for (const component of petTechniqueDamage(pet)) {
        const result = computeDamage(component, panel.totals, panel.level, targetFor(component.element), mods);
        parts.push({ component, damage: result.expected * times, result });
      }
    }
  }
  return { parts, total: parts.reduce((sum, part) => sum + part.damage, 0) };
}
