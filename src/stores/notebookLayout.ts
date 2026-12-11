import { createPersistentStore } from "./persist";
import { noteKey, facilityKey, noteOrderStore } from "./notebookOrder";

/** 卡片按列显式存储；拖动可以精确落到某一列的第一个位置。 */
export type NotebookColumns = string[][];

export const noteLayoutStore = createPersistentStore<NotebookColumns>({
  key: "symphoria.noteLayout.v1",
  version: 1,
  fallback: () => [],
  migrate: (raw) =>
    Array.isArray(raw) && raw.every(Array.isArray)
      ? raw.map((column) => (column as unknown[]).filter((key): key is string => typeof key === "string"))
      : null,
  validate: (value): value is NotebookColumns =>
    Array.isArray(value) && value.every((column) => Array.isArray(column) && column.every((key) => typeof key === "string")),
});

export function distributeColumns(keys: string[], count: number): NotebookColumns {
  const columns: NotebookColumns = Array.from({ length: Math.max(1, count) }, () => []);
  keys.forEach((key, index) => columns[index % columns.length].push(key));
  return columns;
}

/** 首次加载/导入/列数变化时，按顺序重新分列。 */
export function ensureLayout(noteIds: string[], facilityIds: string[], count: number) {
  const wanted = Math.max(1, count);
  const noteKeys = noteIds.map(noteKey);
  const facilityKeys = facilityIds.map(facilityKey);
  const valid = new Set([...noteKeys, ...facilityKeys]);
  const current = noteLayoutStore.get();

  let columns: NotebookColumns;
  if (current.length === wanted) {
    const seen = new Set<string>();
    columns = current.map((column) =>
      column.filter((key) => {
        if (!valid.has(key) || seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    );
    const missingNotes = noteKeys.filter((key) => !seen.has(key));
    const missingFacilities = facilityKeys.filter((key) => !seen.has(key));
    if (missingNotes.length) columns[0] = [...missingNotes, ...columns[0]];
    if (missingFacilities.length) columns[columns.length - 1].push(...missingFacilities);
  } else {
    const flat = current.length
      ? current.flat()
      : noteOrderStore.get();
    const missingNotes = noteKeys.filter((key) => !flat.includes(key));
    const seen = new Set<string>();
    const keys: string[] = [];
    for (const key of [...missingNotes, ...flat, ...noteKeys, ...facilityKeys]) {
      if (!valid.has(key) || seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
    columns = distributeColumns(keys, wanted);
  }

  const changed =
    columns.length !== current.length ||
    columns.some((column, index) => {
      const previous = current[index] ?? [];
      return column.length !== previous.length || column.some((key, i) => key !== previous[i]);
    });
  if (changed) {
    noteLayoutStore.set(columns);
    noteOrderStore.set(columns.flat());
  }
}

export function prependLayout(keys: string[]) {
  if (!keys.length) return;
  noteOrderStore.set((prev) => [...keys, ...prev.filter((key) => !keys.includes(key))]);
  const current = noteLayoutStore.get();
  if (!current.length) return; // 还没有布局时由 ensureLayout 统一播种
  const columns = current.map((column) => [...column]);
  columns[0] = [...keys, ...columns[0].filter((key) => !keys.includes(key))];
  noteLayoutStore.set(columns);
  noteOrderStore.set(columns.flat());
}

export function removeLayout(keys: string[]) {
  if (!keys.length) return;
  const removing = new Set(keys);
  noteOrderStore.set((prev) => prev.filter((key) => !removing.has(key)));
  const current = noteLayoutStore.get();
  if (!current.length) return;
  const columns = current.map((column) => column.filter((key) => !removing.has(key)));
  noteLayoutStore.set(columns);
  noteOrderStore.set(columns.flat());
}

export function moveLayout(key: string, targetKey: string, before: boolean) {
  if (key === targetKey) return;
  const columns = noteLayoutStore.get().map((column) => [...column]);
  let source: { column: number; index: number } | null = null;
  for (let c = 0; c < columns.length; c += 1) {
    const index = columns[c].indexOf(key);
    if (index >= 0) {
      source = { column: c, index };
      break;
    }
  }
  if (!source) return;
  columns[source.column].splice(source.index, 1);
  for (let c = 0; c < columns.length; c += 1) {
    const index = columns[c].indexOf(targetKey);
    if (index < 0) continue;
    columns[c].splice(before ? index : index + 1, 0, key);
    noteLayoutStore.set(columns);
    noteOrderStore.set(columns.flat());
    return;
  }
}
