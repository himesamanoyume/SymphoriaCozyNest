import { createPersistentStore } from "./persist";
import { noteKey, facilityKey, noteOrderStore } from "./notebookOrder";

export type NotebookColumns = string[][];
/** 每种列数各自保留一份摆放；宽度来回变化时直接恢复对应列数的布局。 */
export type NotebookLayouts = Record<string, NotebookColumns>;

const columnKey = (count: number) => String(Math.max(1, count));

const isColumns = (value: unknown): value is NotebookColumns =>
  Array.isArray(value) && value.every((column) => Array.isArray(column) && column.every((key) => typeof key === "string"));

/** 读回旧数据：旧版本可能把卡片全堆在首列/末列，读的时候顺手摊平。 */
export function migrateLayouts(raw: unknown): NotebookLayouts | null {
  if (isColumns(raw)) return { [String(raw.length)]: balanceColumns(raw) };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const layouts: NotebookLayouts = {};
  for (const [count, columns] of Object.entries(raw)) {
    if (isColumns(columns)) layouts[count] = balanceColumns(columns);
  }
  return layouts;
}

export const noteLayoutStore = createPersistentStore<NotebookLayouts>({
  key: "symphoria.noteLayout.v1",
  /** 3：旧版本存下的布局可能把卡片全堆在首列、末列，迁移时重新摊平，避免中间空出整列。 */
  version: 3,
  fallback: () => ({}),
  migrate: (raw) => migrateLayouts(raw),
  validate: (value): value is NotebookLayouts =>
    !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.values(value).every((columns) => isColumns(columns)),
});

export function distributeColumns(keys: string[], count: number): NotebookColumns {
  const columns: NotebookColumns = Array.from({ length: Math.max(1, count) }, () => []);
  keys.forEach((key, index) => columns[index % columns.length].push(key));
  return columns;
}

/**
 * 只要某一列有卡片而另一列空着，这一列就会在页面上留下整条空洞，
 * 而且空洞会随每次按列映射传给其它列数（缩窄后只剩「首列 + 末列」两堆卡片）。
 * 这里把卡片按阅读顺序重新摊到各列；各列都不空时原样返回，不动用户自己的摆放。
 */
export function balanceColumns(columns: NotebookColumns): NotebookColumns {
  if (columns.length < 2) return columns;
  if (columns.every((column) => column.length > 0)) return columns;
  const keys = roundRobinInverse(columns);
  if (!keys.length) return columns;
  return distributeColumns(keys, columns.length);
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

/**
 * 列数变化时按列映射重排，而不是把卡片按扁平顺序重新洗一遍。
 * 变窄：旧列按比例并到新列，合并的几列按行交错，原来同一视觉行的卡片仍挨在一起；
 * 变宽：旧列按行分摊到对应范围的新列，避免多出来的列空着。
 * 每列内部的先后顺序都会保留，左上角的第一张卡始终留在左上角。
 */
export function remapColumns(columns: NotebookColumns, count: number): NotebookColumns {
  const wanted = Math.max(1, count);
  const next: NotebookColumns = Array.from({ length: wanted }, () => []);
  const total = columns.length;
  if (!total) return next;

  if (wanted < total) {
    const buckets: NotebookColumns[] = Array.from({ length: wanted }, () => []);
    columns.forEach((column, index) => {
      const target = total === 1 ? 0 : Math.round((index * (wanted - 1)) / (total - 1));
      buckets[Math.min(wanted - 1, Math.max(0, target))].push(column);
    });
    buckets.forEach((sources, target) => {
      const longest = Math.max(0, ...sources.map((column) => column.length));
      for (let row = 0; row < longest; row += 1) {
        for (const source of sources) if (row < source.length) next[target].push(source[row]);
      }
    });
    return next;
  }

  columns.forEach((column, index) => {
    const start = Math.min(wanted - 1, Math.floor((index * wanted) / total));
    const end = Math.max(start, Math.min(wanted - 1, Math.ceil(((index + 1) * wanted) / total) - 1));
    const span = end - start + 1;
    column.forEach((key, row) => next[start + (row % span)].push(key));
  });
  return next;
}

function nearestLayout(layouts: NotebookLayouts, wanted: number) {
  const entries = Object.entries(layouts)
    .map(([count, columns]) => ({ count: Number(count), columns }))
    .filter((entry) => Number.isInteger(entry.count) && entry.count > 0 && entry.columns.length > 0);
  if (!entries.length) return null;
  const below = entries.filter((entry) => entry.count < wanted).sort((a, b) => b.count - a.count)[0];
  if (below) return below;
  return entries.sort((a, b) => a.count - b.count)[0];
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

/** 快照里已经包含了多少张当前卡片。少于总数说明这份布局是派生来的，可以补空列。 */
const coveredKeys = (columns: NotebookColumns, valid: Set<string>) => {
  const seen = new Set<string>();
  for (const column of columns) for (const key of column) if (valid.has(key) && !seen.has(key)) seen.add(key);
  return seen.size;
};

/** 某列数下的实际摆放：优先用该列数的快照，否则从最接近的一份映射过来。 */
export function columnsFor(
  layouts: NotebookLayouts,
  noteKeys: string[],
  facilityKeys: string[],
  count: number,
): NotebookColumns {
  const wanted = Math.max(1, count);
  const valid = new Set([...noteKeys, ...facilityKeys]);
  const existing = layouts[columnKey(wanted)];
  if (existing) {
    const columns = reconcile(existing, valid, noteKeys, facilityKeys);
    // 用户自己拖出来的空列要保留；只有快照缺卡（导入/旧数据）时才补，避免留下整列空洞。
    return coveredKeys(existing, valid) === valid.size ? columns : balanceColumns(columns);
  }
  const nearest = nearestLayout(layouts, wanted);
  if (nearest) return balanceColumns(reconcile(remapColumns(nearest.columns, wanted), valid, noteKeys, facilityKeys));
  // 还没有任何列布局：沿用旧的扁平顺序（迁移而来）作为初始分列依据。
  const canonical = noteOrderStore.get().filter((item) => valid.has(item));
  const ordered = canonical.length
    ? [...canonical, ...noteKeys.filter((item) => !canonical.includes(item))]
    : [...noteKeys, ...facilityKeys];
  return reconcile(distributeColumns([...new Set(ordered)], wanted), valid, noteKeys, facilityKeys);
}

/** 首次加载/导入/列数变化时，取该列数的快照；没有快照才从最接近的布局映射，并补掉整列空洞。 */
export function ensureLayout(noteIds: string[], facilityIds: string[], count: number) {
  const wanted = Math.max(1, count);
  const key = columnKey(wanted);
  const noteKeys = noteIds.map(noteKey);
  const facilityKeys = facilityIds.map(facilityKey);
  const layouts = noteLayoutStore.get();
  const existing = layouts[key];
  const columns = balanceColumns(columnsFor(layouts, noteKeys, facilityKeys, wanted));

  if (existing && columnsEqual(columns, existing)) return;
  noteLayoutStore.set({ ...layouts, [key]: columns });
  noteOrderStore.set(columns.flat());
}

/** 新增卡片：所有已保存的列数都把卡片放到第一列最前面；本来空着的列会被摊平，不留整列空洞。 */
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
    next[count] = balanceColumns(copy);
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
    next[count] = balanceColumns(columns.map((column) => column.filter((key) => !removing.has(key))));
  }
  noteLayoutStore.set(next);
}

/** 把一张或多张卡片整块搬到目标卡前/后；多张时保持它们在屏幕上的阅读顺序。 */
export function moveLayoutMany(count: number, keys: Iterable<string>, targetKey: string, before: boolean) {
  const set = new Set(keys);
  if (!set.size || set.has(targetKey)) return;
  const columnCount = columnKey(count);
  const layouts = noteLayoutStore.get();
  const current = layouts[columnCount];
  if (!current) return;
  const columns = current.map((column) => [...column]);
  const block = roundRobinInverse(columns).filter((key) => set.has(key));
  if (!block.length) return;
  for (const column of columns) {
    for (const key of set) {
      const index = column.indexOf(key);
      if (index >= 0) column.splice(index, 1);
    }
  }
  for (let c = 0; c < columns.length; c += 1) {
    const index = columns[c].indexOf(targetKey);
    if (index < 0) continue;
    columns[c].splice(before ? index : index + 1, 0, ...block);
    noteLayoutStore.set({ ...layouts, [columnCount]: columns });
    noteOrderStore.set(columns.flat());
    return;
  }
  // 目标不在这份布局里（例如拖到空白处）：整块落到最后一列末尾，至少不丢卡。
  columns[columns.length - 1].push(...block);
  noteLayoutStore.set({ ...layouts, [columnCount]: columns });
  noteOrderStore.set(columns.flat());
}

export function moveLayout(count: number, key: string, targetKey: string, before: boolean) {
  moveLayoutMany(count, [key], targetKey, before);
}
