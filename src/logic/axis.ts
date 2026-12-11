import { computeDamage, type TeamMods } from './damage';
import type { DamageComponent } from './skills';
import type { TargetProfile } from './damage';

export const MARK_ELEMENTS = ['火', '风', '地', '木', '冰', '水', '雷', '光', '暗'] as const;
export const MARK_CAP = 5;

export interface AxisSegmentState {
  id: string;
  componentKey: string;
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
    segments.push({
      id: s.id,
      componentKey: s.componentKey,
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
      name: g.name,
      description: typeof g.description === 'string' ? g.description : '',
      color: typeof g.color === 'string' && g.color ? g.color : AXIS_GROUP_COLORS[groups.length % AXIS_GROUP_COLORS.length],
    });
  }
  const skillLevels = isRecordOfNumbers(data.skillLevels)
    ? Object.fromEntries(Object.entries(data.skillLevels).map(([id, level]) => [id, Math.max(1, Math.round(level))]))
    : undefined;
  return { version: 1, heroId: data.heroId, heroName: typeof data.heroName === 'string' ? data.heroName : undefined, skillLevels, segments, groups };
}

const AXIS_STORAGE_KEY = 'symphoria.axis.v1';

export function readAxisShare(): AxisShare | null {
  try {
    const raw = localStorage.getItem(AXIS_STORAGE_KEY);
    return raw ? parseAxisShare(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveAxisShare(share: AxisShare): void {
  try {
    localStorage.setItem(AXIS_STORAGE_KEY, JSON.stringify(share));
  } catch {
    /* 存储被禁用时不影响页面 */
  }
}

export interface AxisEntry {
  component: DamageComponent;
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

/** 顺序记账：每段只能消耗它之前已经到账的印记。 */
export function evaluateAxis(
  entries: AxisEntry[],
  totals: Record<string, number>,
  level: number,
  targetFor: (element: string) => TargetProfile,
  mods: TeamMods,
  opening: Record<string, number>,
): AxisResult {
  const available: Record<string, number> = {};
  for (const [el, n] of Object.entries(opening)) available[el] = Math.min(MARK_CAP, n);
  const rows: AxisLedgerRow[] = [];
  const failures: AxisResult['failures'] = [];
  let total = 0;
  for (const entry of entries) {
    const damage = computeDamage(entry.component, totals, level, targetFor(entry.component.element), mods).expected;
    total += damage;
    const before = { ...available };
    const failed: string[] = [];
    for (const [el, n] of Object.entries(entry.consume)) {
      if (n <= 0) continue;
      const have = available[el] ?? 0;
      if (have < n) failed.push(`${el}印记 ${have}/${n}`);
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
  };
}
