import type { PetSkillData } from './team';
import { DATA_VERSIONS, dataUrl, fetchJSON } from '../data/client';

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
  drops: string[];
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
  return (request ??= fetchJSON<PetBuildData>(dataUrl('pet-builds', DATA_VERSIONS.petBuilds)));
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
  const other = new Set(profile.drops);
  candidates = data.factors.filter(f => f.rarity < 6 && f.talentDnaType !== 1 && !f.unresolved && (pool.has(f.id) || other.has(f.id)));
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

export function selectedFactors(data: PetBuildData, profile: PetProfile, build: PetBuild): FactorDef[] {
  const index = factorIndex(data);
  const usable = new Set(mutableFactors(data, profile).map(f => f.id));
  const candidateIds = [
    ...(build.innate && profile.innate.includes(build.innate) ? [build.innate] : []),
    ...(build.shiny && build.shinyFactor && index.get(build.shinyFactor)?.rarity === 6 ? [build.shinyFactor] : []),
    ...build.learned.filter(id => usable.has(id)).slice(0, 7 - Number(build.shiny)),
  ];
  const seen = new Set<string>();
  return candidateIds.flatMap(id => {
    const f = index.get(id);
    if (!f || seen.has(factorFamily(f))) return [];
    seen.add(factorFamily(f));
    return [f];
  }).slice(0, slotCount);
}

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
  const pulseAxis: Record<string, string> = { '2001': '1', '2005': '5', '2003': '3', '229': '229', '230': '230' };
  for (const [id, value] of Object.entries(profile.pulse ?? {})) {
    const axis = pulseAxis[id];
    if (axis && axis in base) base[axis] += value;
    else if (id === '231') base[id] = value * 100;
  }
  const total = { ...base };
  const attrs = new Map(data.attributes.map(a => [a.id, a]));
  for (const factor of factors) {
    if (!factor.static || factor.unresolved) continue;
    for (const [id, value] of Object.entries(factor.attributes)) {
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
