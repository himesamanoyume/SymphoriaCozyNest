import type { PetSkillData } from './team';
import { dataUrl, fetchJSON } from '../data/client';

export interface FactorDef {
  id: string;
  name: string;
  description: string;
  rarity: number;
  talentDnaType: number;
  static: boolean;
  unresolved: boolean;
  attributes: Record<string, number>;
}

interface PetAxis { id: string; levels: number[]; potentials: [number, number][] }
export interface PetProfile {
  role: string | null;
  alternate: boolean | null;
  race?: string | null;
  stage?: string | null;
  size?: string | null;
  tags?: string[];
  maxLevel: number | null;
  recommended: string[];
  axes: PetAxis[];
  /** 源脉满级的固定加成（不乘潜能） */
  pulse?: Record<string, number>;
  innate: string[];
  suggested: string[];
  /** 掉落池 ID 不是学习因子 ID，不用于开放学习槽。 */
  drops: { rarity: number; mode: number; poolId: string; weight: number }[];
  unresolved: string[];
  traits: { id: string; title: string; body: string }[];
  marks: { action: string; element: string; count: number; skillId: string; sentence: string; levels: number[] }[];
}

export interface PetBuildData {
  version: string;
  axes: { id: string; name: string }[];
  attributes: { id: string; groupBaseId?: string; groupType?: number; isRatio: boolean }[];
  factors: FactorDef[];
  pools: Record<string, string[]>;
  pets: Record<string, PetProfile>;
}

export interface PetBuild {
  level: number;
  potentials: Record<string, number>;
  innate: string | null;
  shiny: boolean;
  shinyFactor: string | null;
  learned: string[];
}

let request: Promise<PetBuildData> | undefined;
export function loadPetBuildData() {
  return (request ??= fetchJSON<PetBuildData>(dataUrl('pet-builds')));
}

const indexCache = new WeakMap<PetBuildData, Map<string, FactorDef>>();
export function factorIndex(data: PetBuildData) {
  let index = indexCache.get(data);
  if (!index) indexCache.set(data, index = new Map(data.factors.map(f => [f.id, f])));
  return index;
}

const poolCache = new WeakMap<PetBuildData, Set<string>>();
const mutableCache = new WeakMap<PetBuildData, WeakMap<PetProfile, FactorDef[]>>();
export function mutableFactors(data: PetBuildData, profile: PetProfile): FactorDef[] {
  let cache = mutableCache.get(data);
  if (!cache) mutableCache.set(data, cache = new WeakMap());
  let candidates = cache.get(profile);
  if (candidates) return candidates;
  let pool = poolCache.get(data);
  if (!pool) poolCache.set(data, pool = new Set(Object.values(data.pools).flat()));
  candidates = data.factors.filter(f => f.rarity < 6 && f.talentDnaType !== 1 && !f.unresolved && pool.has(f.id));
  cache.set(profile, candidates);
  return candidates;
}

export const factorFamily = (f: FactorDef) => f.name.split('·')[0];
export const slotCount = 8;
/**
 * 潜能默认按满级（9 级 = S）算：六维里只有一维驱动辅助技能时，
 * 用中间档（3 级 = 100%）会把这类技能的收益算小。界面上仍可逐维改回 1–9。
 */
export const DEFAULT_POTENTIAL_RANK = 9;
export function defaultPetBuild(profile: PetProfile): PetBuild {
  return { level: profile.maxLevel ?? 100, potentials: {}, innate: null, shiny: false, shinyFactor: null, learned: [] };
}

/**
 * 六维档位：潜能档位表就是游戏里的评分档（1–9 → 80%…165%），
 * 第 7 档 140% 记作 S，第 8 档 150% 记作 SS，第 9 档 165% 记作 SSS。
 */
export const AXIS_GRADE_LETTERS = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'SS', 'SSS'] as const;

/**
 * 潜能表是不是「百分比倍率」型：多数维度是 80…165（%），
 * 但暴击率这类维度的档位是绝对值（0/50/…/1820），单位还没对上，先不参与档位判定。
 */
export function isPercentageAxis(potentials: readonly (readonly [number, number])[]): boolean {
  const last = potentials[potentials.length - 1]?.[1] ?? 0;
  return last > 0 && last <= 300;
}

/** S 档基础值：该维在当前等级的原值 × 140%（只对百分比型档位表有意义）。 */
export function axisBaseline(levels: readonly number[], level: number): number {
  const raw = levels[Math.max(0, Math.min(levels.length - 1, level - 1))] ?? 0;
  return raw * 1.4;
}

/** 由「基础 + 加成」的总值反查达到的档位；低于第一档时返回 null。 */
export function axisGrade(
  axis: { levels: readonly number[]; potentials: readonly (readonly [number, number])[] },
  level: number,
  total: number,
): string | null {
  if (!Number.isFinite(total)) return null;
  // 绝对值档位表（暴击率）：档位本身就是数值门槛，直接比大小。
  if (!isPercentageAxis(axis.potentials)) {
    let absolute: string | null = null;
    for (const [rank, threshold] of axis.potentials) {
      if (total + 1e-6 >= threshold) absolute = AXIS_GRADE_LETTERS[rank - 1] ?? null;
    }
    return absolute;
  }
  const raw = axis.levels[Math.max(0, Math.min(axis.levels.length - 1, level - 1))] ?? 0;
  if (!raw) return null;
  const ratio = (total / raw) * 100;
  let grade: string | null = null;
  for (const [rank, multiplier] of axis.potentials) {
    if (ratio + 1e-6 >= multiplier) grade = AXIS_GRADE_LETTERS[rank - 1] ?? null;
  }
  return grade;
}

const usableIds = new WeakMap<FactorDef[], Set<string>>();
export function selectedFactors(data: PetBuildData, profile: PetProfile, build: PetBuild): FactorDef[] {
  const index = factorIndex(data);
  const candidates = mutableFactors(data, profile);
  let usable = usableIds.get(candidates);
  if (!usable) {
    usable = new Set(candidates.map(f => f.id));
    usableIds.set(candidates, usable);
  }
  const candidateIds = [
    ...(build.innate && profile.innate.includes(build.innate) ? [build.innate] : []),
    ...(build.shiny && build.shinyFactor && index.get(build.shinyFactor)?.rarity === 6 ? [build.shinyFactor] : []),
    // 闪光切换后第七格不可见。先限定槽位，再过滤空格和非法因子，不能让隐藏格向前补位。
    ...build.learned.slice(0, 7 - Number(build.shiny)).filter(id => usable.has(id)),
  ];
  const seen = new Set<string>();
  return candidateIds.flatMap(id => {
    const f = index.get(id);
    if (!f || f.unresolved || seen.has(factorFamily(f))) return [];
    seen.add(factorFamily(f));
    return [f];
  }).slice(0, slotCount);
}

const permanentPenalties: Record<string, Record<string, number>> = { '531123': { 1001: -150 }, '531159': { 2003: -45 } };
export const permanentPenaltyIds = new Set(Object.keys(permanentPenalties));

/** Wiki 培养面板：基础值先应用潜能；因子是额外值，不偷偷并入「基础」。 */
export function computePetPanel(data: PetBuildData, profile: PetProfile, build: PetBuild, factors = selectedFactors(data, profile, build)) {
  const level = Math.max(1, Math.min(profile.maxLevel ?? 100, Math.trunc(build.level) || 1));
  const base: Record<string, number> = {};
  for (const a of profile.axes) {
    const raw = a.levels[level - 1];
    if (!Number.isFinite(raw)) continue;
    const potential = a.potentials.find(([rank]) => rank === (build.potentials[a.id] ?? DEFAULT_POTENTIAL_RANK))?.[1];
    base[a.id] = potential === undefined ? raw : a.id === '7' ? raw + potential : raw * potential / 100;
  }
  // 源脉是满级固定值，先加在潜能后的基础值上，再参与百分比因子的换算。
  // 客户端模板 231 为零，未加会心源脉时也必须允许「随和」「认真」增加会心率。
  base['231'] = 0;
  const pulseAxis: Record<string, string> = { '2001': '1', '2005': '5', '2003': '3', '229': '229', '230': '230' };
  for (const [id, value] of Object.entries(profile.pulse ?? {})) {
    const axis = pulseAxis[id];
    if (axis && axis in base) base[axis] += value;
    // 等级表、潜能和静态因子为基点，源脉累计字段为百分数（33.75 → 3375、36 → 3600）。
    else if (id === '7' || id === '231') base[id] = (base[id] ?? 0) + Math.round(value * 100);
  }
  const total = { ...base };
  const attrs = new Map(data.attributes.map(a => [a.id, a]));
  for (const factor of factors) {
    if (factor.unresolved) continue;
    // 负面学习因子没有静态属性表记录。按正文和等级覆盖使用常驻值，进战限时减防另计。
    const attributes = factor.static ? factor.attributes : permanentPenalties[factor.id];
    if (!attributes) continue;
    for (const [id, value] of Object.entries(attributes)) {
      const meta = attrs.get(id);
      const axis = meta?.groupBaseId || id;
      if (!(axis in total)) continue;
      total[axis] += meta?.groupType === 2 ? (base[axis] ?? 0) * value / 1e4 : value;
    }
  }
  return { level, base, total };
}

export function petSkillText(skill: PetSkillData['skills'][number]) {
  return skill.descriptions?.[0]?.slice(-1)[0] ?? '';
}
