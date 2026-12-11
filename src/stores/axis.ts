import { parseAxisShare, type AxisShare } from "../logic/axis";
import { createPersistentStore } from "./persist";

function normalizeShare(share: AxisShare): AxisShare {
  // 空组名只在编辑中输入框里临时存在；写入存档时恢复默认名。
  return {
    ...share,
    groups: share.groups.map((group) =>
      group.name.trim() ? group : { ...group, name: "伤害组" },
    ),
  };
}

export const axisStore = createPersistentStore<AxisShare | null>({
  key: "symphoria.axis.v1",
  version: 1,
  fallback: () => null,
  migrate: (raw) => parseAxisShare(raw),
  validate: (value): value is AxisShare | null => value === null || parseAxisShare(value) !== null,
});

export function readAxisShare(): AxisShare | null {
  return axisStore.get();
}

export function saveAxisShare(share: AxisShare): void {
  axisStore.set(normalizeShare(share));
}
