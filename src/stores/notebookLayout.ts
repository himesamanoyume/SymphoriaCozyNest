import { createPersistentStore } from "./persist";
import { noteKey, facilityKey, noteOrderStore } from "./notebookOrder";

export type NotebookColumns = string[][];
/** 每种列数各自保留一份摆放；宽度来回变化时直接恢复对应列数的布局。 */
export type NotebookLayouts = Record<string, NotebookColumns>;

const columnKey = (count: number) => String(Math.max(1, count));

const isColumns = (value: unknown): value is NotebookColumns =>
  Array.isArray(value) && value.every((column) => Array.isArray(column) && column.every((key) => typeof key === "string"));

export const noteLayoutStore = createPersistentStore<NotebookLayouts>({
  key: "symphoria.noteLayout.v1",
  version: 2,
  fallback: () => ({}),
  migrate: (raw) => {
    if (isColumns(raw)) return { [String(raw.length)]: raw };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const layouts: NotebookLayouts = {};
    for (const [count, columns] of Object.entries(raw)) {
      if (isColumns(columns)) layouts[count] = columns;
    }
    return layouts;
  },
  validate: (value): value is NotebookLayouts =>
    !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.values(value).every((columns) => isColumns(columns)),
});

export function distributeColumns(keys: string[], count: number): NotebookColumns {
  const columns: NotebookColumns = Array.from({ length: Math.max(1, count) }, () => []);
  keys.forEach((key, index) => columns[index % columns.length].push(key));
  return columns;
}

export function roundRobinInverse(columns: NotebookColumns): string[] {
  const longest = Math.max(0, ...columns.map((column) => column.length));
  const keys: string[] = [];
  for (let row = 0; row < longest; row += 1) {
    for (const column of columns) {
      if (row < column.length) keys.push(column[row]);
    }
  }
  return keys;
}

function reconcile(
  columns: NotebookColumns,
  valid: Set<string>,
  noteKeys: string[],
  facilityKeys: string[],
): NotebookColumns {
  const seen = new Set<string>();
  const next = columns.map((column) =>
    column.filter((key) => {
      if (!valid.has(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  );
  const missingNotes = noteKeys.filter((key) => !seen.has(key));
  const missingFacilities = facilityKeys.filter((key) => !seen.has(key));
  if (missingNotes.length) next[0] = [...missingNotes, ...next[0]];
  if (missingFacilities.length) next[next.length - 1].push(...missingFacilities);
  return next;
}

const columnsEqual = (a: NotebookColumns, b: NotebookColumns) =>
  a.length === b.length &&
  a.every((column, index) => {
    const other = b[index] ?? [];
    return column.length === other.length && column.every((key, i) => key === other[i]);
  });

/** 首次加载/导入/列数变化时，取该列数的快照；没有快照才从全局顺序派生。 */
export function ensureLayout(noteIds: string[], facilityIds: string[], count: number) {
  const wanted = Math.max(1, count);
  const key = columnKey(wanted);
  const noteKeys = noteIds.map(noteKey);
  const facilityKeys = facilityIds.map(facilityKey);
  const valid = new Set([...noteKeys, ...facilityKeys]);
  const layouts = noteLayoutStore.get();
  const existing = layouts[key];

  if (existing) {
    const columns = reconcile(existing, valid, noteKeys, facilityKeys);
    if (!columnsEqual(columns, existing)) {
      noteLayoutStore.set({ ...layouts, [key]: columns });
      noteOrderStore.set(columns.flat());
    }
    return;
  }

  const noteSet = new Set(noteKeys);
  const facilitySet = new Set(facilityKeys);
  const canonical = noteOrderStore.get().filter((item) => valid.has(item));
  const base = canonical.length ? canonical : [...noteKeys, ...facilityKeys];
  const seen = new Set(base);
  const keys = [
    ...noteKeys.filter((item) => !seen.has(item)),
    ...base,
    ...facilityKeys.filter((item) => !seen.has(item)),
  ].filter((item) => noteSet.has(item) || facilitySet.has(item));
  const columns = distributeColumns([...new Set(keys)], wanted);
  noteLayoutStore.set({ ...layouts, [key]: columns });
  if (!canonical.length) noteOrderStore.set(columns.flat());
}

/** 新增卡片：所有已保存的列数都把卡片放到第一列最前面。 */
export function prependLayout(keys: string[]) {
  if (!keys.length) return;
  noteOrderStore.set((prev) => [...keys, ...prev.filter((key) => !keys.includes(key))]);
  const layouts = noteLayoutStore.get();
  const counts = Object.keys(layouts);
  if (!counts.length) return;
  const next: NotebookLayouts = {};
  for (const [count, columns] of Object.entries(layouts)) {
    const copy = columns.map((column) => [...column]);
    if (!copy.length) continue;
    copy[0] = [...keys, ...copy[0].filter((key) => !keys.includes(key))];
    next[count] = copy;
  }
  noteLayoutStore.set(next);
}

export function removeLayout(keys: string[]) {
  if (!keys.length) return;
  const removing = new Set(keys);
  noteOrderStore.set((prev) => prev.filter((key) => !removing.has(key)));
  const layouts = noteLayoutStore.get();
  if (!Object.keys(layouts).length) return;
  const next: NotebookLayouts = {};
  for (const [count, columns] of Object.entries(layouts)) {
    next[count] = columns.map((column) => column.filter((key) => !removing.has(key)));
  }
  noteLayoutStore.set(next);
}

export function moveLayout(count: number, key: string, targetKey: string, before: boolean) {
  if (key === targetKey) return;
  const columnCount = columnKey(count);
  const layouts = noteLayoutStore.get();
  const current = layouts[columnCount];
  if (!current) return;
  const columns = current.map((column) => [...column]);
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
    noteLayoutStore.set({ ...layouts, [columnCount]: columns });
    noteOrderStore.set(columns.flat());
    return;
  }
}
