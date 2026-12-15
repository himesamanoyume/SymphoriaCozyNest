import { PROFESSION_NAMES, type Equipment, type HeroData, type LoadoutData } from '../../logic/loadout';
import { selectedFactors, type PetBuild, type PetBuildData } from '../../logic/petBuild';
import type { TeamMemberState, TeamSolveInput } from '../contracts';

/** 职业筛选只看装备限制，不能把职业加成当成穿戴限制，灵子的跨职业基础属性也不受影响。 */
export function matchesProfession(item: Equipment, hero: HeroData) {
  return !item.professionName || item.professionName === '全职业通用' || item.professionName === PROFESSION_NAMES[hero.profession];
}

export function slotCandidates(data: LoadoutData, hero: HeroData, slot: number, onlyMatched: boolean) {
  return data.equipment.filter(e => e.slot === slot && (!onlyMatched || matchesProfession(e, hero)));
}

export function maxChoice(e: Equipment) {
  return { id: e.id, level: e.maxLevel, star: e.maxStar, quality: e.quality[e.quality.length - 1]?.grade ?? 1 };
}

const inRange = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;

/** 搜索中成员按不可变快照替换。只缓存单个成员，队伍数组会原地换位，不可按引用缓存。 */
export function teamSignatures() {
  const keys = new WeakMap<TeamMemberState, string>();
  return (members: TeamMemberState[]) => members.map(m => {
    const old = keys.get(m);
    if (old) return old;
    const b = m.petBuild;
    const build = b && [b.level, b.innate, b.shiny, b.shinyFactor, b.learned, Object.entries(b.potentials).sort()];
    const key = JSON.stringify([m.heroId, m.grade, m.level, m.pet, build,
      m.soul && [m.soul.id, m.soul.level, m.soul.star],
      m.equipment.map(e => e && [e.id, e.level, e.star, e.quality])]);
    keys.set(m, key);
    return key;
  }).join('|');
}

/** 计分会忽略越界或重复因子，但推荐不能把被忽略的非法槽位原样写回。 */
export function validPetBuild(data: PetBuildData, pet: string, build: PetBuild) {
  const profile = data.pets[pet];
  if (!profile || !inRange(build.level, 1, profile.maxLevel ?? 100) || typeof build.shiny !== 'boolean'
    || !build.potentials || !Array.isArray(build.learned) || (!build.shiny && build.shinyFactor)
    || (build.shiny && !profile.shiny?.length)) return false;
  for (const [id, rank] of Object.entries(build.potentials)) {
    if (!profile.axes.some(a => a.id === id && a.potentials.some(([r]) => rank === r))) return false;
  }
  // 编辑器用空字符串保留未填学习槽，不能把空位算成已学，也不能把超出上限的非空槽挪到前面。
  const count = Number(build.innate !== null) + Number(build.shinyFactor !== null) + build.learned.filter(id => id !== '').length;
  return selectedFactors(data, profile, build).length === count;
}

/** 现有队伍是同条件的保底候选，不改变全量搜索起点。过期存档、未选满角色或不同档位不参与比较。 */
export function currentCandidate(input: TeamSolveInput, gradeOf: (id: string) => number, petIds: readonly string[]): TeamMemberState[] | undefined {
  const { currentTeam, mainIndex, level, data, onlyMatched, soulData, petBuildData } = input;
  if (currentTeam?.length !== 3 || currentTeam[mainIndex]?.heroId !== input.hero.id
    || new Set(currentTeam.map(m => m.heroId)).size !== 3) return;
  for (const m of currentTeam) {
    const hero = data.heroes.find(h => h.id === m.heroId);
    if (!hero || m.grade !== gradeOf(m.heroId) || m.level !== level || m.equipment.length !== 5) return;
    for (const [i, choice] of m.equipment.entries()) {
      if (!choice) continue;
      const item = data.equipment.find(e => e.id === choice.id && e.slot === i + 1);
      if (!item || (onlyMatched && !matchesProfession(item, hero)) || !inRange(choice.level, 0, item.maxLevel)
        || !inRange(choice.star, 0, item.maxStar) || !item.quality.some(q => q.grade === choice.quality)) return;
    }
    if (m.soul) {
      const item = soulData?.items[m.soul.id];
      if (!item || !soulData || !inRange(m.soul.level, 1, item.maxLevel) || !inRange(m.soul.star, 1, soulData.maxStar)) return;
    }
    if (m.pet !== null && !petIds.includes(m.pet)) return;
    if (m.petBuild && (!m.pet || !petBuildData || !validPetBuild(petBuildData, m.pet, m.petBuild))) return;
  }
  return structuredClone(currentTeam);
}
