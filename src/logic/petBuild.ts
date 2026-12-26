import type { PetSkillData } from './team';
import { dataUrl, fetchJSON } from '../data/client';
import { petSkills } from '../data/combatRules';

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
  stageId?: number;
  size?: string | null;
  tags?: string[];
  maxLevel: number | null;
  recommended: string[];
  axes: PetAxis[];
  /** 源脉满级的固定加成（不乘潜能） */
  pulse?: Record<string, number>;
  innate: string[];
  /** 物种的可推荐闪光池。无可核对来源时不把全部稀有度 6 因子当候选。 */
  shiny: string[];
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
  /** 排轴模式直接填写的六维最终值；未填的维度仍按等级、潜能、因子计算。 */
  dimensionOverrides?: Record<string, number>;
}

let request: Promise<PetBuildData> | undefined;
export function loadPetBuildData() {
  return (request ??= fetchJSON<PetBuildData>(dataUrl('pet-builds')).then(data => {
    for (const [id, profile] of Object.entries(data.pets)) if (petSkills[id]?.special) profile.shiny = [];
    return data;
  }));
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
/** 占槽按完整名称（含品质）判断。森境鹿可同时携带好胜·优良和好胜·卓越。 */
export const factorSlotKey = (f: FactorDef) => f.name;
export const slotCount = 8;
/**
 * 潜能默认按满级（9 级）算：六维里只有一维驱动辅助技能时，
 * 用 D 档（3 级 = 100%）会把这类技能的收益算小。界面上可逐维选择 F～SSS。
 */
export const DEFAULT_POTENTIAL_RANK = 9;
export function defaultPetBuild(profile: PetProfile): PetBuild {
  return { level: profile.maxLevel ?? 100, potentials: {}, innate: null, shiny: false, shinyFactor: null, learned: [] };
}

/** 潜能训练档位，不是服务器的奇波个体评分。 */
export const AXIS_GRADE_LETTERS = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'SS', 'SSS'] as const;

export function shinyFactors(data: PetBuildData, profile: PetProfile) {
  const index = factorIndex(data);
  return (profile.shiny ?? []).flatMap(id => {
    const factor = index.get(id);
    return factor?.rarity === 6 && !factor.unresolved ? [factor] : [];
  });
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
  // 专属/固定个体没有闪光池，旧存档残留的闪光开关和第七格也不能挤掉学习槽。
  const shinyOn = Boolean(build.shiny && profile.shiny?.length);
  const candidateIds = [
    ...(build.innate && profile.innate.includes(build.innate) ? [build.innate] : []),
    ...(shinyOn && build.shinyFactor && profile.shiny.includes(build.shinyFactor)
      && index.get(build.shinyFactor)?.rarity === 6 ? [build.shinyFactor] : []),
    // 闪光切换后第七格不可见。先限定槽位，再过滤空格和非法因子，不能让隐藏格向前补位。
    ...build.learned.slice(0, 7 - Number(shinyOn)).filter(id => usable.has(id)),
  ];
  const seen = new Set<string>();
  return candidateIds.flatMap(id => {
    const f = index.get(id);
    if (!f || f.unresolved || seen.has(factorSlotKey(f))) return [];
    seen.add(factorSlotKey(f));
    return [f];
  }).slice(0, slotCount);
}

const permanentPenalties: Record<string, Record<string, number>> = { '531123': { 1001: -150 }, '531159': { 2003: -45 } };
export const permanentPenaltyIds = new Set(Object.keys(permanentPenalties));

/** 基础值先应用潜能，因子只增加总值。 */
export function computePetPanel(data: PetBuildData, profile: PetProfile, build: PetBuild, factors = selectedFactors(data, profile, build),
  inherited?: Readonly<Record<string, number>>) {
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
  // 继承对应 EXTRA_ATK / EXTRA_DEF / EXTRA_MAXHP，是固定附加，不参与潜能、因子和战斗百分比的基数。
  if (inherited) for (const id of [1, 3, 5]) if (id in total) total[id] += inherited[id] ?? 0;
  if (build.dimensionOverrides) {
    for (const [id, value] of Object.entries(build.dimensionOverrides)) {
      if (!(id in total) || !Number.isFinite(value) || value < 0) continue;
      total[id] = value;
    }
  }
  return { level, base, total };
}

/** 指定维度在指定潜力档位、不应用该维度手填数值时的面板值（两位小数，与界面显示一致）。 */
export function petAxisDisplayAtPotential(
  data: PetBuildData,
  profile: PetProfile,
  build: PetBuild,
  axisId: string,
  rank: number,
  inherited?: Readonly<Record<string, number>>,
): number {
  const overrides = build.dimensionOverrides ? { ...build.dimensionOverrides } : undefined;
  if (overrides) delete overrides[axisId];
  const trial: PetBuild = {
    ...build,
    potentials: { ...build.potentials, [axisId]: rank },
    ...(overrides && Object.keys(overrides).length ? { dimensionOverrides: overrides } : { dimensionOverrides: undefined }),
  };
  const total = computePetPanel(data, profile, trial, undefined, inherited).total[axisId] ?? 0;
  return Math.round(total * 100) / 100;
}

/** 手填六维数值对应的最高可行潜能档位；低于最低档下限时落到最低档。 */
export function matchPetPotentialRank(
  data: PetBuildData,
  profile: PetProfile,
  build: PetBuild,
  axisId: string,
  value: number,
  inherited?: Readonly<Record<string, number>>,
): number {
  const axis = profile.axes.find(item => item.id === axisId);
  if (!axis) return build.potentials[axisId] ?? DEFAULT_POTENTIAL_RANK;
  let best: number | null = null;
  let bestFloor = -Infinity;
  for (const [rank] of axis.potentials) {
    const floor = petAxisDisplayAtPotential(data, profile, build, axisId, rank, inherited);
    if (floor <= value + 1e-6 && floor >= bestFloor) {
      best = rank;
      bestFloor = floor;
    }
  }
  if (best !== null) return best;
  const lowest = axis.potentials.reduce((min, [rank]) => Math.min(min, rank), Infinity);
  return Number.isFinite(lowest) ? lowest : build.potentials[axisId] ?? DEFAULT_POTENTIAL_RANK;
}

export function petSkillText(skill: PetSkillData['skills'][number]) {
  return skill.descriptions?.[0]?.slice(-1)[0] ?? '';
}
