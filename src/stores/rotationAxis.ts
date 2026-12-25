import { parseAxisShare, type AxisShare } from "../logic/axis";
import { createPersistentStore } from "./persist";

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
