// 整队求解：主控装备 + 队友角色/装备 + 全部奇波
// 策略：分阶段贪心（装备 beam → 队友逐个 → 奇波逐位）。
// 目标是主控某个技能段的期望伤害。

import type { Equipment, HeroData, LoadoutData } from "./loadout";
import { computeStats, type BuildSelection, type StatBundle, type StatsResult } from "./stats";
import { computeDamage, type TeamMods, type TargetProfile } from "./damage";
import type { DamageComponent } from "./skills";
import type { PetBuild, PetBuildData } from "./petBuild";
import {
  appliesTo,
  elementsFromTags,
  parseBuffText,
  parseMarks,
  petTeamBuffs,
  TEAM_SCOPE,
  type BuffParseOptions,
  type PetSkillsMap,
} from "./team";

export interface TeamMemberState {
  heroId: string;
  level: number;
  grade: number;
  /** 每个角色各带 1 只奇波 */
  pet: string | null;
  petBuild?: PetBuild;
  equipment: (BuildSelection["equipment"][number])[];
}

export interface ModEntry {
  label: string;
  kind: "damage" | "overloadDamage" | "allElement";
  value: number;
  detail: string;
}

interface MarkSource {
  label: string;
  produces: Record<string, number>;
  cooldown?: number | null;
}

export interface TeamContext {
  bundles: StatBundle[];
  mods: TeamMods;
  /** 伤害公式中额外修正的逐条来源。 */
  modEntries: ModEntry[];
  /** 各技能按一次触发汇总的印记产量（不代表输出轮转）。 */
  marks: Record<string, number>;
  markSources: MarkSource[];
}

/** 从文本里抽「全队伤害 / 全队超限伤害 / 全队全属性伤害」这类独立乘区 */
const modCache = new Map<string, TeamMods>();

export function parseTeamMods(text: string, opts?: BuffParseOptions): TeamMods {
  if (!text) return {};
  const cacheKey = `${opts?.isPartner !== false}:${(opts?.elements || []).join(",")}|${text}`;
  const hit = modCache.get(cacheKey);
  if (hit) return hit;
  const mods: TeamMods = {};
  for (const raw of text.split(/[。；\n]/)) {
    const s = raw.trim();
    if (!s || !TEAM_SCOPE.test(s)) continue;
    if (!appliesTo(s, opts)) continue;
    const cap = /上限(?:不超过|为)\s*([\d.]+)\s*%/.exec(s);
    const stack = /(?:至多)?可?叠加\s*(\d+)\s*层/.exec(s);
    const n = stack ? Number(stack[1]) : 1;
    const pick = (m: RegExpMatchArray | null) =>
      (cap ? Number(cap[1]) : Number(m?.[1] ?? 0)) * n;

    if (/超限伤害提高/.test(s)) {
      const v = pick(/超限伤害提高\s*([\d.]+)\s*%/.exec(s));
      mods.overloadDamage = (mods.overloadDamage || 0) + v;
      continue;
    }
    if (/全属性伤害提高/.test(s)) {
      const v = pick(/全属性伤害提高\s*([\d.]+)\s*%/.exec(s));
      mods.allElement = (mods.allElement || 0) + v;
      continue;
    }
  }
  modCache.set(cacheKey, mods);
  return mods;
}

/** 装备按 id 建索引：求解时会被查几百万次 */
const equipIndexCache = new WeakMap<LoadoutData, Map<string, Equipment>>();
function equipIndex(data: LoadoutData): Map<string, Equipment> {
  let idx = equipIndexCache.get(data);
  if (!idx) {
    idx = new Map();
    for (const e of data.equipment) idx.set(e.id, e);
    equipIndexCache.set(data, idx);
  }
  return idx;
}

/** 汇总整队能给主控的增益（奇波因子/技能 + 队友技能 + 队友套装） */
export function collectTeamContext(
  data: LoadoutData,
  team: TeamMemberState[],
  petMap: PetSkillsMap,
  heroSkills: Record<
    string,
    { name: string; tags?: string[]; skills: { id?: string; title: string; levels: { description: string; cooldownSeconds?: number | null }[] }[] }
  >,
  mainIndex: number,
  petBuildData?: PetBuildData
): TeamContext {
  const bundles: StatBundle[] = [];
  const mods: TeamMods = {};
  const modEntries: ModEntry[] = [];
  const marks: Record<string, number> = {};
  const markSources: MarkSource[] = [];
  // 未确认同名效果可叠加时，只计一次；重复奇波仍能分别放技能、产印记。
  const seenPetBuffs = new Set<string>();

  // 主控元素：用于「X属性搭档 / X属性友方」这类限定
  const mainTags = heroSkills[team[mainIndex]?.heroId]?.tags ?? [];
  const mainElements = elementsFromTags(mainTags);
  const opts: BuffParseOptions = { elements: mainElements };

  const mergeMods = (m: TeamMods, label: string, detail: string) => {
    for (const kind of ["damage", "overloadDamage", "allElement"] as const) {
      const value = m[kind];
      if (!value) continue;
      mods[kind] = (mods[kind] ?? 0) + value;
      modEntries.push({ label, kind, value, detail });
    }
  };
  const mergeMarks = (text: string | Record<string, number>, label: string, cooldown?: number | null) => {
    const produces = typeof text === 'string' ? parseMarks(text).produces : text;
    if (!Object.keys(produces).length) return;
    for (const [el, n] of Object.entries(produces)) marks[el] = (marks[el] || 0) + n;
    markSources.push({ label, produces, cooldown });
  };

  for (const [mi, m] of team.entries()) {
    const tag = mi === mainIndex ? "主控" : `队友${mi}`;

    if (!m.heroId) continue;
    // 印记产出和增益分开读：只有产印记、不加属性的技能也要参与求解。
    const pet = m.pet ? petMap[m.pet] : undefined;
    if (m.pet && pet) {
      const petOpts = { ...opts, isPartner: mi === mainIndex };
      const profile = petBuildData?.pets[m.pet];
      for (const s of pet.skills) {
        const lastLevel = s.descriptions?.[0]?.length ?? 0;
        const marks = profile?.marks.filter(mark => mark.action === '获得' && mark.skillId === s.id && mark.levels.includes(lastLevel));
        const produces: Record<string, number> = {};
        for (const mark of marks ?? []) produces[mark.element] = (produces[mark.element] ?? 0) + mark.count;
        mergeMarks(marks?.length ? produces : s.descriptions?.[0]?.slice(-1)[0] ?? '', `${tag} · ${pet.name} · ${s.title}`, s.cooldown);
      }
      const setup = petBuildData && profile ? { data: petBuildData, profile, build: m.petBuild } : undefined;
      for (const b of petTeamBuffs(pet, petOpts, setup)) {
        if (seenPetBuffs.has(b.title)) continue;
        seenPetBuffs.add(b.title);
        bundles.push({
          name: `${tag} · 奇波 ${b.source} · ${b.title}`,
          attributes: b.attributes,
          white: false,
          detail: b.text,
        });
        if (!b.structured) mergeMods(parseTeamMods(b.text, petOpts), `${tag} · 奇波 ${b.source} · ${b.title}`, b.text);
      }
    }

    const hs = heroSkills[m.heroId];
    const namedDescriptions = new Set(hs?.skills.filter((s) => !/^被动技能\d+$/.test(s.title)).map((s) => s.levels[s.levels.length - 1]?.description));
    for (const s of hs?.skills || []) {
      const skillLevel = s.levels[s.levels.length - 1];
      const desc = skillLevel?.description ?? "";
      // 璐璐卡的占位副本与具名天赋只差上限；其他占位技能只在原文完全一致时去重。
      if (s.id === "10800262" || (/^被动技能\d+$/.test(s.title) && namedDescriptions.has(desc))) continue;
      mergeMarks(desc, `${tag} · ${hs.name} · ${s.title}`, skillLevel?.cooldownSeconds);
      if (mi === mainIndex || !TEAM_SCOPE.test(desc)) continue;
      const { attributes } = parseBuffText(desc, opts);
      if (Object.keys(attributes).length) {
        bundles.push({
          name: `${tag} · ${hs.name} · ${s.title}`,
          attributes,
          white: false,
          detail: desc,
        });
      }
      mergeMods(parseTeamMods(desc, opts), `${tag} · ${hs.name} · ${s.title}`, desc);
    }

    // 套装的全队文字效果也包括主控自己触发的；已有结构化属性不重复加。
    const setCount = new Map<string, { set: NonNullable<Equipment["set"]>; count: number }>();
    for (const choice of m.equipment) {
      if (!choice) continue;
      const eq = equipIndex(data).get(choice.id);
      if (!eq?.set) continue;
      const cur = setCount.get(eq.set.id);
      if (cur) cur.count += 1;
      else setCount.set(eq.set.id, { set: eq.set, count: 1 });
    }
    for (const { set, count } of setCount.values()) {
      for (const eff of set.effects) {
        if (count < eff.pieces) continue;
        // 只认「友方/全队」类描述；「自身」类套装效果不作用于主控
        if (!TEAM_SCOPE.test(eff.description)) continue;
        if (!appliesTo(eff.description, opts)) continue;
        const attributes = { ...parseBuffText(eff.description, opts).attributes, ...eff.attributes };
        if (mi === mainIndex) for (const id of Object.keys(eff.attributes)) delete attributes[id];
        if (Object.keys(attributes).length) {
          bundles.push({
            name: `${tag} · 套装 ${set.name} ${eff.pieces}件`,
            attributes,
            white: false,
            detail: eff.description,
          });
        }
        const label = `${tag} · 套装 ${set.name} ${eff.pieces}件`;
        mergeMods(parseTeamMods(eff.description, opts), label, eff.description);
        mergeMarks(eff.description, label);
      }
    }
  }

  return { bundles, mods, modEntries, marks, markSources };
}

/* ---------------- 求解 ---------------- */

const PROF: Record<string, string> = { "1": "增幅", "2": "破坏", "3": "猛攻", "4": "赋予", "5": "爆发" };

function candidates(data: LoadoutData, slot: number, hero: HeroData, onlyMatched: boolean): Equipment[] {
  return data.equipment.filter((e) => {
    if (e.slot !== slot) return false;
    if (!onlyMatched) return true;
    return !e.professionName || e.professionName === "全职业通用" || e.professionName === PROF[hero.profession];
  });
}

function maxChoice(e: Equipment) {
  return { id: e.id, level: e.maxLevel, star: e.maxStar, quality: e.quality[e.quality.length - 1]?.grade ?? 1 };
}

/** 队友武器不参与主控伤害，但毕业配装仍应给出一把；优先职业匹配，再按稀有度。 */
function teammateWeapon(data: LoadoutData, hero: HeroData): Equipment | undefined {
  const prof = PROF[hero.profession];
  const rarity = (e: Equipment) => Number((e.rarityLabel || "").replace(/[^\d]/g, "")) || 0;
  const score = (e: Equipment) =>
    e.professionName === prof ? 2 : !e.professionName || e.professionName === "全职业通用" ? 1 : 0;
  return data.equipment
    .filter((e) => e.slot === 1)
    .sort((a, b) => score(b) - score(a) || rarity(b) - rarity(a) || b.maxLevel - a.maxLevel || a.name.localeCompare(b.name))[0];
}

/** 找一套团队辅助套装（4 件，部位 2-5） */
export function supportSetFor(data: LoadoutData): { setId: string; items: Record<number, Equipment> } | null {
  const bySet = new Map<string, { set: NonNullable<Equipment["set"]>; items: Equipment[] }>();
  for (const e of data.equipment) {
    if (!e.set) continue;
    const cur = bySet.get(e.set.id) || { set: e.set, items: [] };
    cur.items.push(e);
    bySet.set(e.set.id, cur);
  }

  let best: { setId: string; items: Record<number, Equipment>; score: number } | null = null;
  for (const [id, v] of bySet) {
    const slots = new Set(v.items.map((i) => i.slot));
    if (![2, 3, 4, 5].every((s) => slots.has(s))) continue;

    const four = v.set.effects.find((e) => e.pieces === 4);
    if (!four) continue;
    const mods = parseTeamMods(four.description);
    const attrs = { ...parseBuffText(four.description).attributes, ...four.attributes };
    const score =
      (Number(attrs["21"]) || 0) / 25 +
      (mods.overloadDamage || 0) * 2 +
      (mods.allElement || 0) * 2 +
      (Number(attrs["2229"]) || 0) / 50 +
      (Number(attrs["1001"]) || 0) / 200;
    if (score <= 0) continue;

    const items: Record<number, Equipment> = {};
    for (const slot of [2, 3, 4, 5]) {
      const list = v.items.filter((i) => i.slot === slot);
      const rarity = (e: Equipment) => Number((e.rarityLabel || "").replace(/[^\d]/g, "")) || 0;
      list.sort((a, b) => rarity(b) - rarity(a));
      if (list[0]) items[slot] = list[0];
    }
    if (Object.keys(items).length < 4) continue;
    if (!best || score > best.score) best = { setId: id, items, score };
  }
  return best ? { setId: best.setId, items: best.items } : null;
}

export interface TeamSolveInput {
  data: LoadoutData;
  petMap: PetSkillsMap;
  petBuildData?: PetBuildData;
  petSuggestions?: readonly Record<string, PetBuild>[];
  currentTeam?: TeamMemberState[];
  heroSkills: Record<
    string,
    { name: string; tags?: string[]; skills: { id?: string; title: string; levels: { description: string; cooldownSeconds?: number | null }[] }[] }
  >;
  hero: HeroData;
  mainIndex: number;
  component: DamageComponent;
  target: TargetProfile;
  onlyMatched: boolean;
  /** 目标技能段需要的印记（元素 → 数量） */
  requiredMarks?: Record<string, number>;
  level: number;
  grade: number;
  beamWidth?: number;
  passes?: number;
  onProgress?: (msg: string) => void;
}

export interface TeamSolveOutput {
  team: TeamMemberState[];
  /** 所选技能段触发时的单段期望伤害，不乘印记覆盖率。 */
  score: number;
  stats: StatsResult;
  mods: TeamMods;
  marks: Record<string, number>;
  coverage: number;
  evaluated: number;
}

export function solveTeam(input: TeamSolveInput): TeamSolveOutput {
  const { data, petMap, heroSkills, hero, mainIndex, component, target, onlyMatched, level, grade } = input;
  const beamWidth = input.beamWidth ?? 32;
  const passes = input.passes ?? 2;
  const report = input.onProgress ?? (() => {});
  let evaluated = 0;

  const emptyMember = (heroId: string): TeamMemberState => ({
    heroId,
    level,
    grade,
    pet: null,
    equipment: [null, null, null, null, null],
  });

  // 初始队伍：主控 + 两个空位
  const team: TeamMemberState[] = [emptyMember(""), emptyMember(""), emptyMember("")];
  team[mainIndex] = emptyMember(hero.id);

  const support = supportSetFor(data);

  const evalTeam = (t: TeamMemberState[]) => {
    const ctx = collectTeamContext(data, t, petMap, heroSkills, mainIndex, input.petBuildData);
    const m = t[mainIndex];
    const stats = computeStats(
      data,
      hero,
      { level: m.level, favorability: 1, grade: m.grade, equipment: m.equipment },
      ctx.bundles
    );
    const dmg = computeDamage(component, stats.totals, m.level, target, ctx.mods);

    // 印记适配：目标技能需要的印记，队伍能否产出
    let coverage = 1;
    for (const [el, need] of Object.entries(input.requiredMarks || {})) {
      if (!need) continue;
      const have = ctx.marks[el] || 0;
      coverage = Math.min(coverage, Math.min(1, have / need));
    }

    evaluated++;
    return {
      stats,
      mods: ctx.mods,
      marks: ctx.marks,
      coverage,
      score: dmg.expected,
    };
  };

  const compare = (a: { coverage: number; score: number }, b: { coverage: number; score: number }) =>
    a.coverage - b.coverage || a.score - b.score;
  // 毕业口径只看成熟期与超限体：幼年/成长期技能组不同，不能拿它们的低阶效果当毕业答案。
  const petIds = Object.keys(petMap).filter((id) => {
    const stage = input.petBuildData?.pets[id]?.stage;
    return !stage || stage === "成熟期" || stage === "超限体";
  });

  for (let pass = 0; pass < passes; pass++) {
    // 1. 主控装备 beam
    report(`第 ${pass + 1} 轮 · 主控装备`);
    const perSlot = [1, 2, 3, 4, 5].map((s) => candidates(data, s, hero, onlyMatched));
    type Candidate = { equipment: TeamMemberState["equipment"]; score: number; coverage: number };
    let beam: Candidate[] = [{ equipment: [null, null, null, null, null], score: 0, coverage: 0 }];
    for (let slot = 0; slot < 5; slot++) {
      const next: Candidate[] = [];
      for (const partial of beam) {
        for (const eq of perSlot[slot]) {
          const equipment = [...partial.equipment];
          equipment[slot] = maxChoice(eq);
          const trial = team.map((x, i) => (i === mainIndex ? { ...x, equipment } : x));
          const { score, coverage } = evalTeam(trial);
          next.push({ equipment, score, coverage });
        }
      }
      if (!next.length) continue;
      next.sort((a, b) => compare(b, a));
      beam = next.slice(0, beamWidth);
    }
    team[mainIndex] = { ...team[mainIndex], equipment: beam[0].equipment };

    // 2. 队友：逐个试角色 + 辅助套装（不能与已有角色重复）
    report(`第 ${pass + 1} 轮 · 队友`);
    for (const mi of [0, 1, 2].filter((i) => i !== mainIndex)) {
      const used = new Set(team.filter((_, i) => i !== mi).map((x) => x.heroId).filter(Boolean));
      let best: (Candidate & { heroId: string }) | null = null;
      for (const cand of data.heroes) {
        if (used.has(cand.id)) continue;
        const eq: TeamMemberState["equipment"] = [null, null, null, null, null];
        const weapon = teammateWeapon(data, cand);
        if (weapon) eq[0] = maxChoice(weapon);
        if (support) for (const slot of [2, 3, 4, 5]) eq[slot - 1] = maxChoice(support.items[slot]);
        const trial = team.map((x, i) => (i === mi ? { ...x, heroId: cand.id, equipment: eq } : x));
        const result = evalTeam(trial);
        if (!best || compare(result, best) > 0) {
          best = { heroId: cand.id, equipment: eq, score: result.score, coverage: result.coverage };
        }
      }
      if (best) team[mi] = { ...team[mi], heroId: best.heroId, equipment: best.equipment };
    }

    // 3. 奇波可重复。与空位相比没有提高当前目标，就不推荐。
    report(`第 ${pass + 1} 轮 · 奇波`);
    for (let mi = 0; mi < team.length; mi++) {
      if (!team[mi].heroId) continue;
      // 求解即填满：不再沿用用户手改的残局，统一采用本次推荐的完整奇波配置。
      const buildFor = (pid: string | null) => (pid ? input.petSuggestions?.[mi]?.[pid] : undefined);
      const withPet = (pid: string | null) => team.map((x, i) => (i === mi ? { ...x, pet: pid, petBuild: buildFor(pid) } : x));
      let bestId: string | null = null;
      let best = evalTeam(withPet(null));
      for (const pid of petIds) {
        const result = evalTeam(withPet(pid));
        if (compare(result, best) > 0) {
          best = result;
          bestId = pid;
        }
      }
      team[mi] = { ...team[mi], pet: bestId, petBuild: buildFor(bestId) };
    }
  }

  report("汇总");
  const final = evalTeam(team);
  return {
    team,
    score: final.score,
    stats: final.stats,
    mods: final.mods,
    marks: final.marks,
    coverage: final.coverage,
    evaluated,
  };
}
