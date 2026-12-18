import type { AxisEntry } from '../../logic/axis';
import type { Equipment, LoadoutData } from '../../logic/loadout';
import type { OutputAction } from '../../logic/outputObjective';
import { markAttack, markCost } from '../rules/marks';
import { factorFamily, factorSlotKey, mutableFactors, selectedFactors, type PetBuild, type PetBuildData } from '../../logic/petBuild';
import type { TeamMemberState } from '../contracts';
import { petTechniqueDamage } from '../../logic/petOutput';
import type { PetSkillsMap } from '../../logic/team';
import { supportGearIds } from '../rules/supportGear';
import { targetSet } from '../rules/equipment';

/** “灵巧聪慧”换人时，单换任一槽可能都不增分。枚举把易伤移到另一只可命中的奇波，
 * 同时释放原持有者的闪光槽；只枚举合法替换，不修改其余先天或学习槽。 */
export function contactTransfers(data: PetBuildData, pets: PetSkillsMap, team: TeamMemberState[], facts?: import('../rules/petFacts').PetFacts) {
  const trials: TeamMemberState[][] = [];
  const variants = team.map(m => m.pet && m.petBuild?.shiny && pets[m.pet] && petTechniqueDamage(pets[m.pet], facts?.[m.pet]).length
    ? factorVariants(data, m.pet, m.petBuild).filter(b => b.shinyFactor !== m.petBuild?.shinyFactor) : []);
  for (const [i, member] of team.entries()) {
    if (member.petBuild?.shinyFactor !== '533817') continue;
    for (const [j, choices] of variants.entries()) {
      const contact = choices.find(b => b.shinyFactor === '533817');
      if (!contact || i === j) continue;
      for (const replacement of variants[i]) {
        const trial = [...team];
        trial[i] = { ...member, petBuild: replacement };
        trial[j] = { ...team[j], petBuild: contact };
        trials.push(trial);
      }
    }
  }
  return trials;
}

/** 先排除其他槽已占用的具体档位；只有仍可选的高档能在本槽替代低档。 */
export function learnedVariants(data: PetBuildData, pet: string, build: PetBuild, slot: number): PetBuild[] {
  const profile = data.pets[pet];
  if (!profile || !Number.isInteger(slot) || slot < 0 || slot >= 7 - Number(build.shiny) || slot > build.learned.length) return [];
  const old = build.learned[slot];
  const remaining = { ...build, learned: build.learned.map((id, i) => i === slot ? '' : id) };
  const occupied = new Set(selectedFactors(data, profile, remaining).map(factorSlotKey));
  const options = mutableFactors(data, profile).filter(f => f.rarity >= 3 && !occupied.has(factorSlotKey(f)));
  const result: PetBuild[] = [];
  for (const factor of options) {
    if (factor.id === old) continue;
    if (factor.static && options.some(other => other.static && other.rarity > factor.rarity
      && factorFamily(other) === factorFamily(factor) && Object.values(other.attributes).every(n => n >= 0)
      && Object.entries(factor.attributes).every(([key, value]) => (other.attributes[key] ?? 0) >= value))) continue;
    const learned = [...build.learned];
    learned[slot] = factor.id;
    result.push({ ...build, learned });
  }
  return result;
}

/** 仅用于候选初排；真正的排名总是重放整条轴。按动作倍率、击数和目标数归一。 */
export function axisWeights(axis: readonly AxisEntry[]): OutputAction[] {
  const rows = axis.filter(e => !e.component.reference && !e.component.inactiveVariant).map(entry => {
    let component = entry.component;
    if (component.mark) {
      const [el, count] = Object.entries(markCost(component, entry.consume))[0];
      component = markAttack(component, el, count);
    }
    return { parts: [[component]], weight: Math.max(0, component.ratio) * component.hits * (entry.hits ?? 1) };
  });
  const total = rows.reduce((sum, row) => sum + row.weight, 0);
  return total ? rows.map(row => ({ ...row, weight: row.weight / total })) : [];
}

/** 队友不计自身直伤。每套按部位取最高品质代表，整队重算时再验证触发和受益对象。 */
export function supportSets(data: LoadoutData) {
  const sets = new Map<string, Map<number, Equipment>>();
  for (const item of data.equipment) {
    if (!item.set || item.slot < 2 || item.slot > 5) continue;
    if (!item.set.effects.some(e => e.pieces === 4 && (supportGearIds.has(e.id) || e.id === targetSet))) continue;
    const slots = sets.get(item.set.id) ?? new Map<number, Equipment>();
    const before = slots.get(item.slot);
    const rarity = (e: Equipment) => Number(e.rarityLabel?.replace(/\D/g, '') || 0);
    if (!before || rarity(item) > rarity(before)) slots.set(item.slot, item);
    sets.set(item.set.id, slots);
  }
  return [...sets.values()].filter(slots => slots.size === 4).map(slots => [2,3,4,5].map(slot => slots.get(slot)!));
}

/** 闪光因子和天生因子分别做一次局部替换，保留学习槽，排除同名同档重复。 */
export function factorVariants(data: PetBuildData, pet: string, build: PetBuild): PetBuild[] {
  const profile = data.pets[pet];
  if (!profile) return [];
  const current = selectedFactors(data, profile, build);
  const variants: PetBuild[] = [];
  for (const factor of data.factors) {
    if (factor.unresolved || factor.rarity < 3) continue;
    const shiny = factor.rarity === 6;
    if (shiny ? !build.shiny || !profile.shiny?.includes(factor.id) : !profile.innate.includes(factor.id)) continue;
    const old = shiny ? build.shinyFactor : build.innate;
    if (old === factor.id || current.some(f => f.id !== old && factorSlotKey(f) === factorSlotKey(factor))) continue;
    variants.push(shiny ? { ...build, shinyFactor: factor.id } : { ...build, innate: factor.id });
  }
  return variants;
}
