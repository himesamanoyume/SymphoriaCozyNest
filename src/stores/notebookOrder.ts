import { createPersistentStore } from "./persist";

/** 笔记与设施共用的显示顺序；键为 note:<id> / fac:<uid>。 */
export const noteOrderStore = createPersistentStore<string[]>({
  key: "symphoria.noteOrder.v1",
  version: 1,
  fallback: () => [],
  migrate: (raw) => (Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : null),
  validate: (value): value is string[] => Array.isArray(value) && value.every((k) => typeof k === "string"),
});

export const noteKey = (id: string) => `note:${id}`;
export const facilityKey = (uid: string) => `fac:${uid}`;

/** 新增的卡片放到最前；同一批保持传入顺序。 */
export function prependOrder(keys: string[]) {
  if (!keys.length) return;
  noteOrderStore.set((prev) => [...keys, ...prev.filter((key) => !keys.includes(key))]);
}

export function removeOrder(keys: string[]) {
  if (!keys.length) return;
  const removing = new Set(keys);
  noteOrderStore.set((prev) => prev.filter((key) => !removing.has(key)));
}

export function moveOrder(key: string, targetKey: string, before: boolean) {
  if (key === targetKey) return;
  noteOrderStore.set((prev) => {
    const rest = prev.filter((item) => item !== key);
    const target = rest.indexOf(targetKey);
    if (target < 0) return rest;
    rest.splice(before ? target : target + 1, 0, key);
    return rest;
  });
}

/** 首次加载/导入后，把缺失的条目补进顺序：新笔记在前，新设施在后。 */
export function ensureOrder(noteIds: string[], facilityIds: string[]) {
  const noteKeys = noteIds.map(noteKey);
  const facilityKeys = facilityIds.map(facilityKey);
  const valid = new Set([...noteKeys, ...facilityKeys]);
  const current = noteOrderStore.get();
  const kept = current.filter((key) => valid.has(key));
  const seen = new Set(kept);
  const missingNotes = noteKeys.filter((key) => !seen.has(key));
  const next = [...missingNotes, ...kept];
  for (const key of facilityKeys) if (!next.includes(key)) next.push(key);
  if (next.length !== current.length || next.some((key, index) => key !== current[index])) {
    noteOrderStore.set(next);
  }
}
