import { parseAxisShare, type AxisShare } from "../logic/axis";
import { createPersistentStore } from "./persist";
import type { HeroSkillSelections } from '../combat/contracts';

/** 分享格式只携带主控等级；三人的本地选择不依赖是否已经求解。 */
export const rotationSkillStore = createPersistentStore<HeroSkillSelections | null>({
  key: 'symphoria.rotationSkills.v1', version: 1, fallback: () => null,
  validate: (value): value is HeroSkillSelections | null => value === null ||
    (typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(levels =>
      levels && typeof levels === 'object' && !Array.isArray(levels) &&
      Object.values(levels).every(level => Number.isInteger(level) && Number(level) > 0))),
});

export const rotationAxisStore = createPersistentStore<AxisShare | null>({
  key: "symphoria.rotationAxis.v1",
  version: 1,
  fallback: () => null,
  migrate: (raw) => parseAxisShare(raw),
  validate: (value): value is AxisShare | null => value === null || parseAxisShare(value) !== null,
});

export function readRotationAxisShare(): AxisShare | null {
  return rotationAxisStore.get();
}

export function saveRotationAxisShare(share: AxisShare): void {
  rotationAxisStore.set({ ...share, groups: share.groups.map(g => g.name.trim() ? g : { ...g, name: "伤害组" }) });
}
