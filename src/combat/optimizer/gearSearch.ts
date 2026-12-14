import type { AxisEntry } from '../../logic/axis';
import type { Equipment, LoadoutData } from '../../logic/loadout';
import type { OutputAction } from '../../logic/outputObjective';
import { markAttack, markCost } from '../rules/marks';
import { factorFamily, selectedFactors, type PetBuild, type PetBuildData } from '../../logic/petBuild';

/** 仅用于候选初排；真正的排名总是重放整条轴。按动作倍率、击数和目标数归一。 */
export function axisWeights(axis: readonly AxisEntry[]): OutputAction[] {
  const rows = axis.map(entry => {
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
    if (!item.set.effects.some(e => e.pieces === 4 && /全队|受治疗角色|敌方/.test(e.description))) continue;
    const slots = sets.get(item.set.id) ?? new Map<number, Equipment>();
    const before = slots.get(item.slot);
    const rarity = (e: Equipment) => Number(e.rarityLabel?.replace(/\D/g, '') || 0);
    if (!before || rarity(item) > rarity(before)) slots.set(item.slot, item);
    sets.set(item.set.id, slots);
  }
  return [...sets.values()].filter(slots => slots.size === 4).map(slots => [2,3,4,5].map(slot => slots.get(slot)!));
}

/** 闪光因子和天生因子分别做一次局部替换，不允许顶掉已有学习槽或同族重复。 */
export function factorVariants(data: PetBuildData, pet: string, build: PetBuild): PetBuild[] {
  const profile = data.pets[pet];
  if (!profile) return [];
  const current = selectedFactors(data, profile, build);
  const variants: PetBuild[] = [];
  for (const factor of data.factors) {
    if (factor.unresolved || factor.rarity < 3) continue;
    const shiny = factor.rarity === 6;
    if (shiny ? !build.shiny : !profile.innate.includes(factor.id)) continue;
    const old = shiny ? build.shinyFactor : build.innate;
    if (old === factor.id || current.some(f => f.id !== old && factorFamily(f) === factorFamily(factor))) continue;
    variants.push(shiny ? { ...build, shinyFactor: factor.id } : { ...build, innate: factor.id });
  }
  return variants;
}
