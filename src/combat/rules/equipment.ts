import type { Equipment, LoadoutData } from '../../logic/loadout';
import type { TeamMemberState } from '../../logic/teamSolve';

// 页面、正式求解、支援动作和目标效果共用同一身份与部位校验。
const catalog = new WeakMap<LoadoutData, Map<string, Equipment>>();
export function equippedItem(data: LoadoutData, id: string, slot: number) {
  let index = catalog.get(data);
  if (!index) {
    index = new Map(data.equipment.map(item => [item.id, item]));
    catalog.set(data, index);
  }
  const item = index.get(id);
  return item?.slot === slot ? item : undefined;
}

export function equippedSets(data: LoadoutData, member: Pick<TeamMemberState, 'equipment'>) {
  const sets = new Map<string, { set: NonNullable<Equipment['set']>; count: number }>();
  for (const [index, choice] of member.equipment.entries()) {
    if (!choice) continue;
    const set = equippedItem(data, choice.id, index + 1)?.set;
    if (!set) continue;
    const cur = sets.get(set.id);
    if (cur) cur.count++;
    else sets.set(set.id, { set, count: 1 });
  }
  return sets.values();
}

export const targetSet = '19998215';
export function hasTargetSet(data: LoadoutData, member: TeamMemberState) {
  for (const { set, count } of equippedSets(data, member)) {
    if (set.effects.some(e => e.id === targetSet && count >= e.pieces)) return true;
  }
  return false;
}
