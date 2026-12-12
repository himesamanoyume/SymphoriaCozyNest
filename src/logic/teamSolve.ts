// 整队求解：主控装备 + 队友角色/装备 + 全部奇波
// 策略：分阶段贪心（装备 beam → 队友逐个 → 奇波逐位）。
// 目标是主控某个技能段的期望伤害。

import { PROFESSION_NAMES, selectedSkillLevel, type Equipment, type HeroData, type LoadoutData } from "./loadout";
import { computeStats, type BuildSelection, type StatBundle, type StatsResult } from "./stats";
import { computeDamage, mergeTeamMods, type TeamMods, type TargetProfile } from "./damage";
import type { DamageComponent } from "./skills";
import type { PetBuild, PetBuildData } from "./petBuild";
import { elementAdvantage } from "./damage";
import { markCoverage, type OutputAction } from "./outputObjective";
import { petOutputPanel, petTechniqueDamage } from "./petOutput";
import { evaluateAxis, openingMarks, type AxisEntry } from "./axis";
import type { SoulessenceData, SoulChoice, SoulItem } from "./soulessence";
import { soulDynamicTeam, soulProfessionMatches, soulSkillText, soulTeamContribution } from "./soulessence";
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
  /** 每个角色各带 1 件灵子 */
  soul?: SoulChoice | null;
}

export interface ModEntry {
  label: string;
  kind: "damage" | "overloadDamage" | "allElement" | "overloadElement";
  element?: string;
  value: number;
  detail: string;
}

export type HeroSkillSelections = Readonly<Record<string, Readonly<Record<string, number>>>>;

type TeamHeroSkills = Record<string, {
  name: string;
  tags?: string[];
  skills: { id?: string; title: string; levels: { level: number; description: string; cooldownSeconds?: number | null }[] }[];
}>;

interface MarkSource {
  label: string;
  produces: Record<string, number>;
  cooldown?: number | null;
  skillLevel?: number;
  detail: string;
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

    const elementOver = /([火风地木冰水雷光暗])超限伤害提高\s*([\d.]+)\s*%/.exec(s);
    if (elementOver) {
      const map = mods.overloadElement ?? {};
      map[elementOver[1]] = (map[elementOver[1]] || 0) + Number(elementOver[2]);
      mods.overloadElement = map;
      continue;
    }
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
  heroSkills: TeamHeroSkills,
  mainIndex: number,
  petBuildData?: PetBuildData,
  soulData?: SoulessenceData | null,
  skillSelections: HeroSkillSelections = {},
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
    for (const [element, value] of Object.entries(m.overloadElement ?? {})) {
      mods.overloadElement ??= {};
      mods.overloadElement[element] = (mods.overloadElement[element] || 0) + value;
      modEntries.push({ label, kind: "overloadElement", element, value, detail });
    }
  };
  const mergeMarks = (detail: string, label: string, cooldown?: number | null, explicit?: Record<string, number>, skillLevel?: number) => {
    const produces = explicit ?? parseMarks(detail).produces;
    if (!Object.keys(produces).length) return;
    for (const [el, n] of Object.entries(produces)) marks[el] = (marks[el] || 0) + n;
    markSources.push({ label, produces, cooldown, detail, skillLevel });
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
        const detail = s.descriptions?.[0]?.slice(-1)[0] || marks?.map(mark => mark.sentence).filter(Boolean).join('\n') || '';
        mergeMarks(detail, `${tag} · ${pet.name} · ${s.title}`, s.cooldown, marks?.length ? produces : undefined);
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
    const levels = skillSelections[m.heroId];
    const namedDescriptions = new Set(hs?.skills.filter((s) => !/^被动技能\d+$/.test(s.title)).map((s) => selectedSkillLevel(s, levels)?.description));
    for (const s of hs?.skills || []) {
      const skillLevel = selectedSkillLevel(s, levels);
      const desc = skillLevel?.description ?? "";
      // 璐璐卡的占位副本与具名天赋只差上限；其他占位技能只在原文完全一致时去重。
      if (s.id === "10800262" || (/^被动技能\d+$/.test(s.title) && namedDescriptions.has(desc))) continue;
      mergeMarks(desc, `${tag} · ${hs.name} · ${s.title}`, skillLevel?.cooldownSeconds, undefined, skillLevel?.level);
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
        // 「受治疗角色」是治疗者套装给被治疗者的增益；按主控会吃到处理。
        const teamText = eff.description.replace(/受治疗角色/g, "友方全体");
        // 只认「友方/全队」类描述；「自身」类套装效果不作用于主控
        if (!TEAM_SCOPE.test(teamText)) continue;
        if (!appliesTo(teamText, opts)) continue;
        const attributes = { ...parseBuffText(teamText, opts).attributes, ...eff.attributes };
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
        mergeMods(parseTeamMods(teamText, opts), label, eff.description);
        mergeMarks(eff.description, label);
      }
    }
  }

  // 灵子技能：印记门槛与「热火朝天」的印记种类要等全队印记汇总后才成立。
  // 只有职业相符（或全职业通用）才吃特殊效果；不符时只保留基础/副属性（在 stats.ts 里计入）。
  if (soulData) {
    const professionOf = (heroId: string) => {
      const hero = data.heroes.find((h) => h.id === heroId);
      return hero ? PROF[hero.profession] ?? null : null;
    };
    for (const [mi, m] of team.entries()) {
      if (!m.heroId || !m.soul) continue;
      const item = soulData.items[m.soul.id];
      if (!item) continue;
      const tag = mi === mainIndex ? "主控" : `队友${mi}`;
      const label = `${tag} · 灵子 ${item.name}`;
      const matched = soulProfessionMatches(item, professionOf(m.heroId));
      if (!matched) continue;
      const { attributes, mods: soulMods } = soulTeamContribution(item, m.soul, marks, matched);
      const merged = { ...attributes };
      for (const [id, value] of Object.entries(soulDynamicTeam(item, marks, matched))) {
        merged[id] = (merged[id] || 0) + value;
      }
      if (Object.keys(merged).length) {
        bundles.push({
          name: label,
          attributes: merged,
          white: false,
          detail: soulSkillText(item, m.soul.star),
        });
      }
      mergeMods(soulMods, label, soulSkillText(item, m.soul.star));
    }
  }

  return { bundles, mods, modEntries, marks, markSources };
}

/* ---------------- 求解 ---------------- */

const PROF = PROFESSION_NAMES;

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

/** 队友武器不影响主控面板；按职业、自身元素、能量回复与攻击主属性挑一把。
 *  能量回复会加快队友自己的星绝循环，但当前没有轮转/覆盖率模型，只作为选装偏好。 */
function teammateWeapon(data: LoadoutData, hero: HeroData, tags: string[], support: boolean): Equipment | undefined {
  const prof = PROF[hero.profession];
  const own = elementsFromTags(tags);
  const rarity = (e: Equipment) => Number((e.rarityLabel || "").replace(/[^\d]/g, "")) || 0;
  const score = (e: Equipment) => {
    let s = e.professionName === prof ? 4 : !e.professionName || e.professionName === "全职业通用" ? 2 : 0;
    const energy = e.main.some((m) => m.battleInfo === "105");
    const attack = e.main.some((m) => m.battleInfo === "1001");
    const elemMain = e.main.find((m) => /属性伤害增幅/.test(m.name));
    const el = elemMain ? /^([火风地木冰水雷光暗])/.exec(elemMain.name)?.[1] : undefined;
    if (support) {
      if (energy) s += 4;
      if (attack) s += 2;
      if (el && own.includes(el)) s += 1;
      else if (el) s -= 1;
    } else {
      if (el && own.includes(el)) s += 3;
      else if (el) s -= 2;
      if (attack) s += 1;
    }
    return s;
  };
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
  soulData?: SoulessenceData;
  petSuggestions?: readonly Record<string, PetBuild>[];
  currentTeam?: TeamMemberState[];
  heroSkills: TeamHeroSkills;
  skillSelections?: HeroSkillSelections;
  hero: HeroData;
  mainIndex: number;
  component: DamageComponent;
  target: TargetProfile;
  /** 默认界面的综合基准；缺省时维持单段对照。 */
  output?: { actions: OutputAction[]; enemyElements: string[] };
  /** 玩家排好的输出轴：顺序、逐段印记收支；有它就优先于 output/单段。 */
  axis?: AxisEntry[];
  refinePets?: number;
  onlyMatched: boolean;
  /** 目标技能段需要的印记（元素 → 数量） */
  requiredMarks?: Record<string, number>;
  /** 每个角色预设的定弦；队友某个角色有更高档位时照样套用。 */
  heroGrades?: Record<string, number>;
  level: number;
  grade: number;
  beamWidth?: number;
  passes?: number;
  onProgress?: (msg: string) => void;
}

export interface TeamSolveOutput {
  team: TeamMemberState[];
  /** 单段期望或综合比较分；综合分不等于 DPS。 */
  score: number;
  heroScore: number;
  petScore: number;
  stats: StatsResult;
  mods: TeamMods;
  marks: Record<string, number>;
  /** 印记需求满足比例：1 = 输出轴的消耗全部供上；否则按缺口优先，伤害只是次级目标。 */
  coverage: number;
  /** 还差的印记（元素 → 枚数）。 */
  missingMarks: Record<string, number>;
  evaluated: number;
}

export function solveTeam(input: TeamSolveInput): TeamSolveOutput {
  const { data, petMap, heroSkills, hero, mainIndex, component, target, onlyMatched, level, grade } = input;
  const beamWidth = input.beamWidth ?? 32;
  const passes = Math.max(1, input.passes ?? 2);
  const report = input.onProgress ?? (() => {});
  let evaluated = 0;

  const emptyMember = (heroId: string): TeamMemberState => ({
    heroId,
    level,
    grade: input.heroGrades?.[heroId] ?? grade,
    pet: null,
    equipment: [null, null, null, null, null],
  });

  // 初始队伍：主控 + 两个空位
  const team: TeamMemberState[] = [emptyMember(""), emptyMember(""), emptyMember("")];
  team[mainIndex] = emptyMember(hero.id);

  const support = supportSetFor(data);
  const output = input.output?.actions.length ? input.output : undefined;
  const targetCache = new Map<string, TargetProfile>();
  const targetFor = (element: string) => {
    if (!output) return target;
    let profile = targetCache.get(element);
    if (!profile) {
      profile = { ...target, advantage: elementAdvantage(element.split('/')[0], output.enemyElements) };
      targetCache.set(element, profile);
    }
    return profile;
  };
  const petScores = new Map<string, number>();
  const buildFor = (index: number, id: string | null) => id ? input.petSuggestions?.[index]?.[id] : undefined;
  const techniqueScore = (id: string, index: number) => {
    if (!output || !input.petBuildData) return 0;
    const key = `${index}:${id}`;
    const known = petScores.get(key);
    if (known !== undefined) return known;
    const panel = petOutputPanel(input.petBuildData, id, buildFor(index, id));
    const score = panel ? petTechniqueDamage(petMap[id]).reduce((sum, d) =>
      sum + computeDamage(d, panel.totals, panel.level, targetFor(d.element)).expected, 0) : 0;
    petScores.set(key, score);
    return score;
  };
  const petIds = Object.keys(petMap).filter((id) => {
    const stage = input.petBuildData?.pets[id]?.stage;
    return !stage || stage === "成熟期" || stage === "超限体";
  });

  // 灵子候选：所有灵子都能携带，只有同职业才有特殊效果（数值部分人人可用）。
  const soulData = input.soulData;
  const soulChoiceOf = (id: string): SoulChoice => {
    const item = soulData!.items[id];
    return { id, level: item.maxLevel, star: soulData!.maxStar };
  };
  const soulOptionsFor = (_h: HeroData): SoulChoice[] => {
    if (!soulData) return [];
    return Object.keys(soulData.items).map((id) => soulChoiceOf(id));
  };
  const soulTeamValue = (item: SoulItem, h: HeroData) => {
    const matched = soulProfessionMatches(item, PROF[h.profession] ?? null);
    const attributes = soulTeamContribution(item, { id: "", level: item.maxLevel, star: soulData?.maxStar ?? 5 }, {}, matched).attributes;
    let value = 0;
    for (const [id, v] of Object.entries(attributes)) {
      value += id === "2001" ? v / 10 : id === "2229" ? v / 100 : v / 100;
    }
    return value;
  };
  const supportSoulsFor = (h: HeroData): (SoulChoice | null)[] => {
    if (!soulData) return [null];
    const ranked = soulOptionsFor(h)
      .map((c) => ({ c, v: soulTeamValue(soulData.items[c.id], h) }))
      .filter((x) => x.v > 0)
      .sort((a, b) => b.v - a.v)
      .slice(0, 8)
      .map((x) => x.c);
    return ranked.length ? ranked : [null];
  };
  const actionScore = (damage: (d: DamageComponent) => number, marks?: Record<string, number>) =>
    output?.actions.reduce((score, action) => score + action.weight * action.parts.reduce((sum, alternatives) => {
      let best = 0;
      for (const d of alternatives) best = Math.max(best, damage(d) * (marks ? markCoverage(d.requiredMarks, marks) : 1));
      return sum + best;
    }, 0), 0) ?? 0;
  // 两项各自用固定参考值归一；首轮无奇波装备搜索结束后锁定主控参考值。
  let heroReference = 1;
  const techniques = output ? petIds.map(id => techniqueScore(id, mainIndex)).filter(n => n > 0).sort((a, b) => a - b) : [];
  const petReference = techniques[Math.floor(techniques.length / 2)] ?? 1;

  const evalTeam = (t: TeamMemberState[]) => {
    const ctx = collectTeamContext(data, t, petMap, heroSkills, mainIndex, input.petBuildData, input.soulData, input.skillSelections);
    const m = t[mainIndex];
    const stats = computeStats(
      data,
      hero,
      { level: m.level, favorability: 1, grade: m.grade, equipment: m.equipment, soul: m.soul },
      ctx.bundles,
      input.soulData
    );
    const damage = (d: DamageComponent) => computeDamage(d, stats.totals, m.level, targetFor(d.element), mergeTeamMods(ctx.mods, stats.selfMods)).expected;
    const axis = input.axis?.length ? input.axis : null;
    const axisResult = axis
      ? evaluateAxis(axis, stats.totals, m.level, targetFor, mergeTeamMods(ctx.mods, stats.selfMods), openingMarks(ctx.markSources, heroSkills[hero.id]?.name ?? ''))
      : null;
    const heroScore = axisResult
      ? axisResult.total
      : output ? 80 * actionScore(damage, ctx.marks) / heroReference : damage(component);
    // 奇波分只算主控自己的奇波：队友的奇波按「对主控的增益/印记」参与，不靠自身伤害抢位置。
    const mainPet = t[mainIndex];
    const petScore = axisResult ? 0 : output && mainPet.heroId && mainPet.pet ? 20 * techniqueScore(mainPet.pet, mainIndex) / petReference : 0;
    // 输出轴的印记消耗是硬需求：先按它评分，供不上时伤害只用来排序同一缺口下的方案。
    const coverage = axisResult ? axisResult.coverage : output ? 1 : markCoverage(input.requiredMarks, ctx.marks);
    const missingMarks = axisResult ? axisResult.missing : {};
    evaluated++;
    return {
      stats,
      mods: ctx.mods,
      marks: ctx.marks,
      coverage,
      missingMarks,
      score: heroScore + petScore,
      heroScore,
      petScore,
    };
  };

  const compare = (a: { coverage: number; score: number }, b: { coverage: number; score: number }) =>
    a.coverage - b.coverage || a.score - b.score;
  const perSlot = [1, 2, 3, 4, 5].map((s) => candidates(data, s, hero, onlyMatched));
  type Candidate = { equipment: TeamMemberState["equipment"]; score: number; coverage: number };
  const gearSearch = (base: TeamMemberState[], width: number) => {
    let beam: Candidate[] = [{ equipment: [null, null, null, null, null], score: 0, coverage: 0 }];
    for (let slot = 0; slot < 5; slot++) {
      const next: Candidate[] = [];
      for (const partial of beam) {
        for (const eq of perSlot[slot]) {
          const equipment = [...partial.equipment];
          equipment[slot] = maxChoice(eq);
          const trial = base.map((x, i) => (i === mainIndex ? { ...x, equipment } : x));
          const { score, coverage } = evalTeam(trial);
          next.push({ equipment, score, coverage });
        }
      }
      if (!next.length) continue;
      next.sort((a, b) => compare(b, a));
      beam = next.slice(0, Math.max(1, width));
    }
    return base.map((m, i) => i === mainIndex ? { ...m, equipment: beam[0].equipment } : m);
  };

  /** 主控装备的补强：所有整套 4 件 + 逐部位局部最优。
   *  beam 会漏掉「4 件套」这类需要前几件一起成立才强的组合，所以单独穷举；
   *  局部搜索保证任何单部位替换都不能再提高，避免束搜索早剪。 */
  const exactMainGear = (base: TeamMemberState[]) => {
    let teamBest = base;
    let best = evalTeam(base);
    const bySet = new Map<string, Equipment[]>();
    for (const e of data.equipment) {
      if (e.slot < 2 || !e.set) continue;
      const list = bySet.get(e.set.id) ?? [];
      list.push(e);
      bySet.set(e.set.id, list);
    }
    for (const list of bySet.values()) {
      const bySlot = [2, 3, 4, 5].map((slot) => list.filter((e) => e.slot === slot));
      if (bySlot.some((x) => !x.length)) continue;
      for (const a of bySlot[0]) for (const b of bySlot[1]) for (const c of bySlot[2]) for (const d of bySlot[3]) {
        const equipment = [...base[mainIndex].equipment];
        equipment[1] = maxChoice(a);
        equipment[2] = maxChoice(b);
        equipment[3] = maxChoice(c);
        equipment[4] = maxChoice(d);
        const trial = base.map((m, i) => (i === mainIndex ? { ...m, equipment } : m));
        const result = evalTeam(trial);
        if (compare(result, best) > 0) {
          best = result;
          teamBest = trial;
        }
      }
    }
    for (let round = 0; round < 3; round++) {
      let changed = false;
      for (let slot = 0; slot < 5; slot++) {
        for (const eq of perSlot[slot]) {
          const equipment = [...teamBest[mainIndex].equipment];
          equipment[slot] = maxChoice(eq);
          const trial = teamBest.map((m, i) => (i === mainIndex ? { ...m, equipment } : m));
          const result = evalTeam(trial);
          if (compare(result, best) > 0) {
            best = result;
            teamBest = trial;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
    return teamBest;
  };

  for (let pass = 0; pass < passes; pass++) {
    report(`第 ${pass + 1} 轮 · 主控装备`);
    team[mainIndex] = gearSearch(team, beamWidth)[mainIndex];

    // 1.5 主控灵子：与装备分开搜，避免候选维度相乘；每个候选都按当前整队重算。
    if (soulData) {
      report(`第 ${pass + 1} 轮 · 主控灵子`);
      const current = evalTeam(team);
      let bestSoul = team[mainIndex].soul ?? null;
      let bestResult = current;
      for (const soul of soulOptionsFor(hero)) {
        const trial = team.map((x, i) => (i === mainIndex ? { ...x, soul } : x));
        const result = evalTeam(trial);
        if (compare(result, bestResult) > 0) {
          bestSoul = soul;
          bestResult = result;
        }
      }
      team[mainIndex] = { ...team[mainIndex], soul: bestSoul };
    }

    if (output && pass === 0) {
      const own = evalTeam(team);
      heroReference = Math.max(1, actionScore(d => computeDamage(d, own.stats.totals, level, targetFor(d.element), own.stats.selfMods).expected));
    }

    // 2. 队友：逐个试角色 + 辅助套装（不能与已有角色重复）
    report(`第 ${pass + 1} 轮 · 队友`);
    for (const mi of [0, 1, 2].filter((i) => i !== mainIndex)) {
      const used = new Set(team.filter((_, i) => i !== mi).map((x) => x.heroId).filter(Boolean));
      let best: (Candidate & { heroId: string; grade: number; soul?: SoulChoice | null }) | null = null;
      for (const cand of data.heroes) {
        if (used.has(cand.id)) continue;
        const eq: TeamMemberState["equipment"] = [null, null, null, null, null];
        const candTags = heroSkills[cand.id]?.tags ?? [];
        // 辅助定位：赋予(5) / 增幅(4) / 破坏(2)；职业 id 的对应表见上面的 PROF。
        const supportRole = candTags.some((t) => ["赋予", "增幅", "破坏"].includes(t)) || ["2", "4", "5"].includes(cand.profession);
        const weapon = teammateWeapon(data, cand, candTags, supportRole);
        if (weapon) eq[0] = maxChoice(weapon);
        if (support) for (const slot of [2, 3, 4, 5]) eq[slot - 1] = maxChoice(support.items[slot]);
        for (const soul of soulData ? supportSoulsFor(cand) : [null]) {
          const trial = team.map((x, i) => (i === mi ? { ...x, heroId: cand.id, grade: input.heroGrades?.[cand.id] ?? grade, equipment: eq, soul } : x));
          const result = evalTeam(trial);
          if (!best || compare(result, best) > 0) {
            best = { heroId: cand.id, grade: input.heroGrades?.[cand.id] ?? grade, equipment: eq, soul, score: result.score, coverage: result.coverage };
          }
        }
      }
      if (best) team[mi] = { ...team[mi], heroId: best.heroId, grade: best.grade, equipment: best.equipment, soul: best.soul };
    }

    // 3. 奇波可重复。与空位相比没有提高当前目标，就不推荐。
    report(`第 ${pass + 1} 轮 · 奇波`);
    for (let mi = 0; mi < team.length; mi++) {
      if (!team[mi].heroId) continue;
      const withPet = (pid: string | null) => team.map((x, i) => (i === mi ? { ...x, pet: pid, petBuild: buildFor(mi, pid) } : x));
      let bestId: string | null = null;
      let best = evalTeam(withPet(null));
      for (const pid of petIds) {
        const result = evalTeam(withPet(pid));
        if (compare(result, best) > 0) {
          best = result;
          bestId = pid;
        }
      }
      team[mi] = { ...team[mi], pet: bestId, petBuild: buildFor(mi, bestId) };
    }

    report(`第 ${pass + 1} 轮 · 主控整套 4 件与局部最优`);
    team[mainIndex] = exactMainGear(team)[mainIndex];
  }

  const refine = input.refinePets ?? (output ? 8 : 0);
  if (refine > 0) {
    report(`逐只检查主控奇波与装备（${petIds.length} 只）`);
    const shortlist = petIds.map(id => {
      const trial = team.map((m, i) => i === mainIndex ? { ...m, pet: id, petBuild: buildFor(i, id) } : m);
      const result = evalTeam(trial);
      const coarse = gearSearch(trial, 1);
      const coarseResult = evalTeam(coarse);
      return compare(coarseResult, result) > 0 ? { trial: coarse, result: coarseResult } : { trial, result };
    }).sort((a, b) => compare(b.result, a.result)).slice(0, refine);
    let best = evalTeam(team);
    for (const [i, { trial, result }] of shortlist.entries()) {
      report(`奇波与装备联合复搜 ${i + 1}/${shortlist.length}`);
      // 同一奇波在旧装备上的分数也是有效候选；复搜不能让结果变差。
      const searched = gearSearch(trial, beamWidth);
      const searchedResult = evalTeam(searched);
      const improved = compare(searchedResult, result) > 0;
      const candidate = improved ? searchedResult : result;
      if (compare(candidate, best) > 0) {
        best = candidate;
        team[mainIndex] = (improved ? searched : trial)[mainIndex];
      }
    }
  }
  report("汇总");
  team[mainIndex] = exactMainGear(team)[mainIndex];
  const final = evalTeam(team);
  return {
    team,
    score: final.score,
    heroScore: final.heroScore,
    petScore: final.petScore,
    stats: final.stats,
    mods: final.mods,
    marks: final.marks,
    coverage: final.coverage,
    missingMarks: final.missingMarks,
    evaluated,
  };
}
