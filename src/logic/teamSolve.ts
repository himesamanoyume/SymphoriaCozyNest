// 整队求解：主控装备 + 队友角色/装备 + 全部奇波
// 每轮完整枚举队友有序对，随后分阶段优化配装；不保证全部配装的全局最优。
import { compareObjective as compare, orderedPairs, reverseSupports } from '../combat/optimizer/pairs';
import { axisWeights, contactTransfers, factorVariants, learnedVariants, supportSets } from '../combat/optimizer/gearSearch';
import { currentCandidate, matchesProfession, maxChoice, slotCandidates, teamSignatures, validPetBuild } from '../combat/optimizer/candidates';
import { recommendPetBuild } from './petRecommend';
import { searchOutfits } from './solver';
import { jointPool } from '../combat/optimizer/jointPool';

import { PROFESSION_NAMES, selectedSkillLevel, type Equipment, type HeroData, type LoadoutData } from "./loadout";
import { computeStats, type BuildSelection, type EffectOrigin, type StatBundle, type StatsResult } from "./stats";
import { computeDamage, mergeTeamMods, type TeamMods, type TargetProfile } from "./damage";
import { buffNameOf } from "./stackPolicy";
import { estimateLayers, type LayerInput } from "./layers";
import type { DamageComponent } from "./skills";
import type { PetBuild, PetBuildData } from "./petBuild";
import { elementAdvantage } from "./damage";
import { markCoverage, type OutputAction } from "./outputObjective";
import { evaluatePetTechnique, petTechniqueDamage } from "./petOutput";
import { openingBonuses, priorTechnique, type PetOpening } from '../combat/rules/petOpening';
import { petPayment } from '../combat/rules/petPayment';
import { petAilmentIds } from '../combat/rules/petSecondary';
import type { AxisEntry, AxisIssue } from "./axis";
import type { SoulessenceData, SoulChoice } from "./soulessence";
import { conditionMet, detectCondition } from './conditions';
import type { BattleState } from "./conditions";
import { soulDynamicTeam, soulProfessionMatches, soulSkillText, soulTeamContribution } from "./soulessence";
import { DamageBatcher, expectedDamageCpu, type DamageBatchReport, type DamageRequest } from "./damageBatch";
import { timelineCache } from '../combat/engine/timeline';
import { AXIS_SETS, AXIS_SOULS, compileAxisEffects, type AxisSource } from '../combat/rules/axisEffects';
import { prepareSupportGear, supportGearIds, type PreparedGear } from '../combat/rules/supportGear';
import { axisFacts, mainLedger, withReceipts } from '../combat/engine/axisFacts';
import { energyReport, type EnergyReport } from '../combat/engine/energy';
import { echoReport, type EchoReport } from '../combat/engine/echo';
import { targetStagger, type TargetStagger } from '../combat/engine/targetStagger';
import { partyPanels } from '../combat/engine/partyPanels';
import { mainSkillProgram } from '../combat/rules/mainSkills';
import { inheritedWill } from '../combat/rules/will';
import { inheritedCombo } from '../combat/rules/maple';
import { inheritedShield, shieldAmount, shieldBenefits } from '../combat/rules/katalu';
import { directSupportChoice } from '../combat/rules/paymentWindow';
import { isDerivedHeavy } from '../combat/rules/derivedHeavy';
import { coffinBonus, scaleSupport, sharesPanel, supportGrades, gradedCasts, supportSkillText, thornReduction } from '../combat/rules/support';
import { extendSupport, reserveForMain, supportPlans, type SupportPlan } from '../combat/optimizer/supportPlan';
import { radianceWindows } from '../combat/optimizer/radiance';
import { bondWindows, igniteWindows, rubyFollow, windowEffects, windowPlans } from '../combat/optimizer/supportWindows';
import { actionRoutes, pickupFacts, preparation, replayCasts, type PreparationPolicy } from '../combat/rules/preparation';
import { BACKEND_LABEL, detectComputeBackend, publishComputeBackend, type ComputeBackend, type ComputeBackendStatus } from "./computeBackend";
import {
  appliesTo,
  elementsFromTags,
  filterTriggerableText,
  heroDamageElements,
  parseBuffText,
  parseMarks,
  petTeamBuffs,
  teammateCasts,
  supportCasts,
  layersFromCasts,
  petTechniqueCasts,
  petTechniques,
  TEAM_SCOPE,
  type BuffParseOptions,
  type TeamBuff,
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

export interface ModEntry extends EffectOrigin {
  label: string;
  kind: "damage" | "overloadDamage" | "allElement" | "overloadElement" | "vulnerability" | "defenseReduction" | "breakDamage" | "breakNonOverload";
  element?: string;
  value: number;
  detail: string;
}

export type HeroSkillSelections = Readonly<Record<string, Readonly<Record<string, number>>>>;

type TeamHeroSkills = Record<string, {
  name: string;
  tags?: string[];
  skills: { id?: string; title: string; kind?: string; levels: { level: number; description: string; cooldownSeconds?: number | null; energyCost?: number | null }[] }[];
}>;

interface MarkSource {
  fromMainSkill: boolean;
  /** 展示同一支援角色的星鸣冷却，不从显示名反查角色。 */
  echoMember?: number;
  carry?: boolean;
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
  support?: SupportPlan;
  preparedGear?: PreparedGear;
  memberLayerInputs: LayerInput[];
  petBuffs: TeamBuff[][];
  /** 队友奇波在主控奇波之前给同一目标施加的效果，不能含之后的角色准备。 */
  priorDebuffs?: TeamBuff[];
}

/**
 * Break 条件增伤：架势被破坏期间。
 * 「非超限伤害提高」进 breakNonOverload；不带「非超限」的进 breakDamage。
 */
export function parseBreakBonus(text: string, layers = 1): { damage: number; nonOverload: number } {
  const out = { damage: 0, nonOverload: 0 };
  if (!text) return out;
  for (const raw of text.split(/[。；\n]/)) {
    const s = raw.trim();
    if (!s || !/架势|Break|破韧/.test(s)) continue;
    const hit = /受到[^。]{0,8}伤害(?:提高|增加|提升)\s*([\d.]+)\s*%/.exec(s);
    if (!hit) continue;
    // 按调用方算出的实际层数，不按「至多 N 层」的上限乘。
    const value = Number(hit[1]) * Math.max(0, layers);
    if (/非超限/.test(s)) out.nonOverload += value;
    else out.damage += value;
  }
  return out;
}

/**
 * 目标易伤：敌方「受到的伤害提高 X%」。只认明确指向敌方的写法，
 * 排除「架势被破坏期间受到的非超限伤害」这类 Break 条件（那是另一条通道）。
 */
export function parseVulnerability(text: string, layers = 1): number {
  if (!text) return 0;
  let total = 0;
  for (const raw of text.split(/[。；\n]/)) {
    const s = raw.trim();
    if (!s || /架势|Break|破韧|非超限/.test(s)) continue;
    const hit = /(?:使|令|对)[^。]{0,12}(?:敌方|目标|敌人)[^。]{0,12}受到[^。]{0,8}伤害(?:提高|增加|提升)\s*([\d.]+)\s*%/.exec(s)
      || /(?:敌方|目标|敌人)[^。]{0,12}受到[^。]{0,8}伤害(?:提高|增加|提升)\s*([\d.]+)\s*%/.exec(s);
    if (!hit) continue;
    // 同上：按实际层数。
    total += Number(hit[1]) * Math.max(0, layers);
  }
  return total;
}

/** 从文本里抽「全队伤害 / 全队超限伤害 / 全队全属性伤害」这类独立乘区 */
const modCache = new Map<string, TeamMods>();

export function parseTeamMods(text: string, opts?: BuffParseOptions, layers?: LayerInput): TeamMods {
  if (!text) return {};
  const cacheKey = `${opts?.isPartner !== false}:${(opts?.elements || []).join(",")}|${layers ? JSON.stringify(layers) : "-"}|${text}`;
  const hit = modCache.get(cacheKey);
  if (hit) return hit;
  const mods: TeamMods = {};
  for (const raw of text.split(/[。；\n]/)) {
    const s = raw.trim();
    if (!s || !TEAM_SCOPE.test(s)) continue;
    if (!appliesTo(s, opts)) continue;
    const condition = detectCondition(s);
    if (layers && condition && !conditionMet(condition.id, layers, s).met) continue;
    const stack = /(?:至多)?可?叠(?:加)?\s*(\d+)\s*层/.exec(s);
    // 有可数触发时按实际层数；没有就沿用「至多 N 层」的独立乘区上界（只影响排序用的近似）。
    const n = layers ? estimateLayers(s, layers).layers : stack ? Number(stack[1]) : 1;
    if (!n) continue;
    const pick = (m: RegExpMatchArray | null) => Number(m?.[1] ?? 0) * n;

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

function equippedSets(data: LoadoutData, member: TeamMemberState) {
  const sets = new Map<string, { set: NonNullable<Equipment['set']>; count: number }>();
  for (const [index, choice] of member.equipment.entries()) {
    if (!choice) continue;
    const eq = equipIndex(data).get(choice.id);
    if (!eq?.set || eq.slot !== index + 1) continue;
    const cur = sets.get(eq.set.id);
    if (cur) cur.count += 1;
    else sets.set(eq.set.id, { set: eq.set, count: 1 });
  }
  return sets.values();
}

function supportSetSource(member: number, name: string, effect: NonNullable<Equipment['set']>['effects'][number]): AxisSource {
  return { member, id: effect.id, level: effect.pieces, label: `队友${member} · 套装 ${name} ${effect.pieces}件`, text: effect.description };
}

function supportSoulSource(member: number, item: SoulessenceData['items'][string], star: number): AxisSource {
  return { member, id: item.skill!.id, label: `队友${member} · 灵子 ${item.name}`, level: star, text: soulSkillText(item, star) };
}

// 同一技能在不同队伍里可能被同名增益占用。缓存仅解析来源，是否能领取仍由当前队伍决定。
function skillEffects(hs: TeamHeroSkills[string], levels: HeroSkillSelections[string] | undefined,
  casts: ReturnType<typeof replayCasts>, layers: LayerInput, opts: BuffParseOptions, elements: () => Set<string>,
  member: TeamMemberState, hero: HeroData | undefined, payments?: SupportPlan['payments'], waitForHeal?: boolean) {
  const named = new Set(hs.skills.filter(s => !/^被动技能\d+$/.test(s.title)).map(s => selectedSkillLevel(s, levels)?.description));
  return hs.skills.flatMap(s => {
    const planned = !!payments;
    if (planned && s.kind === '普攻') return [];
    const skillLevel = selectedSkillLevel(s, levels);
    const raw = planned && s.kind !== '天赋技' ? casts.find(c => c.id === s.id)?.text ?? '' : skillLevel?.description ?? '';
    const paid = payments?.some(p => p.skill === s.id);
    const desc = planned ? supportSkillText(s.id ?? '', raw, !!paid, casts, waitForHeal) : raw;
    if (!desc || s.id === '10800262' || (/^被动技能\d+$/.test(s.title) && named.has(desc))) return [];
    const pursuit = planned && desc.includes('「趁胜追击」');
    const count = pursuit ? 1 : estimateLayers(desc, layers).layers;
    const breakBonus = pursuit ? { damage: 0, nonOverload: 0 } : parseBreakBonus(desc, count);
    // 阿比的命中易伤与每枚印记的趁胜追击是两条独立规则。
    const independent = planned && s.id === '19900161' && member.grade >= 4 ? 20
      : planned && s.id === '10800512' && paid ? (member.grade >= 6 ? 20 : 10) : undefined;
    const vulnerability = independent ?? parseVulnerability(desc, count);
    const shared = !pursuit && independent === undefined;
    const teamDesc = hero && TEAM_SCOPE.test(desc) ? filterTriggerableText(desc, elements()) : '';
    const attributes = teamDesc ? { ...parseBuffText(teamDesc, opts, layers).attributes } : {};
    const stacks = teamDesc ? estimateLayers(teamDesc, layers).layers : 0;
    if (s.id && hero && planned) scaleSupport(s.id, attributes, hero, member.level, member.grade, s.id === '10700261' ? stacks : 1);
    if (s.id === '11200212' && member.grade >= 1 && attributes['1001']) attributes['1001'] = 1600;
    if (s.id === '11200213' && paid) attributes['127'] = member.grade >= 6 ? 3000 : 1500;
    if (s.id === '19900112' && member.grade >= 4 && attributes['29']) attributes['29'] = 1500;
    return [{ s, skillLevel, desc, shared, breakBonus, vulnerability, teamDesc, attributes, stacks,
      teamMods: teamDesc ? parseTeamMods(teamDesc, opts, layers) : {} }];
  });
}

// 只保存不可变的施放、来源面板与规则程序；每次装备重放仍建立独立战斗状态。
export function searchContextCache() {
  const refIds = new WeakMap<object, number>();
  let sequence = 0;
  const refId = (obj?: object | null) => {
    if (!obj) return 0;
    if (!refIds.has(obj)) refIds.set(obj, ++sequence);
    return refIds.get(obj)!;
  };
  const programs = new Map<string, ReturnType<typeof compileAxisEffects>>();
  const compile = (sources: readonly AxisSource[]) => {
    const key = sources.map(s => `${s.member}:${s.id}:${s.level}`).join('|');
    let program = programs.get(key);
    if (!program) programs.set(key, program = compileAxisEffects(sources));
    return program;
  };
  return {
    compile, refId,
    casts: new WeakMap<SupportPlan, ReturnType<typeof replayCasts>[]>(),
    baseCasts: new Map<string, ReturnType<typeof gradedCasts>>(),
    routes: new Map<string, { casts: ReturnType<typeof replayCasts>; layers: LayerInput }>(),
    texts: new WeakMap<LayerInput, ReturnType<typeof skillEffects>>(),
    carriers: new WeakMap<TeamMemberState, StatsResult>(),
    pets: new Map<string, { casts: ReturnType<typeof petTechniqueCasts>; layers: LayerInput; buffs: TeamBuff[] }>(),
  };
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
  mainLayers: LayerInput = {},
  battle: { broken?: boolean; breakable?: boolean } = {},
  support?: SupportPlan,
  // 仅同一求解任务共享。技能数据和选级在任务内不可变，不跨 Worker 消息复用。
  damageElementCache = new Map<string, Set<string>>(),
  // 仅供批量求解或页面内单次回放，独立的参考回放不读取缓存。
  cache?: ReturnType<typeof searchContextCache>,
): TeamContext {
  const bundles: StatBundle[] = [];
  const mods: TeamMods = {};
  const modEntries: ModEntry[] = [];
  const marks: Record<string, number> = {};
  const markSources: MarkSource[] = [];
  // 同一效果组暂取已触发的最高档。仅在组内比较同一属性，不按名称或成员顺序抢占。
  const petBuffs: TeamBuff[][] = team.map(() => []);
  const selected = new Map<string, { member: number; buff: TeamBuff; layers: LayerInput }>();
  const earlier = new Map<string, TeamBuff>();
  const strength = (buff: TeamBuff) => (buff.vulnerability?.all ?? 0) + (buff.defenseReduction ?? 0)
    + Object.values(buff.vulnerability?.elements ?? {}).reduce((a, b) => a + b, 0)
    + Object.values(buff.attributes).reduce((a, b) => a + b, 0) / 100;
  // 具名增益（「获得「X」效果」）在配队里只生效一份：游戏里是刷新而不是叠加。
  const appliedBuffNames = new Set<string>();
  const claimBuff = (text: string): boolean => {
    const name = buffNameOf(text);
    if (!name) return true;
    if (appliedBuffNames.has(name)) return false;
    appliedBuffNames.add(name);
    return true;
  };

  // 每个角色自己能打出的伤害元素：「携带者造成X属性伤害后」这类条件要靠它判定。
  const damageElementsOf = (heroId: string): Set<string> => {
    let hit = damageElementCache.get(heroId);
    if (!hit) {
      hit = heroDamageElements(heroSkills[heroId]);
      damageElementCache.set(heroId, hit);
    }
    return hit;
  };

  // 主控元素：用于「X属性搭档 / X属性友方」这类限定
  const mainTags = heroSkills[team[mainIndex]?.heroId]?.tags ?? [];
  const mainElements = elementsFromTags(mainTags);
  const opts: BuffParseOptions = { elements: mainElements };

  const gear: AxisSource[][] = team.map(() => []);
  const localPayments = team.map((_, i) => i === mainIndex ? undefined : support?.payments.filter(p => p.member === i));
  const routes = team.map((member, i) => {
    if (i === mainIndex) return { casts: [], layers: { ...mainLayers, ...battle } };
    const skills = heroSkills[member.heroId]?.skills ?? [], levels = skillSelections[member.heroId];
    if (!support) {
      const casts = teammateCasts(skills, levels);
      return { casts, layers: { ...layersFromCasts(casts), ...battle } };
    }
    const payments = localPayments[i]!;
    const steps = support.steps?.filter(s => s.member === i);
    // 个人技能仅读取自己的动作、实际到账与支付。施放前库存只参与装备重放，不从这里继承。
    const key = `${member.heroId}:${member.grade}`;
    const routeKey = cache && `${key}:${member.level}:` + JSON.stringify(steps?.map(s => [s.skill, s.charge, s.chase,
      s.extension, s.burst, s.ultimateMarks, s.copy, s.gained, s.later, s.seeds, s.paid, s.derived]));
    const known = routeKey && cache?.routes.get(routeKey);
    if (known) return known;
    let base = cache?.baseCasts.get(key);
    if (!base) {
      base = gradedCasts(supportCasts(skills, levels), member.grade);
      cache?.baseCasts.set(key, base);
    }
    const plan = replayCasts(base, steps);
    const facts = { ...layersFromCasts(plan), ...battle };
    if (steps) {
      const receipts = steps.map(s => [...Object.values(s.gained), ...Object.values(s.later), ...Object.values(s.derived?.gained ?? {})]
        .reduce((sum, n) => sum + n, 0));
      const ultimate = steps.findIndex(s => plan.some(c => c.id === s.skill && c.kind === '星决技'));
      facts.marksGained = receipts.reduce((sum, n) => sum + n, 0);
      facts.marksBeforeUltimate = receipts.slice(0, Math.max(0, ultimate)).reduce((sum, n) => sum + n, 0);
    }
    const spentElements: Record<string, number> = {};
    for (const payment of payments) spentElements[payment.element] = (spentElements[payment.element] ?? 0) + payment.count;
    const extra = steps?.filter(s => s.chase).length ?? 0;
    const chase = extra + plan.filter(c => c.kind === '星携技' && /(?:^|[。\n])发起追击/.test(c.text)).length;
    const { picked, energy, heals } = pickupFacts(steps ?? []);
    const pickupItems = Object.keys(picked);
    const layers = { ...facts, spentElements, marksSpent: payments.reduce((n, p) => n + p.count, 0),
      pickups: picked, pickupEnergy: energy, pickupHeals: heals, chase,
      casts: (facts.casts ?? 0) + extra, castsByKind: extra ? { ...facts.castsByKind, 追击: extra } : facts.castsByKind,
      kit: facts.kit && { ...facts.kit, pickup: !!pickupItems.length, pickupItems, chase } };
    const route = { casts: plan, layers };
    if (cache && routeKey) {
      if (cache.routes.size >= 4096) cache.routes.clear();
      cache.routes.set(routeKey, route);
    }
    return route;
  });
  const plans = routes.map(r => r.casts);
  const memberLayerInputs = routes.map(r => r.layers);
  if (support) cache?.casts.set(support, plans);

  const mergeMods = (m: TeamMods, label: string, detail: string, origin?: EffectOrigin) => {
    for (const kind of ["damage", "overloadDamage", "allElement", "vulnerability", "breakDamage", "breakNonOverload"] as const) {
      const value = m[kind];
      if (!value) continue;
      mods[kind] = (mods[kind] ?? 0) + value;
      modEntries.push({ ...origin, label, kind, value, detail });
    }
    if (m.defenseReduction && m.defenseReduction > (mods.defenseReduction ?? 0)) {
      mods.defenseReduction = m.defenseReduction;
      const old = modEntries.findIndex(entry => entry.kind === 'defenseReduction');
      if (old >= 0) modEntries.splice(old, 1);
      modEntries.push({ ...origin, label, kind: 'defenseReduction', value: m.defenseReduction, detail });
    }
    for (const [element, value] of Object.entries(m.overloadElement ?? {})) {
      mods.overloadElement ??= {};
      mods.overloadElement[element] = (mods.overloadElement[element] || 0) + value;
      modEntries.push({ label, kind: "overloadElement", element, value, detail });
    }
    for (const [element, value] of Object.entries(m.vulnerabilityElement ?? {})) {
      mods.vulnerabilityElement ??= {};
      mods.vulnerabilityElement[element] = (mods.vulnerabilityElement[element] || 0) + value;
      modEntries.push({ ...origin, label, kind: "vulnerability", element, value, detail });
    }
  };
  const mergeMarks = (detail: string, label: string, cooldown?: number | null, explicit?: Record<string, number>, skillLevel?: number,
    fromMainSkill = false, echoMember?: number, carry = false) => {
    const produces = explicit ?? parseMarks(detail).produces;
    if (!Object.keys(produces).length) return;
    for (const [el, n] of Object.entries(produces)) marks[el] = (marks[el] || 0) + n;
    markSources.push({ label, produces, cooldown, detail, skillLevel, fromMainSkill, echoMember, carry });
  };

  // 六层由同一目标共享。按实际付款顺序分配，不能按技能目录顺序把星决后的重击算在星决之前。
  // 同一技能的多个窗口只合计实际占到的层数，便于来源明细和技能高亮共用。
  if (support?.payments.length) {
    const credited = new Map<string, ModEntry>();
    let remaining = 6;
    for (const { member, skill, count } of support.payments) {
      if (!remaining) break;
      if (member === mainIndex || count <= 0) continue;
      const id = team[member]?.heroId, hs = heroSkills[id];
      const source = hs?.skills.find(s => s.id === skill);
      const detail = source && selectedSkillLevel(source, skillSelections[id])?.description;
      if (!source || !detail?.includes('「趁胜追击」')) continue;
      const key = `${member}:${skill}`;
      const label = source.kind !== '普攻' ? source.title : skill === '11100101' ? '追击' : skill === '19900301' ? '蓄力重击' : '派生重击';
      const stacks = (credited.get(key)?.stacks ?? 0) + Math.min(count, remaining);
      credited.set(key, { member, sourceId: skill, label: `队友${member} · ${hs.name} · ${label}`, kind: 'breakNonOverload',
        stacks, value: 10 * stacks, detail: '每实付一枚印记叠一层趁胜追击，全队共用六层上限。' });
      remaining -= Math.min(count, remaining);
    }
    if (credited.size) {
      mods.breakNonOverload = (6 - remaining) * 10;
      modEntries.push(...credited.values());
    }
  }

  for (const [mi, m] of team.entries()) {
    const tag = mi === mainIndex ? "主控" : `队友${mi}`;

    if (!m.heroId) continue;
    // 印记产出和增益分开读：只有产印记、不加属性的技能也要参与求解。
    const pet = m.pet ? petMap[m.pet] : undefined;
    if (m.pet && pet) {
      const key = `${mi === mainIndex}:${m.pet}:${cache?.refId(m.petBuild)}`;
      let info = cache?.pets.get(key);
      if (!info) {
        const profile = petBuildData?.pets[m.pet];
        const casts = petTechniqueCasts(pet, profile);
        const setup = petBuildData && profile ? { data: petBuildData, profile, build: m.petBuild } : undefined;
        info = { casts, layers: layersFromCasts(casts), buffs: petTeamBuffs(pet, { ...opts, isPartner: mi === mainIndex }, setup, battle) };
        cache?.pets.set(key, info);
      }
      for (const cast of info.casts) {
        mergeMarks(cast.text, `${tag} · ${pet.name} · ${cast.title}`, cast.cooldown, cast.produces, cast.level);
      }
      for (const buff of info.buffs) {
        if (mi !== mainIndex && (buff.vulnerability || buff.defenseReduction)) {
          const before = earlier.get(buff.group);
          if (!before || strength(buff) > strength(before)) earlier.set(buff.group, buff);
        }
        const prior = selected.get(buff.group);
        if (!prior || strength(buff) > strength(prior.buff)) selected.set(buff.group, { member: mi, buff, layers: info.layers });
      }
    }

    const hs = heroSkills[m.heroId];
    const levels = skillSelections[m.heroId];
    const memberLayers = memberLayerInputs[mi];
    for (const cast of plans[mi]) {
      mergeMarks(cast.text, `${tag} · ${hs.name} · ${cast.title}`, cast.cooldown, cast.produces, cast.level, false,
        cast.kind === '星鸣技' && cast.cooldown ? mi : undefined, cast.kind === '星携技');
    }
    for (const step of support?.steps ?? []) if (step.member === mi && step.derived?.skill === '10700104') {
      mergeMarks('四定弦：星决消耗风印记后获得1枚木印记，随后派生超限消耗1枚木印记。',
        `${tag} · ${hs.name} · 光隙透影`, undefined, { 木: 1 });
    }
    const supportHero = mi !== mainIndex ? data.heroes.find(h => h.id === m.heroId) : undefined;
    if (supportHero && support?.steps) {
      const casts = plans[mi];
      const from = (skill: string) => casts.findIndex(c => c.id === skill);
      const granted = (skill: string, label: string, attributes: Record<string, number>, detail: string, stacks = 1) =>
        bundles.push({ name: `${tag} · ${hs.name} · ${label}`, sourceId: skill, member: mi, stacks, attributes, white: false, detail });
      if (m.heroId === '108005' && inheritedShield(support, mi)) {
        // 星携读取来源面板；六定弦改为基础防御。仅计来源常驻面板，不将受益者或后手队友的增益倒灌。
        const carrier = cache?.carriers.get(m) ?? computeStats(data, supportHero, { ...m, favorability: 1 }, [], soulData, damageElementsOf(m.heroId), { eventAxis: true });
        cache?.carriers.set(m, carrier);
        const upgraded = m.grade >= 6;
        const defense = (upgraded ? carrier.whiteTotals : carrier.totals)['3'];
        granted('10800522', '不屈者', { 2001: defense * (upgraded ? 0.4 : 0.2) },
          `星决护盾存在时离场。按卡塔露${upgraded ? '基础' : '常驻面板'}防御力 ${defense.toFixed(2)} × ${upgraded ? 40 : 20}% 估算，持续24秒。`
          + `星决理论盾量 ${shieldAmount('ultimate', carrier)}，仍取常驻防御力的400%，不计破盾和实际吸收。`);
        if (m.grade >= 1) granted('10800513', '继承星决护盾', shieldBenefits(m.grade),
          '一定弦后护盾持续时间永久，按护盾未破裂估算。架势破坏效率与减伤不折算成伤害。');
      }
      if (support.maple?.member === mi && support.maple.grade >= 2) {
        const carrier = cache?.carriers.get(m) ?? computeStats(data, supportHero, { ...m, favorability: 1 }, [], soulData, damageElementsOf(m.heroId), { eventAxis: true });
        cache?.carriers.set(m, carrier);
        const attack = carrier.totals['1'];
        granted('19900801', '喵喵连击 · 二定弦', { 2001: attack * 0.08 },
          `继承喵喵连击后，按枫糖常驻攻击力 ${attack.toFixed(2)} × 8% 增加固定攻击力，不借主控面板或重复放大。`);
      }
      if (m.heroId === '199008' && from('19900813') >= 0 && from('19900812') > from('19900813')) {
        const count = casts.filter(c => c.id === '19900812').length;
        granted('19900861', '喵呜斗志', { 55: 600 * count, 59: 600 * count }, '星决后已有喵喵连击，按实际施放的星鸣段数各叠一次。', count);
        if (count > 1) granted('19900812', '闪亮旋风 · 第二段', { 21: 500 }, '额外施放第二段，全队伤害提高5%。');
      }
      if (m.heroId === '107002' && from('10700201') >= 0) {
        const skill = hs.skills.find(s => s.id === '10700201');
        const text = skill && selectedSkillLevel(skill, levels)?.description;
        if (text) {
          const stacks = Math.min(m.grade >= 1 ? 2 : 1, casts.filter(c => c.id === '10700201' && c.kind === '重击').length);
          if (stacks) {
            mergeMods({ defenseReduction: thornReduction(text) * stacks }, `${tag} · 米砂 · 荆棘 · ${stacks}层`, text,
              { member: mi, sourceId: '10700201', stacks });
            if (m.grade >= 2) mergeMods({ vulnerabilityElement: { 风: 15, 木: 15 } }, `${tag} · 米砂 · 二定弦`,
              '施放重击后，敌方受到的木、风属性伤害提高15%，持续24秒。', { member: mi, sourceId: '10700201' });
          }
        }
      }
      if (m.heroId === '101003' && from('10100301') > from('10100312') && from('10100312') >= 0) {
        // 星决本身已经授予两层灼灼。引爆重复刷新同一状态，天赋仅继承一次。
        granted('10100361', '来点好玩的！', { 52: 1000 }, '重击引爆焰火，切换主控继承火属性伤害提高10%，持续24秒。');
        if (m.grade >= 1) mergeMods({ vulnerabilityElement: { 火: 12 } }, `${tag} · 寒悠悠 · 一定弦`,
          '被引爆焰火的目标受到的火属性伤害提高12%，持续24秒。', { member: mi, sourceId: '10100301' });
      }
      if (m.heroId === '108002' && from('10800201') >= 0) {
        const skill = hs.skills.find(s => s.id === '10800201');
        const text = skill && selectedSkillLevel(skill, levels)?.description;
        const reduction = Number(/降低敌方防御力([\d.]+)%/.exec(text ?? '')?.[1]);
        if (Number.isFinite(reduction)) mergeMods({ defenseReduction: reduction }, `${tag} · 璐璐卡 · 流水之灵`, text!,
          { member: mi, sourceId: '10800201' });
      }
      if (m.heroId === '108003' && from('10800301') >= 0) {
        mergeMods({ vulnerabilityElement: { 雷: 18 } }, `${tag} · 米蒂 · 追猎`, '消耗蓄电的满蓄力按三箭全中估算，雷易伤至多3层。',
          { member: mi, sourceId: '10800301', stacks: 3 });
        if (m.grade >= 4 && casts.slice(from('10800313') + 1).some(c => c.id === '10800301')) {
          granted('10800313', '星决后蓄力', { 1229: 1500 }, '四定弦：星决后的下一次蓄力重击已施放。');
        }
      }
      if (m.heroId === '101007' && from('10100701') >= 0) {
        granted('10100761', '连珠拳！', { 127: m.grade >= 1 ? 1200 : 600 }, '普攻第四段进入一次，不重复刷层。', m.grade >= 1 ? 2 : 1);
        granted('10100712', '强化蛟龙戏珠', { 52: m.grade >= 2 ? 1800 : 1000, 54: m.grade >= 2 ? 1800 : 1000 }, '派生重击后强化星鸣，二定弦额外提高8%。');
        if (m.grade >= 4) mergeMods({ vulnerabilityElement: { 地: 2, 火: 2 } }, `${tag} · 芃芃 · 第四段命中`, '按首次命中估算，未假定持续连按。',
          { member: mi, sourceId: '10100701' });
      }
      if (m.heroId === '199003' && from('19900301') >= 0) {
        granted('19900361', '铛铛铛', { 1001: 1500 }, '第三段蓄力重击命中，全队攻击力提高15%，重复命中只刷新。');
      }
      if (m.heroId === '112001' && support.steps.some(s => s.member === mi && isDerivedHeavy(s))) {
        granted('11200101', '怪力', { 222: 3000 }, '派生重击满蓄命中，按12秒内未过期估算。全队架势破坏效率提高30%，重复刷新，不等于易伤。');
      }
    }
    if (supportHero && m.grade > 0) {
      for (const bonus of supportGrades(supportHero, m.grade, plans[mi], memberLayers, localPayments[mi])) {
        const name = `${tag} · ${supportHero.name} · 定弦 ${bonus.grade} ${bonus.source.name}`;
        const detail = bonus.source.description;
        if (bonus.attributes) bundles.push({ name, attributes: bonus.attributes, white: false, detail });
        if (bonus.mods) mergeMods(bonus.mods, name, detail, { member: mi, sourceId: bonus.skill });
      }
    }
    const planned = support && mi !== mainIndex;
    let effects = cache?.texts.get(memberLayers);
    if (!effects) {
      // 主控的产出、易伤和破架势只依照轴事件。
      effects = !hs || (mi === mainIndex && mainLayers.eventAxis) ? [] : skillEffects(hs, levels, plans[mi], memberLayers,
        opts, () => damageElementsOf(m.heroId), m, supportHero, localPayments[mi], support?.waitForHeal);
      if (planned) cache?.texts.set(memberLayers, effects);
    }
    for (const { s, skillLevel, desc, shared, breakBonus, vulnerability, teamDesc, attributes, stacks, teamMods } of effects) {
      if (mi === mainIndex) mergeMarks(desc, `${tag} · ${hs.name} · ${s.title}`, skillLevel?.cooldownSeconds, undefined, skillLevel?.level, true);
      if (planned && s.id === '10100313') {
        // 星决明确授予两层灼灼，不能只读独立的 24%，也不能无引爆预付天赋。
        bundles.push({ name: `${tag} · ${hs.name} · 灼灼`, sourceId: s.id, member: mi, stacks: 2,
          attributes: { 1229: 1600 }, white: false, detail: '星决技获得2层灼灼，每层全队超限强度提高8%。' });
      }
      if (planned && s.id === '10101461' && supportHero) {
        const stacks = Math.min(3, plans[mi].filter(c => c.id === '10101412' || c.id === '10101413').length);
        mergeMods({ allElement: stacks * coffinBonus(supportHero, m.level, m.grade) }, `${tag} · ${hs.name} · ${s.title} · ${stacks}层`,
          desc, { member: mi, sourceId: s.id, stacks });
        continue;
      }
      // 具名增益在配队里只生效一份：后来的同名来源不再计入属性/乘区（印记不受影响）。
      const claim = claimBuff(desc);
      // 敌方易伤是挂在目标身上的减益：谁施加都算，主控自己的技能也要计入。
      if (claim && breakBonus.damage) {
        mods.breakDamage = (mods.breakDamage ?? 0) + breakBonus.damage;
        modEntries.push({ sourceId: s.id, member: mi, label: `${tag} · ${hs.name} · ${s.title}`, kind: "breakDamage", value: breakBonus.damage, detail: desc });
      }
      if (claim && breakBonus.nonOverload) {
        mods.breakNonOverload = (mods.breakNonOverload ?? 0) + breakBonus.nonOverload;
        modEntries.push({ sourceId: s.id, member: mi, label: `${tag} · ${hs.name} · ${s.title}`, kind: "breakNonOverload", value: breakBonus.nonOverload, detail: desc });
      }
      if (vulnerability && (claim || !shared)) {
        mods.vulnerability = (mods.vulnerability ?? 0) + vulnerability;
        modEntries.push({ sourceId: s.id, member: mi, label: `${tag} · ${hs.name} · ${s.title}`, kind: "vulnerability", value: vulnerability, detail: desc });
      }
      if (!claim || !teamDesc.trim()) continue;
      if (Object.keys(attributes).length) {
        bundles.push({
          name: `${tag} · ${hs.name} · ${s.title}`,
          sourceId: s.id, member: mi, stacks,
          attributes,
          white: false,
          detail: teamDesc,
        });
      }
      mergeMods(teamMods, `${tag} · ${hs.name} · ${s.title}`, teamDesc, { sourceId: s.id, member: mi });
    }

    // 套装的全队文字效果也包括主控自己触发的；已有结构化属性不重复加。
    for (const { set, count } of equippedSets(data, m)) {
      for (const eff of set.effects) {
        if (count < eff.pieces) continue;
        if (mi === mainIndex && mainLayers.eventAxis && AXIS_SETS.has(eff.id)) continue;
        if (mi !== mainIndex && support?.steps && supportGearIds.has(eff.id)) {
          gear[mi].push(supportSetSource(mi, set.name, eff));
          continue;
        }
        // 「受治疗角色」是治疗者套装给被治疗者的增益；按主控会吃到处理。
        const teamText = eff.description.replace(/受治疗角色/g, "友方全体");
        // 只认「友方/全队」类描述；「自身」类套装效果不作用于主控
        if (!TEAM_SCOPE.test(teamText)) continue;
        if (!appliesTo(teamText, opts)) continue;
        if (!claimBuff(eff.description)) continue;
        const attributes = { ...parseBuffText(teamText, opts, memberLayers).attributes, ...eff.attributes };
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
        mergeMods(parseTeamMods(teamText, opts, memberLayers), label, eff.description);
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
      if (mi === mainIndex && mainLayers.eventAxis && item.skill && AXIS_SOULS.has(item.skill.id)) continue;
      if (mi !== mainIndex && support?.steps && item.skill && supportGearIds.has(item.skill.id)) {
        gear[mi].push(supportSoulSource(mi, item, m.soul.star));
        continue;
      }
      const available = support?.opening ?? marks;
      const { attributes, mods: soulMods } = soulTeamContribution(item, m.soul, available, matched, damageElementsOf(m.heroId), memberLayerInputs[mi]);
      const merged = { ...attributes };
      for (const [id, value] of Object.entries(soulDynamicTeam(item, available, matched, m.soul.star))) {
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

  for (const { member, buff, layers } of selected.values()) {
    const partner = member === mainIndex;
    const label = `${partner ? '主控' : `队友${member}`} · 奇波 ${buff.source} · ${buff.title}`;
    petBuffs[member].push(buff);
    if (Object.keys(buff.attributes).length) bundles.push({ name: label, attributes: buff.attributes, white: false, detail: buff.text });
    if (buff.vulnerability) mergeMods({ vulnerability: buff.vulnerability.all, vulnerabilityElement: buff.vulnerability.elements }, label, buff.text);
    if (buff.defenseReduction) mergeMods({ defenseReduction: buff.defenseReduction }, label, buff.text, { sourceId: buff.id, member });
    if (buff.overloadElement) mergeMods({ overloadElement: buff.overloadElement }, label, buff.text);
    if (!buff.structured) mergeMods(parseTeamMods(buff.text, { ...opts, isPartner: partner }, layers), label, buff.text);
  }
  const preparedGear = support?.steps ? prepareSupportGear(support, plans, gear, cache?.compile) : undefined;
  return { bundles, mods, modEntries, marks, markSources, support, preparedGear, memberLayerInputs, petBuffs,
    priorDebuffs: earlier.size ? [...earlier.values()] : undefined };
}

/** 为同一条主控轴生成可行的共享库存分支。装备搜索期间复用，不缓存伤害或面板。 */
export function planSupports(axis: AxisEntry[], mainIndex: number, heroSkills: TeamHeroSkills, petMap: PetSkillsMap,
  builds?: PetBuildData, levels: HeroSkillSelections = {}, policy: PreparationPolicy = {},
  catalog?: Pick<TeamSolveInput, 'data' | 'soulData'>) {
  const cache = new Map<string, SupportPlan[]>();
  // 角色准备不依赖所带奇波，只有实际付款和到账分支依赖库存。每个档位和站位仅编译一次。
  const routesByActor = new Map<string, { index: number; routes: ReturnType<typeof actionRoutes>;
    windows?: ReturnType<typeof radianceWindows>; burst: boolean }>();
  // 切换奇波会生成新的支援分支和步骤树。按实际分支数限制存活量，不删减本轮评估。
  let retained = 0;
  const coverage = new Map<string, number>();
  return (team: TeamMemberState[]) => {
    const main = team[mainIndex];
    const effects = team.map((m, i) => {
      if (!catalog || policy.alternate === false || i === mainIndex || !['109001', '101010', '103002', '101008', '108001', '109002'].includes(m.heroId)) return;
      const profession = catalog.data.heroes.find(h => h.id === m.heroId)?.profession;
      if (profession !== (m.heroId === '101008' || m.heroId === '109002' ? '1' : '3')) return;
      return windowEffects(m, equippedSets(catalog.data, m), profession, catalog.soulData);
    });
    const key = team.map((m, i) => {
      const e = effects[i];
      return `${m.heroId}:${m.grade}:${m.pet}` + (e ? `:${+e.basic}:${+e.spend}` : '');
    }).join('|');
    const known = cache.get(key);
    if (known) return known;
    const partner: Record<string, number> = {}, allies: Record<string, number> = {};
    const priorSkills: string[] = [];
    for (const [index, member] of team.entries()) {
      if (!member.heroId || !member.pet) continue;
      const skill = index !== mainIndex && petTechniques(petMap[member.pet])[0];
      if (skill) priorSkills.push(skill.id);
      for (const cast of petTechniqueCasts(petMap[member.pet], builds?.pets[member.pet])) {
        for (const [el, n] of Object.entries(cast.produces)) {
          const inventory = index === mainIndex ? partner : allies;
          inventory[el] = (inventory[el] ?? 0) + n;
        }
      }
    }
    const actors = team.flatMap((member, index) => {
      if (!member.heroId || index === mainIndex) return [];
      const actorKey = `${index}:${member.heroId}:${member.grade}`;
      const cached = routesByActor.get(actorKey);
      if (cached) return [cached];
      const skills = heroSkills[member.heroId]?.skills ?? [], selected = levels[member.heroId];
      const chase = skills.find(s => s.id === '11100101');
      const prepare = preparation(index, member.grade, policy, chase && selectedSkillLevel(chase, selected)?.description || '');
      const casts = gradedCasts(supportCasts(skills, selected), member.grade);
      const actions = casts.flatMap(cast => {
        const id = cast.id ?? '';
        // 璐璐卡的冰印记在召唤物降临时才获得。卡塔露的星鸣在星决护盾之前，不预支护盾。
        const later = id === '10800213';
        return prepare(cast, {
          cast: { member: index, skill: id, charge: cast.charge }, gains: later ? {} : cast.produces, after: later ? cast.produces : undefined,
          choice: directSupportChoice(index, id, cast.kind, cast.text),
        });
      });
      const basic = skills.find(s => s.id === `${member.heroId}01`);
      const text = basic && selectedSkillLevel(basic, selected)?.description;
      const windows = policy.alternate === false || !text ? undefined
        : member.heroId === '108001' ? igniteWindows(actions, text)
        : member.heroId === '109001' ? radianceWindows(actions, casts, text)
        : member.heroId === '101010' ? bondWindows(actions, text, member.grade) : undefined;
      const burst = member.heroId === '103002' && policy.alternate !== false && !!text?.includes('每次强化普攻消耗1发弹药')
        && casts.some(c => c.id === '10300213' && c.text.includes('可派生强化普攻连段'));
      const variants = { index, routes: windows ? [] : actionRoutes(actions, policy, member.grade, text), windows, burst };
      routesByActor.set(actorKey, variants);
      return [variants];
    });
    const payment = main.pet && policy.petSpend !== false
      ? petPayment(petTechniques(petMap[main.pet])[0], builds?.pets[main.pet], allies) : undefined;
    // 先保留各条动作路线的顺序，再保留路线内原有的付款顺序；不重放前手或重复发放奇波印记。
    let groups = [supportPlans(allies, [], payment, partner)];
    for (const { index, routes, windows, burst } of actors) {
      // 仅移除不改变库存且没有可交接效果的可选重击。夏儿入场接普五、普六产水的路线必须保留。
      const selected = effects[index]?.basic === false && !windows
        ? routes.filter(route => !route.some(a => a.cast?.extension === 'balanceChain' || a.cast?.extension === 'summerSpear')) : routes;
      groups = windows ? groups.map(group => group.flatMap(p => windowPlans(p, windows, effects[index])))
        : groups.flatMap(group => selected.map(actions => extendSupport(group, actions)));
      // 一轮强化普攻无新印记收支；已审核且没有摧锋时，保留先到的不接招分支即可。
      if (burst && effects[index]?.basic !== false) groups = groups.map(group => rubyFollow(group, index, team[index].grade));
    }
    const branches = groups.flat();
    if (team.some(m => m.heroId === '102001')) for (const branch of branches) branch.will = inheritedWill(branch, team);
    if (policy.inheritCombo !== false && team.some(m => m.heroId === '199008' && m.grade >= 1)) {
      for (const branch of branches) branch.maple = inheritedCombo(branch, team);
    }
    const plans = reserveForMain(branches, (opening, lastMark, will) => {
      const id = `${main.heroId}:${main.grade}:${will ? 'will' : ''}:${main.heroId === '199001' ? lastMark ?? '' : ''}:${JSON.stringify(opening)}`;
      if (!coverage.has(id)) {
        coverage.set(id, mainLedger(axis, opening, main.heroId, main.grade, lastMark, will).coverage);
      }
      return coverage.get(id)!;
    });
    const prior = main.pet && priorTechnique(builds?.pets[main.pet]?.traits ?? [], allies, priorSkills);
    const supply = { mark: Object.values(allies).some(n => n > 0), thunder: allies['雷'] > 0, ailment: priorSkills.some(id => petAilmentIds.has(id)) };
    for (const plan of plans) {
      if (policy.leaveShield) plan.leaveShield = policy.leaveShield;
      if (policy.waitForHeal === false) plan.waitForHeal = false;
      if (prior) plan.petPrior = prior;
      if (main.pet && (supply.mark || supply.ailment)) plan.petSupply = supply;
    }
    // 按整组逐出，超预算的单队只占自己一组；下一件试穿仍能命中它的全部分支。
    while (cache.size && retained + plans.length > 1024) {
      const [oldest, group] = cache.entries().next().value!;
      retained -= group.length;
      cache.delete(oldest);
    }
    cache.set(key, plans);
    retained += plans.length;
    return plans;
  };
}

/* ---------------- 求解 ---------------- */

const PROF = PROFESSION_NAMES;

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
  /** 保留给离线综合基准；页面只提交实际输出轴。 */
  output?: { actions: OutputAction[]; enemyElements: string[] };
  /** 可复验的队友准备操作预算。未指定时使用与页面一致的推荐操作。 */
  preparation?: PreparationPolicy;
  /** 玩家排好的输出轴：顺序、逐段印记收支；有它就优先于 output/单段。 */
  axis?: AxisEntry[];
  /** 目标敌人卡片上点亮的战斗状态（受击/闪避/击杀/生命值高低）。 */
  battleStates?: BattleState;
  axisEnemyElements?: string[];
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
  /** 强制算力后端：auto（默认）按探测结果；cpu 用于对拍与基准 */
  backend?: ComputeBackend | "auto";
  /** GPU 批量阈值：低于它的批直接走 CPU 批量 */
  minGpuPanels?: number;
  /** 首次跨阈值时是否实测 GPU/CPU 批量速度并据此决定（默认 true） */
  gpuCalibrate?: boolean;
  /** 探测结论回调（Worker 用它把后端公布到主线程） */
  onBackend?: (status: ComputeBackendStatus) => void;
  onProgress?: (msg: string) => void;
}

export interface TeamSolveComputeReport extends DamageBatchReport {
  /** 选中这个后端的原因 */
  reason: string;
}

export interface TeamSolveOutput {
  team: TeamMemberState[];
  /** 仅对获选分支重放已知蓄能收支，独立于印记满足率。 */
  energy?: EnergyReport;
  /** 只复核首名，不从估算冷却倒推额外施放。 */
  echo?: EchoReport;
  /** 敌方架势被破坏效率只记录来源，不反推破坏时点或伤害。 */
  stagger?: TargetStagger[];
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
  blockedRows: AxisIssue[];
  evaluated: number;
  /** 调试用的不同队伍最佳记录，不改变页面按实际分数排序的配装榜。 */
  search: {
    orderedTeams: number;
    refinedTeams: number;
    /** 小目录补全的整队候选数；0 表示没有执行该项，不代表大池穷举。 */
    jointTrials: number;
    learnedTrials: number;
    lineups: { team: TeamMemberState[]; score: number; coverage: number; blockedRows: AxisIssue[] }[];
  };
  /** 本次求解的算力后端与批量统计（GPU 批次 / 面板数 / 耗时 / 回退原因）。 */
  compute: TeamSolveComputeReport;
  /** 结算后保留的前若干个不同搭配（按印记满足率、伤害排序），第一个等于 team。 */
  solutions: TeamSolveSolution[];
}

/** 保留多少个候选搭配：池里本来就有几百个完整队伍，多留不增加求解耗时，只占一点内存。 */
export const SOLUTION_KEEP = 50;

export interface TeamSolveSolution {
  rank: number;
  team: TeamMemberState[];
  score: number;
  heroScore: number;
  petScore: number;
  coverage: number;
  missingMarks: Record<string, number>;
  blockedRows: AxisIssue[];
}

/** 一次候选评估的结果 */
interface EvalResult {
  support?: SupportPlan;
  stats: StatsResult;
  mods: TeamMods;
  marks: Record<string, number>;
  coverage: number;
  missingMarks: Record<string, number>;
  blockedRows: AxisIssue[];
  score: number;
  heroScore: number;
  petScore: number;
}

/**
 * 候选评估分两步：先做 CPU 侧的准备（队伍增益、面板），
 * 再把「面板 × 技能段」攒成一批交给 DamageBatcher，最后用取回的期望伤害收尾。
 * 这样控制流（beam/穷举）仍在 JS，只有批量算术走 GPU。
 */
interface EvalPlan {
  requests: DamageRequest[];
  finish: (values: number[]) => EvalResult;
}

export async function solveTeam(input: TeamSolveInput, signal?: AbortSignal): Promise<TeamSolveOutput> {
  signal?.throwIfAborted();
  const detected = await detectComputeBackend();
  signal?.throwIfAborted();
  publishComputeBackend(detected);
  input.onBackend?.(detected);
  signal?.throwIfAborted();
  const batcher = await DamageBatcher.create(detected.backend, {
    backend: input.backend ?? "auto",
    minGpuPanels: input.minGpuPanels,
    calibrate: input.gpuCalibrate,
  });
  try {
    signal?.throwIfAborted();
    return await searchTeam(input, detected, batcher, signal);
  } finally {
    batcher.dispose();
  }
}

async function searchTeam(input: TeamSolveInput, detected: ComputeBackendStatus, batcher: DamageBatcher, signal?: AbortSignal): Promise<TeamSolveOutput> {
  const { data, petMap, heroSkills, hero, mainIndex, component, target, onlyMatched, level, grade } = input;
  const beamWidth = input.beamWidth ?? 32;
  const passes = Math.max(1, input.passes ?? 2);
  const report = (message: string) => {
    signal?.throwIfAborted();
    input.onProgress?.(message);
    signal?.throwIfAborted();
  };
  let evaluated = 0;
  // 只有无 Worker 的主线程回退传入 signal。连续 await 已完成的 Promise 不会让浏览器处理取消点击。
  let deadline = 0;
  async function yieldToBrowser() {
    signal?.throwIfAborted();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    signal?.throwIfAborted();
    deadline = performance.now() + 16;
  }
  report(`算力后端：${BACKEND_LABEL[batcher.backend]}`);
  if (signal) await yieldToBrowser();

  /**
   * 角色的定弦：以「调整角色定弦」的预设为准；没有预设就是 0（未点亮），
   * 不能拿主控的档位兜底——否则给一个 0 定弦的队友塞进队伍时会凭空变成主控的档位。
   */
  const gradeOf = (heroId: string): number => input.heroGrades?.[heroId] ?? (heroId === hero.id ? grade : 0);

  const emptyMember = (heroId: string): TeamMemberState => ({
    heroId,
    level,
    grade: gradeOf(heroId),
    pet: null,
    equipment: [null, null, null, null, null],
  });

  // 初始队伍：主控 + 两个空位
  const team: TeamMemberState[] = [emptyMember(""), emptyMember(""), emptyMember("")];
  team[mainIndex] = emptyMember(hero.id);

  // 先按穿戴者筛选，再挑各部位代表。同套装中可能只有低稀有度那件属于该职业。
  const catalogs = new Map<string, LoadoutData>();
  const catalogFor = (carrier: HeroData) => {
    if (!onlyMatched) return data;
    let catalog = catalogs.get(carrier.profession);
    if (!catalog) {
      catalog = { ...data, equipment: data.equipment.filter(e => matchesProfession(e, carrier)) };
      catalogs.set(carrier.profession, catalog);
    }
    return catalog;
  };
  const output = input.output?.actions.length ? input.output : undefined;
  const axis = input.axis?.length ? input.axis : null;
  const battleState: LayerInput = { broken: target.broken === true && target.canBreak !== false, breakable: target.canBreak, ...input.battleStates };
  const mainLayers: LayerInput = axisFacts(axis ?? []);
  const prepareMain = (entries: AxisEntry[], { opening, lastMark, will, maple }: SupportPlan) => {
    const axisResult = mainLedger(entries, opening, hero.id, gradeOf(hero.id), lastMark, will, maple);
    const facts = withReceipts(mainLayers, axisResult);
    return { axisResult, facts };
  };
  const targetCache = new Map<string, TargetProfile>();
  const targetFor = (element: string) => {
    const elements = axis ? input.axisEnemyElements : output?.enemyElements;
    if (!elements) return target;
    let profile = targetCache.get(element);
    if (!profile) {
      profile = { ...target, enemyElements: elements, advantage: elementAdvantage(element.split('/')[0], elements) };
      targetCache.set(element, profile);
    }
    return profile;
  };
  const petScores = new Map<string, number>();
  const suggested = new Map<string, PetBuild>();
  const weights = axis ? axisWeights(axis) : undefined;
  const buildFor = (index: number, id: string | null) => {
    if (!id) return undefined;
    const supplied = input.petSuggestions?.[index]?.[id];
    const profile = input.petBuildData?.pets[id];
    if (supplied && input.petBuildData && validPetBuild(input.petBuildData, id, supplied)) return supplied;
    if (!axis || !input.petBuildData || !profile || !petMap[id]) return undefined;
    const isPartner = index === mainIndex;
    const key = `${isPartner}:${id}`;
    let build = suggested.get(key);
    if (!build) {
      build = recommendPetBuild(input.petBuildData, profile, petMap[id], component,
        { elements: elementsFromTags(heroSkills[hero.id]?.tags), isPartner }, undefined, false, weights);
      suggested.set(key, build);
    }
    return build;
  };

  // 保留多个不同搭配：按「角色 / 定弦 / 奇波 / 灵子 / 装备」签名去重。
  const pool = new Map<string, { team: TeamMemberState[]; result: EvalResult }>();
  // 与配装榜分开保留每个有序队伍的最好记录。只存方案及分数，复搜时重算库存与状态。
  const pairBest = new Map<string, { team: TeamMemberState[]; score: number; coverage: number; blockedRows: AxisIssue[] }>();
  const refinedPairs = new Set<string>();
  let learnedTrials = 0;
  const signature = teamSignatures();
  let cutoff: EvalResult | undefined;
  const remember = (members: TeamMemberState[], result: EvalResult) => {
    if (!members.every((m) => m.heroId)) return;
    const lineup = members.map(m => m.heroId).join('|');
    const prior = pairBest.get(lineup);
    if (!prior || compare(result, prior) > 0) {
      pairBest.set(lineup, { team: [...members], score: result.score, coverage: result.coverage, blockedRows: result.blockedRows });
    }
    // 已有50个不同配装不劣于该候选时，只更新队伍榜。同分保留先到者，不改变原有顺序。
    if (cutoff && compare(result, cutoff) <= 0) return;
    const key = signature(members);
    const prev = pool.get(key);
    if (!prev || compare(result, prev.result) > 0) pool.set(key, { team: [...members], result });
    // 每条完整候选的评分不依赖后续候选；低于当前第 50 名的结果无需保留整份面板。
    if (pool.size >= SOLUTION_KEEP * 2) {
      const ordered = [...pool.entries()].sort((a, b) => compare(b[1].result, a[1].result));
      cutoff = ordered[SOLUTION_KEEP - 1][1].result;
      for (const [drop] of ordered.slice(SOLUTION_KEEP)) pool.delete(drop);
    }
  };
  const techniqueScore = (id: string, build: PetBuild | undefined, opening?: PetOpening) => {
    if (!input.petBuildData) return 0;
    const key = `${id}:${JSON.stringify([build, opening])}`;
    const known = petScores.get(key);
    if (known !== undefined) return known;
    const score = evaluatePetTechnique(input.petBuildData, id, petMap[id], build, targetFor, opening).total;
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
  // 只按职业筛选不提供来源面板收益的队友特殊效果；印记与战斗条件在完整队伍中评估。
  const supportSoulsFor = (h: HeroData): (SoulChoice | null)[] => {
    if (!soulData) return [null];
    // 卡塔露离场加攻和枫糖二定弦读取常驻面板，异职业灵子仍有数值收益。
    const shared = axis && sharesPanel(h.id, gradeOf(h.id));
    const choices = soulOptionsFor(h).filter(c => shared || soulProfessionMatches(soulData.items[c.id], PROF[h.profession]));
    return [...choices, null];
  };
  const actionScore = (damage: (d: DamageComponent) => number, marks?: Record<string, number>) =>
    output?.actions.reduce((score, action) => score + action.weight * action.parts.reduce((sum, alternatives) => {
      let best = 0;
      for (const d of alternatives) best = Math.max(best, damage(d) * (marks ? markCoverage(d.requiredMarks, marks) : 1));
      return sum + best;
    }, 0), 0) ?? 0;
  // 两项各自用固定参考值归一；首轮无奇波装备搜索结束后锁定主控参考值。
  let heroReference = 1;
  const techniques = output ? petIds.map(id => techniqueScore(id, buildFor(mainIndex, id))).filter(n => n > 0).sort((a, b) => a - b) : [];
  const petReference = techniques[Math.floor(techniques.length / 2)] ?? 1;

  // 一个求解任务内输出轴不变，按开场库存复用消费结果，不为每套装备分配完整账本。
  const resourcePlans = new Map<string, ReturnType<typeof prepareMain>>();
  const mainFor = (entries: AxisEntry[], support: SupportPlan) => {
    const { opening, lastMark, will } = support;
    const key = (hero.id === '199001' ? `${lastMark ?? ''}:` : '')
      + (will ? `will:${will.member}:${will.grade}:` : '') + (support.maple ? 'maple:' : '') + JSON.stringify(opening);
    const known = resourcePlans.get(key);
    if (known) return known;
    const result = prepareMain(entries, support);
    if (resourcePlans.size >= 96) resourcePlans.clear();
    resourcePlans.set(key, result);
    return result;
  };
  const skills = axis ? mainSkillProgram(hero, level, gradeOf(hero.id), heroSkills[hero.id]?.skills ?? [], input.skillSelections?.[hero.id]) : undefined;
  const timelineFor = timelineCache({ ...battleState, skills }, true);
  const timelineWithPet = timelineCache({ ...battleState, skills, petCast: true }, true);
  /** CPU 侧准备：队伍增益 + 面板 + 本候选需要求值的伤害段（顺序即批内偏移）。 */
  const supportFor = planSupports(axis ?? [], mainIndex, heroSkills, petMap, input.petBuildData, input.skillSelections, input.preparation, input);
  // 只在本次求解内复用；主控装备的自身数值仍逐候选计算。只有团队效果未迁移的套装
  // 需要在上下文键里包含件数。按引用区分队友、灵子、奇波培养方案和资源分支。
  const mainElements = heroDamageElements(heroSkills[hero.id]);
  const damageElements = new Map([[hero.id, mainElements]]);
  // 选定奇波和培养后，只有主控灵子、先手效果与特技实付会影响轴首，不读取后续支援动作。
  const openingScores = new Map<string, number>();
  // 每个库存分支只保留最近一份基础上下文和试穿结果，生命周期随 planSupports 的整组淘汰。
  // 不按单个分支清空固定大小的表，否则 828 条分支换一件灵子就会从头重读全部技能。
  const contextCache = new WeakMap<SupportPlan, { key: string; gearKey: string; ctx: TeamContext }>();
  const cache = searchContextCache();
  const { refId } = cache;
  const teamSetIds = new Set(data.equipment.filter(eq => eq.set?.effects.some(effect =>
    !AXIS_SETS.has(effect.id) && /受治疗角色|友方|队伍|全队|全体|主控|搭档|出击角色/.test(effect.description))).map(eq => eq.id));
  // 支援装备只通过事件影响主控时，换装不需要重读全队技能正文。来源面板或旧版团队文字
  // 仍按完整成员隔离；奇波与施放分支必须保留，不能按队友组合直接缓存得分。
  const sourceCache = team.map(() => new WeakMap<TeamMemberState, { key: string; gearKey: string; gear: AxisSource[] }>());
  const supportSource = (m: TeamMemberState, slot: number) => {
    const hit = sourceCache[slot].get(m);
    if (hit) return hit;
    const gear: AxisSource[] = [];
    let separate = !sharesPanel(m.heroId, m.grade);
    for (const { set, count } of equippedSets(data, m)) for (const eff of set.effects) {
      if (count < eff.pieces) continue;
      if (supportGearIds.has(eff.id)) gear.push(supportSetSource(slot, set.name, eff));
      else if (TEAM_SCOPE.test(eff.description) || eff.description.includes('受治疗角色')) separate = false;
    }
    const item = m.soul && soulData?.items[m.soul.id];
    if (m.soul && item?.skill && soulProfessionMatches(item, PROF[data.heroes.find(h => h.id === m.heroId)?.profession ?? ''])) {
      if (supportGearIds.has(item.skill.id)) gear.push(supportSoulSource(slot, item, m.soul.star));
      else if (TEAM_SCOPE.test(soulSkillText(item, m.soul.star))) separate = false;
    }
    const key = separate ? `${m.level}:${refId(m.petBuild)}` : `member:${refId(m)}`;
    const source = { key, gear, gearKey: gear.map(s => `${s.id}:${s.level}`).join(',') };
    sourceCache[slot].set(m, source);
    return source;
  };
  const contextFor = (t: TeamMemberState[], support?: SupportPlan, full = false) => {
    const m = t[mainIndex];
    const main = axis && support ? mainFor(axis, support) : undefined;
    const facts = main?.facts ?? mainLayers;
    const collect = () => collectTeamContext(data, t, petMap, heroSkills, mainIndex, input.petBuildData, input.soulData,
      input.skillSelections, facts, battleState, support, damageElements, full ? undefined : cache);
    if (!support || full) return { main, facts, ctx: collect() };
    const left = supportSource(t[slots[0]], slots[0]), right = supportSource(t[slots[1]], slots[1]);
    const sets = teamSetIds.size ? m.equipment.map(e => e && teamSetIds.has(e.id) ? e.id : '').join(',') : '';
    const key = `${refId(m.petBuild)}:${refId(m.soul)}:${sets}|${left.key}|${right.key}`;
    const gearKey = `${left.gearKey}|${right.gearKey}`;
    const known = contextCache.get(support);
    if (known?.key === key && known.gearKey === gearKey) return { main, facts, ctx: known.ctx };
    let ctx: TeamContext;
    if (known?.key === key && support.steps) {
      const sources: AxisSource[][] = [[], [], []];
      sources[slots[0]] = left.gear;
      sources[slots[1]] = right.gear;
      ctx = { ...known.ctx, preparedGear: prepareSupportGear(support, cache.casts.get(support)!, sources, cache.compile) };
    } else ctx = collect();
    contextCache.set(support, { key, gearKey, ctx });
    return { main, facts, ctx };
  };
  // 资源分支不同不等于常驻面板不同。只在本次求解内共享相同主控配装、行动事实和有序属性包。
  // 装备事件仍按各自准备状态和库存重放，绝不缓存动作分数。
  const statCache = new Map<string, StatsResult>();
  const panelKeys = new WeakMap<StatBundle[], string>();
  const prepareEval = (t: TeamMemberState[], support?: SupportPlan, full = false): EvalPlan => {
    const context = contextFor(t, support, full);
    const m = t[mainIndex];
    const { main, facts, ctx } = context;
    let key = '';
    if (axis && !full) {
      let panel = panelKeys.get(ctx.bundles);
      if (!panel) {
        panel = JSON.stringify([facts, ctx.bundles.map(b => b.attributes)]);
        panelKeys.set(ctx.bundles, panel);
      }
      const shared = ctx.preparedGear?.shared;
      key = `${refId(m.equipment)}:${refId(m.soul)}:${shared?.id}:${shared?.level}:${panel}`;
    }
    let stats = statCache.get(key);
    if (!stats) {
      stats = computeStats(data, hero, { level: m.level, favorability: 1, grade: m.grade, equipment: m.equipment, soul: m.soul },
        ctx.bundles, input.soulData, mainElements,
        { ...facts, ...battleState, eventAxis: !!axis }, ctx.preparedGear, !!axis && !full);
      if (statCache.size >= 256) statCache.clear();
      if (key) statCache.set(key, stats);
    } else if (stats.preparedGear !== ctx.preparedGear) stats = { ...stats, preparedGear: ctx.preparedGear };
    const mods = mergeTeamMods(ctx.mods, stats.selfMods);
    const requests: DamageRequest[] = [];

    // 1. 输出轴：每段一次伤害，轴内记账仍在 JS（按批内顺序取回期望伤害）。
    if (main) {
      const { axisResult } = main;
      let petDamage = 0;
      if (m.pet) {
        const setup = t.map(x => x.heroId ? `${x.pet}:${refId(x.petBuild)}` : '-').join('|');
        const openingKey = `${setup}:${refId(m.soul)}:${support?.petPaid?.skill ?? ''}`;
        const known = full ? undefined : openingScores.get(openingKey);
        petDamage = known ?? techniqueScore(m.pet, m.petBuild,
          { ...openingBonuses(t, mainIndex, input.petBuildData, input.soulData), payment: support?.petPaid, prior: support?.petPrior, supply: support?.petSupply, debuffs: ctx.priorDebuffs });
        if (known === undefined) openingScores.set(openingKey, petDamage);
      }
      const timeline = (m.pet ? timelineWithPet : timelineFor)(axisResult, stats, mods);
      for (const group of timeline.rows) for (const { component, snapshot } of group) {
        requests.push({ component, panel: snapshot.panel, heroLevel: m.level,
          target: targetFor(component.element), mods: snapshot.mods });
      }
      return {
        requests,
        finish: (values) => {
          let total = 0, index = 0;
          for (const [i, group] of timeline.rows.entries()) {
            let expected = 0;
            for (const part of group) expected += values[index++] * part.probability;
            total += Math.round(expected) * axisResult.rows[i].targets;
          }
          return {
            stats,
            mods,
            marks: ctx.marks,
            support,
            coverage: axisResult.coverage,
            missingMarks: axisResult.missing, blockedRows: axisResult.blockedRows,
            heroScore: total,
            petScore: petDamage,
            score: total + petDamage,
          };
        },
      };
    }

    // 2. 综合基准：每个动作的每个「或」分支各一次伤害，取最大值后按权重汇总。
    if (output) {
      for (const action of output.actions) {
        for (const alternatives of action.parts) {
          for (const d of alternatives) {
            requests.push({
              component: d,
              panel: stats.totals,
              heroLevel: m.level,
              target: targetFor(d.element),
              mods,
            });
          }
        }
      }
      return {
        requests,
        finish: (values) => {
          let index = 0;
          let weight = 0;
          for (const action of output.actions) {
            let actionSum = 0;
            for (const alternatives of action.parts) {
              let best = 0;
              for (const d of alternatives) {
                best = Math.max(best, values[index++] * markCoverage(d.requiredMarks, ctx.marks));
              }
              actionSum += best;
            }
            weight += action.weight * actionSum;
          }
          const heroScore = 80 * weight / heroReference;
          const mainPet = t[mainIndex];
          const petScore = mainPet.heroId && mainPet.pet ? 20 * techniqueScore(mainPet.pet, mainPet.petBuild) / petReference : 0;
          return {
            stats,
            mods,
            marks: ctx.marks,
            coverage: 1,
            missingMarks: {}, blockedRows: [],
            heroScore,
            petScore,
            score: heroScore + petScore,
          };
        },
      };
    }

    // 3. 单段对照
    requests.push({
      component,
      panel: stats.totals,
      heroLevel: m.level,
      target: targetFor(component.element),
      mods,
    });
    return {
      requests,
      finish: (values) => ({
        stats,
        mods,
        marks: ctx.marks,
        coverage: markCoverage(input.requiredMarks, ctx.marks),
        missingMarks: {}, blockedRows: [],
        heroScore: values[0],
        petScore: 0,
        score: values[0],
      }),
    };
  };

  /** 一批候选：CPU 准备 → 一次批量伤害求值 → 逐个收尾 */
  const evalMany = async (trials: TeamMemberState[][], complete = true): Promise<EvalResult[]> => {
    // 一条轴可能因支援消费、逐击变化和暴击分支展开成几千个请求。按实际请求分批，
    // 同一候选跨批时仍保留此前最优分支，按原始枚举顺序处理同分。
    const results: EvalResult[] = new Array(trials.length);
    const plans: { index: number; plan: EvalPlan }[] = [];
    const requests: DamageRequest[] = [];
    const flush = async () => {
      const values = await batcher.evaluate(requests);
      signal?.throwIfAborted();
      let offset = 0;
      for (const { index, plan } of plans) {
        const result = plan.finish(values.slice(offset, offset + plan.requests.length));
        if (!results[index] || compare(result, results[index]) > 0) results[index] = result;
        offset += plan.requests.length;
        evaluated++;
      }
      requests.length = plans.length = 0;
    };
    for (const [index, trial] of trials.entries()) {
      for (const support of axis ? supportFor(trial) : [undefined]) {
        if (signal && performance.now() >= deadline) await yieldToBrowser();
        const plan = prepareEval(trial, support);
        plans.push({ index, plan });
        for (const request of plan.requests) requests.push(request);
        if (plans.length >= 96 || requests.length >= 3072) await flush();
      }
    }
    if (plans.length) await flush();
    // 每套完整配装只用其最优资源分支入榜。旧综合基准在首轮中途才确定归一化分母，不能混入早期结果。
    if (axis && complete) results.forEach((result, index) => remember(trials[index], result));
    return results;
  };

  const evalOne = async (t: TeamMemberState[]): Promise<EvalResult> => (await evalMany([t]))[0];

  const slots = [0, 1, 2].filter(i => i !== mainIndex);
  const pairs = orderedPairs(data.heroes, hero.id);
  const supportEquipment = new Map<string, TeamMemberState['equipment']>();
  const supportCatalogs = new Map<LoadoutData, { initial: ReturnType<typeof supportSetFor>; sets: ReturnType<typeof maxChoice>[][] }>();
  const setsFor = (carrier: HeroData) => {
    const catalog = catalogFor(carrier);
    let sets = supportCatalogs.get(catalog);
    if (!sets) {
      sets = { initial: supportSetFor(catalog), sets: supportSets(catalog).map(set => set.map(maxChoice)) };
      supportCatalogs.set(catalog, sets);
    }
    return sets;
  };
  for (const cand of data.heroes) {
    const tags = heroSkills[cand.id]?.tags ?? [];
    const role = tags.some(t => ['赋予', '增幅', '破坏'].includes(t)) || ['2', '4', '5'].includes(cand.profession);
    const weapon = teammateWeapon(catalogFor(cand), cand, tags, role);
    const support = setsFor(cand).initial;
    const equipment: TeamMemberState['equipment'] = [weapon ? maxChoice(weapon) : null, null, null, null, null];
    if (support) for (const slot of [2, 3, 4, 5]) equipment[slot - 1] = maxChoice(support.items[slot]);
    supportEquipment.set(cand.id, equipment);
  }
  const bestSupportTeam = async (trials: TeamMemberState[][]) => {
    let best: { team: TeamMemberState[]; result: EvalResult } | undefined;
    for (let i = 0; i < trials.length; i += 96) {
      const chunk = trials.slice(i, i + 96);
      const results = await evalMany(chunk);
      for (const [index, result] of results.entries()) {
        if (!axis) remember(chunk[index], result);
        if (!best || compare(result, best.result) > 0) best = { team: chunk[index], result };
      }
    }
    return best?.team;
  };
  const tryTeams = async (trials: TeamMemberState[][]) => {
    const best = await bestSupportTeam(trials);
    if (best) for (const slot of slots) team[slot] = best[slot];
  };
  const perSlot = [1, 2, 3, 4, 5].map(s => slotCandidates(data, hero, s, onlyMatched));
  const gearSearch = async (base: TeamMemberState[], width: number) => {
    const trial = (equipment: TeamMemberState['equipment']) => base.map((m, i) => i === mainIndex ? { ...m, equipment } : m);
    const best = await searchOutfits(perSlot, width, (outfits, complete) => evalMany(outfits.map(trial), complete));
    return trial(best);
  };

  /** 主控装备的补强：所有整套 4 件 + 逐部位局部最优。
   *  beam 会漏掉「4 件套」这类需要前几件一起成立才强的组合，所以单独穷举；
   *  局部搜索最多三轮，只保留实际更优的替换，不能据此宣称全局最优。 */
  const exactMainGear = async (base: TeamMemberState[]) => {
    let teamBest = base;
    let best = await evalOne(base);
    const bySet = new Map<string, Equipment[]>();
    for (const e of perSlot.slice(1).flat()) {
      if (!e.set) continue;
      const list = bySet.get(e.set.id) ?? [];
      list.push(e);
      bySet.set(e.set.id, list);
    }
    // 穷举所有四件套组合，分批评分后只留当前最优值。
    const combos: { equipment: TeamMemberState["equipment"]; trial: TeamMemberState[] }[] = [];
    for (const list of bySet.values()) {
      const bySlot = [2, 3, 4, 5].map((slot) => list.filter((e) => e.slot === slot));
      if (bySlot.some((x) => !x.length)) continue;
      for (const a of bySlot[0]) for (const b of bySlot[1]) for (const c of bySlot[2]) for (const d of bySlot[3]) {
        const equipment = [...base[mainIndex].equipment];
        equipment[1] = maxChoice(a);
        equipment[2] = maxChoice(b);
        equipment[3] = maxChoice(c);
        equipment[4] = maxChoice(d);
        combos.push({ equipment, trial: base.map((m, i) => (i === mainIndex ? { ...m, equipment } : m)) });
      }
    }
    for (let i = 0; i < combos.length; i += 96) {
      const chunk = combos.slice(i, i + 96);
      const results = await evalMany(chunk.map(c => c.trial));
      for (const [j, result] of results.entries()) {
        if (compare(result, best) > 0) {
          best = result;
          teamBest = chunk[j].trial;
        }
      }
    }
    for (let round = 0; round < 3; round++) {
      let changed = false;
      for (let slot = 0; slot < 5; slot++) {
        // 同一轮同一部位只改这一格，每次试穿都会覆盖上次选择；可整批算完，再按原序取严格更优者。
        const trials = perSlot[slot].map(eq => {
          const equipment = [...teamBest[mainIndex].equipment];
          equipment[slot] = maxChoice(eq);
          return teamBest.map((m, i) => i === mainIndex ? { ...m, equipment } : m);
        });
        const results = await evalMany(trials);
        for (const [i, result] of results.entries()) if (compare(result, best) > 0) {
          best = result;
          teamBest = trials[i];
          changed = true;
        }
      }
      if (!changed) break;
    }
    return teamBest;
  };

  for (let pass = 0; pass < passes; pass++) {
    report(`第 ${pass + 1} 轮 · 主控装备`);
    team[mainIndex] = (await gearSearch(team, beamWidth))[mainIndex];

    // 1.5 主控灵子：与装备分开搜，避免候选维度相乘；每个候选都按当前整队重算。
    if (soulData) {
      report(`第 ${pass + 1} 轮 · 主控灵子`);
      const current = await evalOne(team);
      let bestSoul = team[mainIndex].soul ?? null;
      let bestResult = current;
      const soulOptions = soulOptionsFor(hero);
      const soulResults = await evalMany(
        soulOptions.map((soul) => team.map((x, i) => (i === mainIndex ? { ...x, soul } : x))),
      );
      for (let i = 0; i < soulOptions.length; i++) {
        if (compare(soulResults[i], bestResult) > 0) {
          bestSoul = soulOptions[i];
          bestResult = soulResults[i];
        }
      }
      team[mainIndex] = { ...team[mainIndex], soul: bestSoul };
    }

    if (output && pass === 0) {
      const own = await evalOne(team);
      heroReference = Math.max(1, actionScore(d => computeDamage(d, own.stats.totals, level, targetFor(d.element), own.stats.selfMods).expected));
    }

    // 2. 先在相同槽位条件下同时替换两人，再逐位尝试角色与灵子的联动。
    report(`第 ${pass + 1} 轮 · ${pairs.length} 种队友排列`);
    const member = (slot: number, cand: HeroData, soul: SoulChoice | null) => ({
      ...team[slot], heroId: cand.id, grade: gradeOf(cand.id), equipment: supportEquipment.get(cand.id)!, soul,
    });
    const trials = pairs.map(pair => {
      const trial = [...team];
      slots.forEach((slot, i) => { trial[slot] = member(slot, pair[i], null); });
      return trial;
    });
    if (team.every(m => m.heroId)) trials.unshift([...team]);
    await tryTeams(trials);
    for (const slot of slots) {
      const options: TeamMemberState[][] = [];
      for (const cand of data.heroes) {
        if (team.some((m, i) => i !== slot && m.heroId === cand.id)) continue;
        for (const soul of supportSoulsFor(cand)) {
          const trial = [...team];
          trial[slot] = member(slot, cand, soul);
          options.push(trial);
        }
      }
      await tryTeams(options);
    }

    // 3. 奇波可重复。与空位相比没有提高当前目标，就不推荐。
    report(`第 ${pass + 1} 轮 · 奇波`);
    for (let mi = 0; mi < team.length; mi++) {
      if (!team[mi].heroId) continue;
      const withPet = (pid: string | null) => team.map((x, i) => (i === mi ? { ...x, pet: pid, petBuild: buildFor(mi, pid) } : x));
      // 同时比较六维培养和全队易伤两种分工。不能让先选中的易伤因子锁死后续槽位。
      const trials = [withPet(null)];
      for (const id of petIds) {
        if (signal && performance.now() >= deadline) await yieldToBrowser();
        const trial = withPet(id);
        trials.push(trial);
        const build = trial[mi].petBuild;
        if (!axis || !build?.shiny || !input.petBuildData || !petMap[id] || !petTechniqueDamage(petMap[id]).length) continue;
        const contact = factorVariants(input.petBuildData, id, build).find(b => b.shinyFactor === '533817');
        if (contact) trials.push(trial.map((m, i) => i === mi ? { ...m, petBuild: contact } : m));
      }
      const results = await evalMany(trials);
      let best = 0;
      for (const [k, result] of results.entries()) {
        if (!axis && mi === mainIndex) remember(trials[k], result);
        if (compare(result, results[best]) > 0) best = k;
      }
      team[mi] = trials[best][mi];
    }

    report(`第 ${pass + 1} 轮 · 主控整套 4 件与局部最优`);
    team[mainIndex] = (await exactMainGear(team))[mainIndex];
    if (!axis) remember(team, await evalOne(team));
  }

  const refine = input.refinePets ?? (output ? 8 : 0);
  if (refine > 0) {
    report(`逐只检查主控奇波与装备（${petIds.length} 只）`);
    const petTrials = petIds.map(id => team.map((m, i) => i === mainIndex ? { ...m, pet: id, petBuild: buildFor(i, id) } : m));
    const petResults = await evalMany(petTrials);
    const shortlist: { trial: TeamMemberState[]; result: EvalResult }[] = [];
    for (let k = 0; k < petIds.length; k++) {
      const trial = petTrials[k];
      const result = petResults[k];
      const coarse = await gearSearch(trial, 1);
      const coarseResult = await evalOne(coarse);
      shortlist.push(compare(coarseResult, result) > 0 ? { trial: coarse, result: coarseResult } : { trial, result });
    }
    shortlist.sort((a, b) => compare(b.result, a.result));
    const picked = shortlist.slice(0, refine);
    let best = await evalOne(team);
    for (const [i, { trial, result }] of picked.entries()) {
      report(`奇波与装备联合复搜 ${i + 1}/${picked.length}`);
      // 同一奇波在旧装备上的分数也是有效候选；复搜不能让结果变差。
      const searched = await gearSearch(trial, beamWidth);
      const searchedResult = await evalOne(searched);
      const improved = compare(searchedResult, result) > 0;
      const candidate = improved ? searchedResult : result;
      if (!axis) remember(improved ? searched : trial, candidate);
      if (compare(candidate, best) > 0) {
        best = candidate;
        team[mainIndex] = (improved ? searched : trial)[mainIndex];
      }
    }
  }
  if (axis && team.every(m => m.heroId)) {
    const prior = [...pool.values()].sort((a, b) => compare(b.result, a.result))[0];
    if (prior) prior.team.forEach((member, i) => { team[i] = member; });
    report('联合复核队友套装、灵子与奇波因子');
    // 前 12 个排列及其反向都参加。每组保留原配装，同时用同一主控与同一对辅助奇波重算。
    const seeds = new Map<string, TeamMemberState[][]>();
    const withPets = (base: TeamMemberState[], reference: TeamMemberState[]) => base.map((m, i) => i === mainIndex
      ? reference[i] : { ...m, pet: reference[i].pet, petBuild: reference[i].petBuild });
    for (const seed of [...pairBest.values()].sort((a, b) => compare(b, a)).slice(0, 12)) {
      for (const order of [seed.team, reverseSupports(seed.team, mainIndex)]) {
        const key = order.map(m => m.heroId).join('|');
        const variants = seeds.get(key) ?? [];
        variants.push(order.map((m, i) => i === mainIndex ? team[i] : m), withPets(order, team));
        seeds.set(key, variants);
      }
    }
    const unique = (trials: TeamMemberState[][]) => [...new Map(trials.map(t => [signature(t), t])).values()];
    const finalists = [[...team]];
    for (const [key, variants] of seeds) {
      refinedPairs.add(key);
      let base = (await bestSupportTeam(unique(variants)))!;
      // 在完整支援计划下重新试穿每个同职业及通用灵子，不能沿用别的排列的触发判断。
      if (soulData) for (const slot of slots) {
        const carrier = data.heroes.find(h => h.id === base[slot].heroId)!;
        const trials = supportSoulsFor(carrier).map(soul => base.map((m, i) => i === slot ? { ...m, soul } : m));
        base = (await bestSupportTeam(unique([base, ...trials])))!;
      }
      const trials = [base];
      const [left, right] = slots.map(slot => {
        const carrier = data.heroes.find(h => h.id === base[slot].heroId)!;
        const { sets } = setsFor(carrier);
        // 一侧没有可用套装时，另一侧仍应参加试换。
        return sets.length ? sets : [null];
      });
      for (const a of left) for (const b of right) {
        const trial = [...base];
        [a, b].forEach((set, index) => {
          if (!set) return;
          const slot = slots[index], member = base[slot];
          trial[slot] = { ...member, equipment: [member.equipment[0], ...set] };
        });
        trials.push(trial);
      }
      let best = (await bestSupportTeam(unique(trials)))!;
      // 按支援来源的常驻面板复搜。词条等级跨部位相加，不能只按套装名或装备稀有度比较。
      for (const slot of slots) {
        const source = best[slot];
        if (!sharesPanel(source.heroId, source.grade)) continue;
        const carrier = data.heroes.find(h => h.id === source.heroId)!;
        for (let pos = 0; pos < 5; pos++) {
          const options = slotCandidates(data, carrier, pos + 1, onlyMatched).map(eq => {
            const trial = [...best], equipment = [...best[slot].equipment];
            equipment[pos] = maxChoice(eq);
            trial[slot] = { ...best[slot], equipment };
            return trial;
          });
          best = (await bestSupportTeam(unique([best, ...options])))!;
        }
      }
      finalists.push(best, reverseSupports(best, mainIndex));
    }
    await tryTeams(unique(finalists));
    // 初排只能估计收益。用完整轴逐槽复核，保留原配装，不能因复搜而降分。
    const builds = input.petBuildData;
    if (builds) for (let i = 0; i < team.length; i++) {
      const { pet, petBuild } = team[i];
      if (!pet || !petBuild) continue;
      const improve = async (variants: PetBuild[]) => {
        if (!variants.length) return;
        const trials = [[...team], ...variants.map(build => team.map((m, j) => j === i ? { ...m, petBuild: build } : m))];
        const results = await evalMany(trials);
        let best = 0;
        for (const [k, result] of results.entries()) if (compare(result, results[best]) > 0) best = k;
        if (best) team[i] = trials[best][i];
      };
      await improve(factorVariants(builds, pet, petBuild));
      for (let slot = 0; slot < 7 - Number(petBuild.shiny); slot++) {
        const variants = learnedVariants(builds, pet, team[i].petBuild!, slot);
        learnedTrials += variants.length;
        await improve(variants);
      }
      await improve(factorVariants(builds, pet, team[i].petBuild!));
    }
    if (builds) {
      const transfers = contactTransfers(builds, petMap, team);
      if (transfers.length) {
        const trials = [[...team], ...transfers];
        const results = await evalMany(trials);
        let best = 0;
        for (const [k, result] of results.entries()) if (compare(result, results[best]) > 0) best = k;
        trials[best].forEach((member, i) => { team[i] = member; });
      }
    }
    // 跨槽交换后，易伤可能已从主控转移给队友。所有入围排列再以同一套三只奇波重放，
    // 同时比较完整队友换位，不能把未拿到易伤的分差归因于行动顺序。
    await tryTeams(unique([[...team], reverseSupports(team, mainIndex), ...finalists.map(base => withPets(base, team))]));
  }
  report("汇总");
  team[mainIndex] = (await exactMainGear(team))[mainIndex];
  const last = await evalOne(team);
  if (!axis) remember(team, last);
  else if (team.every(m => m.heroId)) await evalOne(reverseSupports(team, mainIndex));
  // 小池整队补全和原队保底都放在常规搜索之后，不改变原本的搜索路径。
  const joint = axis ? jointPool({ data, hero, mainIndex, level, gradeOf, onlyMatched, pairs, pets: petIds,
    souls: soulOptionsFor(hero), buildFor }) : [];
  if (joint.length) await bestSupportTeam(joint);
  const current = axis && currentCandidate(input, gradeOf, petIds);
  if (current) await evalMany([current, reverseSupports(current, mainIndex)]);
  const ranked = [...pool.values()].sort((a, b) => compare(b.result, a.result));
  let final = ranked[0]?.result ?? last;
  const winner = ranked[0]?.team ?? team;
  // 求解期间只算伤害所需属性；胜出方案再用同一回放构建完整面板、词条和增益列表。
  if (axis && final.support) {
    const full = prepareEval(winner, final.support, true);
    const reference = full.finish(expectedDamageCpu(full.requests));
    if (reference.score !== final.score) throw Error(`首名 CPU 复算不符：${reference.score} / ${final.score}`);
    final = reference;
  }
  const compute: TeamSolveComputeReport = { ...batcher.report(), reason: detected.reason };
  const summary = batcher.summary();
  console.info(`[求解] ${summary}`);
  report(summary);
  const ledger = axis && final.support ? mainFor(axis, final.support).axisResult : undefined;
  return {
    team: winner,
    energy: ledger && energyReport(input, winner, final.support, ledger),
    echo: ledger && echoReport(input, partyPanels(input, winner, final.stats), final.support, ledger),
    stagger: ledger && targetStagger(input, winner, final.support, ledger, battleState.breakable),
    score: final.score,
    heroScore: final.heroScore,
    petScore: final.petScore,
    stats: final.stats,
    mods: final.mods,
    marks: final.marks,
    coverage: final.coverage,
    missingMarks: final.missingMarks, blockedRows: final.blockedRows,
    evaluated,
    compute,
    search: { orderedTeams: pairBest.size, refinedTeams: refinedPairs.size, learnedTrials, jointTrials: joint.length,
      lineups: [...pairBest.values()].sort((a, b) => compare(b, a)).slice(0, SOLUTION_KEEP) },
    solutions: ranked
      .slice(0, SOLUTION_KEEP)
      .map((entry, i) => ({
        rank: i + 1,
        team: entry.team,
        score: entry.result.score,
        heroScore: entry.result.heroScore,
        petScore: entry.result.petScore,
        coverage: entry.result.coverage,
        missingMarks: entry.result.missingMarks, blockedRows: entry.result.blockedRows,
      })),
  };
}
