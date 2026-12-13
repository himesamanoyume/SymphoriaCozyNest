import { computeDamage, type TeamMods } from './damage';
import type { DamageComponent } from './skills';
import type { TargetProfile } from './damage';

/** 单段最多按命中几名敌人算（范围伤害模拟）。 */
export const AXIS_HITS_MAX = 20;
export const MARK_ELEMENTS = ['火', '风', '地', '木', '冰', '水', '雷', '光', '暗'] as const;
export const MARK_CAP = 5;

export interface AxisSegmentState {
  id: string;
  componentKey: string;
  /** 这一段同时命中几名敌人（范围伤害用），1–20，默认 1。 */
  hits: number;
  /** 每段自己的印记收支；元素 → 枚数。 */
  consume: Record<string, number>;
  produce: Record<string, number>;
  groupId: string | null;
}
export interface AxisGroup {
  id: string;
  name: string;
  description: string;
  /** 标签组颜色，取 Edge 标签组的色板。 */
  color: string;
}
export const AXIS_GROUP_COLORS = ['#d94f8a', '#c96b9f', '#a06bd9', '#7b7be0', '#4f8fd9', '#4fb8c9', '#4fc9a6', '#e0a34f', '#9a9a9a'];
export interface AxisShare {
  version: 1;
  heroId: string;
  heroName?: string;
  skillLevels?: Record<string, number>;
  segments: AxisSegmentState[];
  groups: AxisGroup[];
}

const isRecordOfNumbers = (value: unknown): value is Record<string, number> =>
  !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.entries(value).every(([key, n]) => key.length > 0 && Number.isFinite(n) && Number(n) >= 0);

export function parseAxisShare(value: unknown): AxisShare | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (data.version !== 1 || typeof data.heroId !== 'string' || !data.heroId || !Array.isArray(data.segments)) return null;
  const segments: AxisSegmentState[] = [];
  for (const raw of data.segments) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const s = raw as Record<string, unknown>;
    if (typeof s.id !== 'string' || typeof s.componentKey !== 'string' || !isRecordOfNumbers(s.consume) || !isRecordOfNumbers(s.produce)) return null;
    const hits = typeof s.hits === 'number' && Number.isFinite(s.hits)
      ? Math.min(AXIS_HITS_MAX, Math.max(1, Math.round(s.hits)))
      : 1;
    segments.push({
      id: s.id,
      componentKey: s.componentKey,
      hits,
      consume: s.consume,
      produce: s.produce,
      groupId: typeof s.groupId === 'string' || s.groupId === null ? s.groupId : null,
    });
  }
  const groups: AxisGroup[] = [];
  for (const raw of Array.isArray(data.groups) ? data.groups : []) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const g = raw as Record<string, unknown>;
    if (typeof g.id !== 'string' || typeof g.name !== 'string') continue;
    groups.push({
      id: g.id,
      name: g.name.trim() || '伤害组',
      description: typeof g.description === 'string' ? g.description : '',
      color: typeof g.color === 'string' && g.color ? g.color : AXIS_GROUP_COLORS[groups.length % AXIS_GROUP_COLORS.length],
    });
  }
  const skillLevels = isRecordOfNumbers(data.skillLevels)
    ? Object.fromEntries(Object.entries(data.skillLevels).map(([id, level]) => [id, Math.max(1, Math.round(level))]))
    : undefined;
  return { version: 1, heroId: data.heroId, heroName: typeof data.heroName === 'string' ? data.heroName : undefined, skillLevels, segments, groups };
}

/** 把选中的段收进组；组落在最早被选中的那一段原来的位置。 */
export function groupSegmentsAtEarliest(
  segments: AxisSegmentState[],
  ids: Iterable<string>,
  groupId: string
): AxisSegmentState[] | null {
  const set = new Set(ids);
  const first = segments.findIndex(s => set.has(s.id));
  if (first < 0) return null;
  const before = segments.slice(0, first).filter(s => !set.has(s.id)).length;
  const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId }));
  const next = segments.filter(s => !set.has(s.id));
  next.splice(before, 0, ...block);
  return next;
}

/** 整组换位；目标是另一个组或某个未分组段。目标是组内段时按整组边界落位，不劈开目标组。 */
export function moveGroupRun(
  segments: AxisSegmentState[],
  groupId: string,
  targetGroupId: string | null,
  targetSegmentId: string | null,
  before: boolean
): AxisSegmentState[] | null {
  const ids = new Set(segments.filter(s => s.groupId === groupId).map(s => s.id));
  if (!ids.size) return null;
  const block = segments.filter(s => ids.has(s.id));
  const rest = segments.filter(s => !ids.has(s.id));
  const anchor = targetGroupId
    ? new Set(segments.filter(s => s.groupId === targetGroupId).map(s => s.id))
    : new Set(targetSegmentId ? [targetSegmentId] : []);
  if (!anchor.size) return null;
  const hits = rest.map((s, i) => anchor.has(s.id) ? i : -1).filter(i => i >= 0);
  if (!hits.length) return null;
  const insert = before ? hits[0] : hits[hits.length - 1] + 1;
  const next = [...rest];
  next.splice(insert, 0, ...block);
  return next;
}

/** 把一组伤害段移动到目标段前/后，可同时指定新的组归属。 */
export function moveSegments(
  segments: AxisSegmentState[],
  ids: Iterable<string>,
  targetId: string,
  before: boolean,
  groupId: string | null
): AxisSegmentState[] | null {
  const set = new Set(ids);
  if (set.has(targetId)) return null;
  const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId }));
  if (!block.length) return null;
  const rest = segments.filter(s => !set.has(s.id));
  const target = rest.findIndex(s => s.id === targetId);
  if (target < 0) return null;
  const next = [...rest];
  next.splice(before ? target : target + 1, 0, ...block);
  return next;
}

/** 把伤害段移到最上/最下；groupOf 为 null 表示顺带移出组。 */
export function moveSegmentsToEdge(
  segments: AxisSegmentState[],
  ids: Iterable<string>,
  where: 'top' | 'end',
  groupOf: string | null = null
): AxisSegmentState[] | null {
  const set = new Set(ids);
  const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId: groupOf }));
  if (!block.length) return null;
  const rest = segments.filter(s => !set.has(s.id));
  return where === 'top' ? [...block, ...rest] : [...rest, ...block];
}

/** 把伤害段加入现有组，放在该组最后一段之后。 */
export function joinSegmentsToGroup(
  segments: AxisSegmentState[],
  ids: Iterable<string>,
  groupId: string
): AxisSegmentState[] | null {
  const set = new Set(ids);
  const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId }));
  if (!block.length) return null;
  const rest = segments.filter(s => !set.has(s.id));
  const indices = rest.map((s, i) => s.groupId === groupId ? i : -1).filter(i => i >= 0);
  const insert = indices.length ? indices[indices.length - 1] + 1 : rest.length;
  const next = [...rest];
  next.splice(insert, 0, ...block);
  return next;
}

/** 拖到某个未分组段旁边并新建组：目标段一起收进新组。 */
export function mergeSegmentsIntoNewGroup(
  segments: AxisSegmentState[],
  ids: Iterable<string>,
  targetId: string,
  before: boolean,
  groupId: string
): AxisSegmentState[] | null {
  const set = new Set(ids);
  const block = segments.filter(s => set.has(s.id)).map(s => ({ ...s, groupId }));
  const rest = segments.filter(s => !set.has(s.id)).map(s => s.id === targetId ? { ...s, groupId } : s);
  const target = rest.findIndex(s => s.id === targetId);
  if (target < 0) return null;
  rest.splice(before ? target : target + 1, 0, ...block);
  return rest;
}

/** 复制整组：段副本紧跟原组末尾，组名、颜色、说明沿用原组。 */
export function duplicateGroupRun(
  segments: AxisSegmentState[],
  groupId: string,
  newGroupId: string,
  makeSegmentId: () => string
): { segments: AxisSegmentState[]; ids: string[] } | null {
  const source = segments.filter(s => s.groupId === groupId);
  if (!source.length) return null;
  const copies = source.map(s => ({ ...s, id: makeSegmentId(), groupId: newGroupId }));
  const last = segments.map((s, i) => s.groupId === groupId ? i : -1).filter(i => i >= 0).pop();
  if (last === undefined) return null;
  const next = [...segments];
  next.splice(last + 1, 0, ...copies);
  return { segments: next, ids: copies.map(s => s.id) };
}

export function moveGroupRunToEdge(  segments: AxisSegmentState[],
  groupId: string,
  where: 'top' | 'end'
): AxisSegmentState[] | null {
  const ids = new Set(segments.filter(s => s.groupId === groupId).map(s => s.id));
  if (!ids.size) return null;
  const block = segments.filter(s => ids.has(s.id));
  const rest = segments.filter(s => !ids.has(s.id));
  return where === 'top' ? [...block, ...rest] : [...rest, ...block];
}

export interface AxisEntry {
  component: DamageComponent;
  /** 同时命中的敌人数，1–20；伤害按此倍数累加。 */
  hits?: number;
  consume: Record<string, number>;
  produce: Record<string, number>;
}
export interface AxisLedgerRow {
  component: DamageComponent;
  damage: number;
  before: Record<string, number>;
  after: Record<string, number>;
  failed: string[];
  ok: boolean;
}
export interface AxisResult {
  total: number;
  valid: boolean;
  rows: AxisLedgerRow[];
  consumption: Record<string, number>;
  production: Record<string, number>;
  failures: { component: DamageComponent; missing: string[] }[];
  /**
   * 轴内印记需求的满足比例（0–1）：按每段真正要消耗的枚数算，不看伤害。
   * 求解时它排在伤害前面——先把配队选到能供上印记，再比轴总伤。
   */
  coverage: number;
  /** 缺口：还差多少枚各元素印记。 */
  missing: Record<string, number>;
}

/** 只把队友与奇波的来源当作开场库存；主控英雄技能由输出轴自己记录产能。 */
export function openingMarks(
  sources: { label: string; produces: Record<string, number> }[],
  mainHeroName: string,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const source of sources) {
    if (source.label.startsWith('主控 · ') && mainHeroName && source.label.includes(` · ${mainHeroName} · `)) continue;
    for (const [element, count] of Object.entries(source.produces)) {
      out[element] = Math.min(MARK_CAP, (out[element] ?? 0) + count);
    }
  }
  return out;
}

export function axisTotals(entries: AxisEntry[], sign: 'consume' | 'produce'): Record<string, number> {
  const out: Record<string, number> = {};
  for (const entry of entries) for (const [el, n] of Object.entries(entry[sign])) if (n > 0) out[el] = (out[el] ?? 0) + n;
  return out;
}

/** 顺序记账：每段只能消耗它之前已经到账的印记。
 *  `damageOf` 允许调用方预先批量算好每段伤害（求解器把一批段送到 GPU），
 *  不传时退回逐段 computeDamage，行为一致。 */
export function evaluateAxis(
  entries: AxisEntry[],
  totals: Record<string, number>,
  level: number,
  targetFor: (element: string) => TargetProfile,
  mods: TeamMods,
  opening: Record<string, number>,
  damageOf?: (entry: AxisEntry, index: number) => number,
): AxisResult {
  const available: Record<string, number> = {};
  for (const [el, n] of Object.entries(opening)) available[el] = Math.min(MARK_CAP, n);
  const rows: AxisLedgerRow[] = [];
  const failures: AxisResult['failures'] = [];
  const missing: Record<string, number> = {};
  let needMarks = 0;
  let metMarks = 0;
  let total = 0;
  for (const [index, entry] of entries.entries()) {
    const perHit = damageOf
      ? damageOf(entry, index)
      : computeDamage(entry.component, totals, level, targetFor(entry.component.element), mods).expected;
    // 命中 5 名敌人就是 5 份同样的伤害。
    const damage = perHit * Math.min(AXIS_HITS_MAX, Math.max(1, Math.round(entry.hits ?? 1)));
    total += damage;
    const before = { ...available };
    const failed: string[] = [];
    for (const [el, n] of Object.entries(entry.consume)) {
      if (n <= 0) continue;
      const have = available[el] ?? 0;
      needMarks += n;
      metMarks += Math.min(have, n);
      if (have < n) {
        missing[el] = (missing[el] ?? 0) + (n - have);
        failed.push(`${el}印记 ${have}/${n}`);
      }
      available[el] = Math.max(0, have - n);
    }
    for (const [el, n] of Object.entries(entry.produce)) {
      if (n > 0) available[el] = Math.min(MARK_CAP, (available[el] ?? 0) + n);
    }
    if (failed.length) failures.push({ component: entry.component, missing: failed });
    rows.push({ component: entry.component, damage, before, after: { ...available }, failed, ok: !failed.length });
  }
  return {
    total,
    valid: failures.length === 0,
    rows,
    consumption: axisTotals(entries, 'consume'),
    production: axisTotals(entries, 'produce'),
    failures,
    coverage: needMarks ? metMarks / needMarks : 1,
    missing,
  };
}
