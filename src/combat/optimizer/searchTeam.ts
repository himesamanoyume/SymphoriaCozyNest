import { compareObjective as compare, orderedPairs, reverseSupports } from './pairs';
import { axisWeights, contactTransfers, factorVariants, learnedVariants, supportSets } from './gearSearch';
import { currentCandidate, matchesProfession, maxChoice, slotCandidates, teamSignatures, validPetBuild } from './candidates';
import { recommendPetBuild } from '../../logic/petRecommend';
import { searchOutfits } from '../../logic/solver';
import { jointPool } from './jointPool';
import { favorabilityOf } from '../rules/favorability';
import { PROFESSION_NAMES, type Equipment, type HeroData, type LoadoutData } from '../../logic/loadout';
import { computeStats, type StatBundle, type StatsResult } from '../../logic/stats';
import { mergeTeamMods, type TeamMods, type TargetProfile } from '../../logic/damage';
import { type LayerInput } from '../../logic/layers';
import type { PetBuild } from '../../logic/petBuild';
import { elementAdvantage } from '../../logic/damage';
import { legacyObjective } from '../legacyObjective';
import { evaluatePetTechnique, petTechniqueDamage } from '../../logic/petOutput';
import { openingBonuses, type PetOpening } from '../rules/petOpening';
import { priorTags, priorWindows } from '../engine/petTags';
import type { AxisEntry, AxisIssue } from '../../logic/axis';
import type { SoulChoice } from '../../logic/soulessence';
import { soulProfessionMatches } from '../../logic/soulessence';
import { DamageBatcher, expectedDamageCpu, type DamageRequest } from '../../logic/damageBatch';
import { settleHits } from '../engine/critical';
import { timelineCache, targetAtHit } from '../engine/timeline';
import { compileAxisEffects, type AxisSource } from '../rules/axisEffects';
import { permanentTeamSoul } from '../rules/gear';
import { equippedSets } from '../rules/equipment';
import { prepareSupportGear, supportGearIds } from '../rules/supportGear';
import { axisFacts, ledgerForPlan, ledgerKey, withReceipts } from '../engine/axisFacts';
import { settlementReports } from '../engine/reports';
import { evaluateAxis } from '../../logic/axis';
import { mainSkillProgram } from '../rules/mainSkills';
import { sharesPanel, usesFormulaBase } from '../rules/support';
import { type SupportPlan } from './supportPlan';
import { BACKEND_LABEL, detectComputeBackend, publishComputeBackend, type ComputeBackendStatus } from '../../logic/computeBackend';
import { elementsFromTags, heroDamageElements } from '../../logic/team';
import type { TeamMemberState, TeamContext, TeamSolveInput, TeamSolveOutput, TeamSolveComputeReport } from '../contracts';
import { collectTeamContext, searchContextCache, supportSetSource, supportSoulSource } from '../engine/teamContext';
import { planSupports } from './planSupports';
import { teamBonds, bondBundle, type PetBond } from '../engine/petBond';
import { petExtraEffects, petSkillEffects } from '../../logic/petEffects';

// 整队求解：主控装备 + 队友角色/装备 + 全部奇波
// 每轮完整枚举队友有序对，随后分阶段优化配装；不保证全部配装的全局最优。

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
    if (!supportGearIds.has(four.id)) continue;
    // 初排只读登记过的团队条款；实际收益由整队重放决定，不从描述推断叠满。
    const program = compileAxisEffects([{ id: four.id, label: four.name, level: four.pieces, text: four.description }]);
    const score = program.bonuses.reduce((sum, b) => !b.recipient ? sum : sum
      + (b.attributes?.['21'] ?? 0) / 25 + (b.overloadDamage ?? 0) * 2 + (b.allElement ?? 0) * 2
      + (b.attributes?.['2229'] ?? 0) / 50 + (b.attributes?.['1001'] ?? 0) / 200, 0);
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

/** 保留多少个候选搭配：池里本来就有几百个完整队伍，多留不增加求解耗时，只占一点内存。 */
export const SOLUTION_KEEP = 50;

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
  finish: (values: number[], offset?: number) => EvalResult;
}

export async function solveTeam(input: TeamSolveInput, signal?: AbortSignal): Promise<TeamSolveOutput> {
  signal?.throwIfAborted();
  // 即使指定 CPU 也保留一次异步边界，允许调用方在创建求值器之前取消。
  const detected: ComputeBackendStatus = await (input.backend === 'cpu'
    ? { backend: 'cpu' as const, reason: '明确指定 CPU', webgpu: '未探测', webgl2: '未探测', fallbacks: [] }
    : detectComputeBackend(undefined, signal));
  signal?.throwIfAborted();
  publishComputeBackend(detected);
  input.onBackend?.(detected);
  signal?.throwIfAborted();
  const batcher = await DamageBatcher.create(detected.backend, {
    backend: input.backend ?? "auto",
    minGpuPanels: input.minGpuPanels,
    calibrate: input.gpuCalibrate, signal,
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
  let lastProgressAt = 0;
  let stageLabel = "准备搜索";
  const emitStage = (message: string) => {
    stageLabel = message;
    report(`${message} · 已评估 ${evaluated.toLocaleString("zh-CN")} 个配装组合`);
  };
  const reportProgress = () => {
    if (evaluated - lastProgressAt < 24) return;
    lastProgressAt = evaluated;
    report(`${stageLabel} · 已评估 ${evaluated.toLocaleString("zh-CN")} 个配装组合`);
  };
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
  const supportSlots = [0, 1, 2].filter(i => i !== mainIndex);
  const lockTeammateAt = (slot: number) => input.locks?.teammates?.[slot] ?? null;
  const lockPetAt = (slot: number) => input.locks?.pets?.[slot] ?? null;
  const locksSatisfied = (members: TeamMemberState[]) => members.length === 3 && members.every((member, index) => {
    if (!member.heroId) return false;
    if (index === mainIndex) {
      if (member.heroId !== hero.id) return false;
    } else {
      const lockedHero = lockTeammateAt(index);
      if (lockedHero && member.heroId !== lockedHero) return false;
    }
    const lockedPet = lockPetAt(index);
    return !lockedPet || member.pet === lockedPet;
  });
  const reverseWithLocks = (members: TeamMemberState[]) => {
    const reversed = reverseSupports(members, mainIndex);
    return locksSatisfied(reversed) ? reversed : undefined;
  };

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
  const axis = input.axis?.length ? input.axis : null;
  const battleState: LayerInput = { broken: target.broken === true && target.canBreak !== false, breakable: target.canBreak, ...input.battleStates };
  const mainLayers: LayerInput = axisFacts(axis ?? []);
  const prepareMain = (entries: AxisEntry[], support: SupportPlan) => {
    const axisResult = ledgerForPlan(entries, hero.id, gradeOf(hero.id), support);
    const facts = withReceipts(mainLayers, axisResult);
    return { axisResult, facts };
  };
  const targetCache = new Map<string, TargetProfile>();
  const targetFor = (element: string) => {
    const elements = axis ? input.axisEnemyElements : input.output?.actions.length ? input.output.enemyElements : undefined;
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
        { elements: elementsFromTags(heroSkills[hero.id]?.tags), isPartner }, undefined, false, weights, input.preparation?.petFacts?.[id]);
      suggested.set(key, build);
    }
    return build;
  };

  // 保留多个不同搭配：按「角色 / 定弦 / 奇波 / 灵子 / 装备」签名去重。
  type Candidate = { team: TeamMemberState[]; result: EvalResult };
  const pool = new Map<string, Candidate>();
  const cards = new Map<string, Candidate>();
  // 同名奇波可能有多个 ID（如菜鸡）。仍按各自 ID 完整求值，仅在推荐卡片上合并。
  const cardKey = (members: TeamMemberState[]) => members.map(m => `${m.heroId}:${m.pet ? petMap[m.pet]?.name ?? m.pet : ''}`).join('|');
  const byResult = (a: Candidate, b: Candidate) => compare(b.result, a.result);
  // 两个榜各自维护分数线。配装榜可能已被同分因子占满，不能用它截断页面推荐。
  const keepBest = (board: Map<string, Candidate>, keyOf: (team: TeamMemberState[]) => string) => {
    let cutoff: EvalResult | undefined;
    return (members: TeamMemberState[], result: EvalResult) => {
      if (cutoff && compare(result, cutoff) <= 0) return;
      const key = keyOf(members);
      const prev = board.get(key);
      if (prev && compare(result, prev.result) <= 0) return;
      board.set(key, { team: [...members], result });
      if (board.size >= SOLUTION_KEEP * 2) {
        const ordered = [...board.entries()].sort((a, b) => byResult(a[1], b[1]));
        cutoff = ordered[SOLUTION_KEEP - 1][1].result;
        for (const [drop] of ordered.slice(SOLUTION_KEEP)) board.delete(drop);
      }
    };
  };
  // 与配装榜分开保留每个有序队伍的最好记录。只存方案及分数，复搜时重算库存与状态。
  const pairBest = new Map<string, { team: TeamMemberState[]; score: number; coverage: number; blockedRows: AxisIssue[] }>();
  const refinedPairs = new Set<string>();
  let learnedTrials = 0;
  const signature = teamSignatures();
  const rememberBuild = keepBest(pool, signature);
  const rememberCard = keepBest(cards, cardKey);
  const remember = (members: TeamMemberState[], result: EvalResult) => {
    if (!members.every((m) => m.heroId) || !locksSatisfied(members)) return;
    const lineup = members.map(m => m.heroId).join('|');
    const prior = pairBest.get(lineup);
    if (!prior || compare(result, prior) > 0) {
      pairBest.set(lineup, { team: [...members], score: result.score, coverage: result.coverage, blockedRows: result.blockedRows });
    }
    rememberBuild(members, result);
    if (axis) rememberCard(members, result);
  };
  const techniqueScore = (id: string, build: PetBuild | undefined, opening?: PetOpening) => {
    if (!input.petBuildData) return 0;
    const key = `${id}:${JSON.stringify([build, opening])}`;
    const known = petScores.get(key);
    if (known !== undefined) return known;
    const score = evaluatePetTechnique(input.petBuildData, id, petMap[id], build, targetFor, opening).total;
    // 换装后继承数值会改变，不能无限保留包含整套培养与减益的序列化键。
    if (petScores.size >= 4096) petScores.clear();
    petScores.set(key, score);
    return score;
  };
  const basePetIds = Object.keys(petMap).filter((id) => {
    const profile = input.petBuildData?.pets[id];
    if (profile?.stageId !== undefined) return profile.stageId === 3 || profile.stageId === 4;
    const stage = profile?.stage;
    return !stage || stage === "成熟期" || stage === "超限体";
  });
  const lockedPetIds = [0, 1, 2].map(lockPetAt).filter((id): id is string => !!id && !!petMap[id]);
  const petIds = [...new Set([...basePetIds, ...lockedPetIds])];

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
  // 奇波按携带者三维缩放的团队效果会让队友装备、异职业灵子也参与竞争。
  const scaledPets = new Set(petIds.filter(id => {
    const traits = input.petBuildData?.pets[id]?.traits ?? [];
    const sources = [...petMap[id].skills.filter(s => s.category === '特技'), ...traits];
    return sources.some(s => (petSkillEffects.get(s.id) ?? petExtraEffects.get(s.id))?.effects.some(e =>
      (e.target.scope === 'party' || e.target.scope === 'enemy') && 'amount' in e && typeof e.amount !== 'number'
      && e.amount.scale.basis === 'sourceTotal' && ['1', '3', '5'].includes(e.amount.scale.attribute)));
  }));
  const supportSoulsFor = (h: HeroData, pet: string | null): (SoulChoice | null)[] => {
    if (!soulData) return [null];
    // 卡塔露离场加攻和枫糖二定弦读取常驻面板，异职业灵子仍有数值收益。
    const shared = axis && (sharesPanel(h.id, gradeOf(h.id)) || (pet && scaledPets.has(pet)));
    const choices = soulOptionsFor(h).filter(c => shared || soulProfessionMatches(soulData.items[c.id], PROF[h.profession]));
    return [...choices, null];
  };
  const legacy = axis ? undefined : legacyObjective(input, targetFor, petIds, buildFor, techniqueScore);

  // 一个求解任务内输出轴不变，按开场库存复用消费结果，不为每套装备分配完整账本。
  const resourcePlans = new Map<string, ReturnType<typeof prepareMain>>();
  const preparedPlans = new WeakMap<SupportPlan, ReturnType<typeof prepareMain>>();
  const mainFor = (entries: AxisEntry[], support: SupportPlan) => {
    const prepared = preparedPlans.get(support);
    if (prepared) return prepared;
    const key = ledgerKey(hero.id, support);
    let result = resourcePlans.get(key);
    if (!result) {
      result = prepareMain(entries, support);
      if (resourcePlans.size >= 96) resourcePlans.clear();
      resourcePlans.set(key, result);
    }
    preparedPlans.set(support,result);
    return result;
  };
  const programs=new Map<string,{skills:ReturnType<typeof mainSkillProgram>;timeline:ReturnType<typeof timelineCache>}>();
  function scoringProgram(stats:StatsResult,petCast:boolean) {
    const base=stats.formulaBase;
    const scale=hero.id==='199008'&&gradeOf(hero.id)>=2?base?.[1]:usesFormulaBase(hero.id)?base?.[hero.id==='101014'?229:5]:undefined;
    const key=`${+petCast}:${scale}`;
    let program=programs.get(key);
    if(!program) {
      const skills=mainSkillProgram(hero,level,gradeOf(hero.id),heroSkills[hero.id]?.skills??[],input.skillSelections?.[hero.id],base);
      program={skills,timeline:timelineCache({...battleState,skills,petCast},true)};
      if(programs.size>=8)programs.delete(programs.keys().next().value!);
      programs.set(key,program);
    }
    return program;
  }
  /** CPU 侧准备：队伍增益 + 面板 + 本候选需要求值的伤害段（顺序即批内偏移）。 */
  const supportFor = planSupports(axis ?? [], mainIndex, heroSkills, petMap, input.petBuildData, input.skillSelections, input.preparation, input);
  // 主控装备和灵子由每个候选自己的面板及事件程序处理，不再参与支援效果预览。
  const mainElements = heroDamageElements(heroSkills[hero.id]);
  const damageElements = new Map([[hero.id, mainElements]]);
  // 轴首读取携带者牵绊、主控灵子、先手效果与特技实付，不读取后续支援动作。
  const openingScores = new Map<string, number>();
  const bondCache = new WeakMap<TeamMemberState, PetBond>();
  // 逐只奇波复搜会反复构造同一套主控装备。仅在本轮按完整五槽和灵子复用牵绊，
  // 培养与队友面板不参与角色向奇波的继承。不同牵绊等级仍要单独计算。
  const outfitBonds = new Map<string, PetBond>();
  // 每个库存分支只保留最近一份基础上下文和试穿结果，生命周期随 planSupports 的整组淘汰。
  // 不按单个分支清空固定大小的表，否则 828 条分支换一件灵子就会从头重读全部技能。
  const contextCache = new WeakMap<SupportPlan, { key: string; gearKey: string; ctx: TeamContext }>();
  const cache = searchContextCache();
  const { refId } = cache;
  // 正式轴的团队装备只通过事件影响主控。读取来源面板的交接仍按完整成员隔离。
  const sourceCache = team.map(() => new WeakMap<TeamMemberState, { key: string; gearKey: string; gear: AxisSource[] }>());
  const supportSource = (m: TeamMemberState, slot: number,bond?:PetBond) => {
    const hit = sourceCache[slot].get(m);
    if (hit) return hit;
    const gear: AxisSource[] = [];
    const separate = !sharesPanel(m.heroId, m.grade);
    for (const { set, count } of equippedSets(data, m)) for (const eff of set.effects) {
      if (count >= eff.pieces && supportGearIds.has(eff.id)) gear.push(supportSetSource(slot, set.name, eff));
    }
    const item = m.soul && soulData?.items[m.soul.id];
    if (m.soul && item?.skill && supportGearIds.has(item.skill.id)
      && soulProfessionMatches(item, PROF[data.heroes.find(h => h.id === m.heroId)?.profession ?? ''])) {
      gear.push(supportSoulSource(slot, item, m.soul.star));
    }
    const permanent = item?.skill && m.soul && permanentTeamSoul(item.skill, m.soul.star);
    let key = separate && !permanent ? `${m.level}:${refId(m.petBuild)}` : `member:${refId(m)}`;
    if(!permanent&&usesFormulaBase(m.heroId)) {
      const h=data.heroes.find(h=>h.id===m.heroId)!;
      const carrier=cache.carriers.get(m)??computeStats(data,h,{...m,favorability:favorabilityOf(h,input.favorability)},
        bond?[bondBundle(bond)]:[],input.soulData,heroDamageElements(heroSkills[m.heroId]),{eventAxis:true});
      cache.carriers.set(m,carrier);
      key=`${m.level}:${refId(m.petBuild)}:base:${carrier.formulaBase![m.heroId==='101014'?229:5]}`;
    }
    const source = { key, gear, gearKey: gear.map(s => `${s.id}:${s.level}`).join(',') };
    sourceCache[slot].set(m, source);
    return source;
  };
  // 单次试穿的继承值不随准备分支变化。特技始终使用完整三维，团队固定牵绊按档位区分。
  const candidateInputs = (t: TeamMemberState[], full: boolean) => {
    const m = t[mainIndex];
    const outfit = m.equipment.map(e=>e?`${e.id}:${e.level}:${e.star}:${e.quality}`:'-').join(',');
    const buildKey = `${m.level}:${m.grade}:${refId(m.soul)}:${outfit}`;
    const inheritKey = !full && m.pet && input.petBuildData?.pets[m.pet] && petMap[m.pet]
      ? `${buildKey}:${input.preparation?.petFacts?.[m.pet]?.bondLevel??10}` : undefined;
    if(inheritKey && !bondCache.has(m)) {
      const cached=outfitBonds.get(inheritKey);
      if(cached)bondCache.set(m,cached);
    }
    const bonds = teamBonds(input, t, full ? undefined : bondCache, damageElements);
    const bond=bonds[mainIndex];
    if(inheritKey && bond && !outfitBonds.has(inheritKey)) {
      if(outfitBonds.size>=4096)outfitBonds.clear();
      outfitBonds.set(inheritKey,bond);
    }
    const inherited = bonds.map(b => b ? `${b.level}:${b.pet[1]},${b.pet[3]},${b.pet[5]}` : '-');
    const bondKey = inherited.join('|');
    const setup = t.map(x => x.heroId ? `${x.pet}:${refId(x.petBuild)}` : '-').join('|');
    const contextBonds = bonds.map((b,i) => b && !scaledPets.has(t[i].pet!) ? `lv${b.level}` : inherited[i]).join('|');
    const left = supportSource(t[slots[0]], slots[0],bonds[slots[0]]), right = supportSource(t[slots[1]], slots[1],bonds[slots[1]]);
    const key = `${refId(m.petBuild)}:${refId(m.soul)}|${left.key}|${right.key}|${contextBonds}`;
    const gearKey = `${left.gearKey}|${right.gearKey}`;
    return { bonds, bondKey, setup, left, right, key, gearKey, buildKey };
  };
  const contextFor = (t: TeamMemberState[], inputs: ReturnType<typeof candidateInputs>, support?: SupportPlan, full = false) => {
    const { bonds, bondKey, left, right, key, gearKey } = inputs;
    const main = axis && support ? mainFor(axis, support) : undefined;
    const facts = main?.facts ?? mainLayers;
    const collect = () => collectTeamContext(data, t, petMap, heroSkills, mainIndex, input.petBuildData, input.soulData,
      input.skillSelections, facts, battleState, support, damageElements, full ? undefined : cache, input.preparation?.petFacts, input.favorability, bonds);
    if (!support || full) return { main, facts, ctx: collect(), bonds, bondKey };
    const known = contextCache.get(support);
    if (known?.key === key && known.gearKey === gearKey) return { main, facts, ctx: known.ctx, bonds, bondKey };
    let ctx: TeamContext;
    if (known?.key === key && support.steps && !facts.timedAxis && !facts.shieldEvents) {
      const sources: AxisSource[][] = [[], [], []];
      sources[slots[0]] = left.gear;
      sources[slots[1]] = right.gear;
      ctx = { ...known.ctx, preparedGear: prepareSupportGear(support, cache.casts.get(support)!, sources, cache.compile) };
    } else ctx = collect();
    contextCache.set(support, { key, gearKey, ctx });
    return { main, facts, ctx, bonds, bondKey };
  };
  // 资源分支不同不等于常驻面板不同。只在本次求解内共享相同主控配装、行动事实和有序属性包。
  // 装备事件仍按各自准备状态和库存重放，不能用常驻面板代替完整时间线输入。
  const statCache = new Map<string, StatsResult>();
  const panelKeys = new WeakMap<StatBundle[], number>();
  // 长字符串只在首次遇到交接状态时比较；编号不重复使用，清表后只会少命中。
  let nextInput=0;
  const inputIds=new Map<string,number>();
  const inputId=(text:string)=>{
    const known=inputIds.get(text);
    if(known!==undefined)return known;
    if(inputIds.size>=8192)inputIds.clear();
    inputIds.set(text,++nextInput);
    return nextInput;
  };
  const gearIds=new WeakMap<object,number>();
  function gearId(gear:StatsResult['preparedGear']) {
    if(!gear)return 0;
    const known=gearIds.get(gear);
    if(known!==undefined)return known;
    const id=inputId(gear.key);
    gearIds.set(gear,id);
    return id;
  }
  // 同一求解内，仅合并已完全相同的主控数值输入。队友支援账、奇波特技和排名仍逐候选保留。
  const heroScores = new Map<string, number>();
  let reused = 0;
  const modKeys = new WeakMap<TeamMods, string>();
  function modKey(mods: TeamMods) {
    let key = modKeys.get(mods);
    if (key === undefined) {
      key = JSON.stringify(mods);
      modKeys.set(mods, key);
    }
    return key;
  }
  interface SharedScore { total?: number }
  // 同一组支援路线反复换主控装备时，预先标出完全同分的分支。只共享数值计算，
  // 保留第一条的原始付款、回放顺序和评估计数；继承属性、技能时钟或套装变化即重建。
  const equivalentPlans = new WeakMap<SupportPlan[], { key:string; plans?:SupportPlan[] }>();
  function distinctPlans(t:TeamMemberState[], inputs:ReturnType<typeof candidateInputs>, plans:SupportPlan[]) {
    if(plans.length<2)return plans;
    const key=`${inputs.key}|${inputs.gearKey}`;
    const known=equivalentPlans.get(plans);
    if(known?.key!==key) {
      equivalentPlans.set(plans,{key});
      return plans;
    }
    if(known.plans)return known.plans;
    const seen=new Set<string>();
    const distinct=plans.filter(plan=>{
      const {main,ctx}=contextFor(t,inputs,plan);
      const gear=ctx.preparedGear;
      const score=JSON.stringify([refId(main!.axisResult),ctx.bundles.map(b=>[b.attributes,!!b.permanentBond]),ctx.mods,
        gear?.shared?.id,gear?.shared?.level,gear?.key,plan.petPaid,plan.petPrior,plan.petSupply,ctx.priorDebuffs]);
      if(seen.has(score))return false;
      seen.add(score);
      return true;
    });
    equivalentPlans.set(plans,{key,plans:distinct});
    return distinct;
  }
  const prepareEval = (t: TeamMemberState[], support?: SupportPlan, full = false, pending?: Map<string, SharedScore>, inputs = candidateInputs(t,full)): EvalPlan => {
    const context = contextFor(t, inputs, support, full);
    const m = t[mainIndex];
    const { main, facts, ctx } = context;
    let key = '';
    if (axis && !full) {
      let panel = panelKeys.get(ctx.bundles);
      if (!panel) {
        panel = inputId(JSON.stringify([facts.healthEvents,facts.highHp,ctx.bundles.map(b => [b.attributes,!!b.permanentBond])]));
        panelKeys.set(ctx.bundles, panel);
      }
      const shared = ctx.preparedGear?.shared;
      key = `${inputs.buildKey}:${shared?.id}:${shared?.level}:${panel}`;
    }
    let stats = statCache.get(key);
    if (!stats) {
      stats = computeStats(data, hero, { level: m.level, favorability: favorabilityOf(hero, input.favorability), grade: m.grade, equipment: m.equipment, soul: m.soul },
        ctx.bundles, input.soulData, mainElements,
        { ...facts, ...battleState, eventAxis: !!axis }, ctx.preparedGear, !!axis && !full);
      if (statCache.size >= 256) statCache.clear();
      if (key) statCache.set(key, stats);
    } else if (stats.preparedGear !== ctx.preparedGear) stats = { ...stats, preparedGear: ctx.preparedGear };
    const mods = axis && !full && !Object.keys(stats.selfMods).length ? ctx.mods : mergeTeamMods(ctx.mods, stats.selfMods);
    const requests: DamageRequest[] = [];

    // 1. 输出轴：每段一次伤害，轴内记账仍在 JS（按批内顺序取回期望伤害）。
    if (main) {
      const { axisResult } = main;
      let petDamage = 0;
      if (m.pet) {
        const { setup } = inputs;
        const openingKey = `${setup}:${t.map(x=>refId(x.soul)).join(',')}:${support?.petPaid?.skill ?? ''}:${context.bondKey}`;
        const known = full ? undefined : openingScores.get(openingKey);
        petDamage = known ?? techniqueScore(m.pet, m.petBuild,
          { ...openingBonuses(t, mainIndex, input.petBuildData, input.soulData), inherited: context.bonds[mainIndex]?.pet,
            facts: input.preparation?.petFacts?.[m.pet],tags:priorTags(input,t,context.bonds,targetFor,support),priorWindows:priorWindows(input,t,context.bonds),
            payment: support?.petPaid, prior: support?.petPrior, supply: support?.petSupply, debuffs: ctx.priorDebuffs });
        if (known === undefined) {
          if (openingScores.size >= 8192) openingScores.clear();
          openingScores.set(openingKey, petDamage);
        }
      }
      // totals 唯一标识同一份常驻面板及其装备规则。交接、账本或敌方乘区不同都须重新计算。
      const scoreKey = full ? undefined : `${refId(stats.totals)}:${refId(axisResult)}:${+!!m.pet}:${m.level}:${modKey(mods)}:${gearId(stats.preparedGear)}`;
      const result = (total: number): EvalResult => ({ stats, mods, marks: ctx.marks, support,
        coverage: axisResult.coverage, missingMarks: axisResult.missing, blockedRows: axisResult.blockedRows,
        heroScore: total, petScore: petDamage, score: total + petDamage });
      const known = scoreKey ? heroScores.get(scoreKey) : undefined;
      const shared = scoreKey ? pending?.get(scoreKey) : undefined;
      if (known !== undefined || shared) {
        reused++;
        // 同一批中，首个相同输入总是先结算。共享数值，不共享任何队伍、付款或奇波记录。
        return { requests, finish: () => {
          const total = known ?? shared?.total;
          if (total === undefined) throw Error('共享伤害分支未按提交顺序结算');
          return result(total);
        } };
      }
      const slot: SharedScore = {};
      if (scoreKey) pending?.set(scoreKey, slot);
      const timeline = scoringProgram(stats,!!m.pet).timeline(axisResult, stats, mods);
      for (const group of timeline.rows) for (const { component, snapshot } of group) {
        requests.push({ component, panel: snapshot.panel, heroLevel: m.level,
          target: targetAtHit(targetFor(component.element), snapshot), mods: snapshot.mods });
      }
      return {
        requests,
        finish: (values, offset = 0) => {
          let total = 0, index = offset;
          for (const [i, group] of timeline.rows.entries()) {
            total += settleHits(group,values,index) * axisResult.rows[i].targets;
            index+=group.length;
          }
          if (scoreKey) {
            if (heroScores.size >= 4096) heroScores.clear();
            slot.total = total;
            heroScores.set(scoreKey, total);
          }
          return result(total);
        },
      };
    }

    if (!legacy) throw Error('输出轴缺少支援准备分支');
    return legacy.prepare(m, stats, mods, ctx.marks, context.bonds[mainIndex]?.pet);
  };

  // 短轴不为凑 GPU 批量囤积大量候选；长轴合并到约 60K，摊平 GPU 读回固定开销，仍按原顺序归并。
  const wide = !!axis && axis.length >= 8 && batcher.usesGpu;
  const trialLimit = wide ? 1280 : 96;
  /** 一批候选：CPU 准备 → 一次批量伤害求值 → 逐个收尾 */
  const evalMany = async (trials: TeamMemberState[][], complete = true): Promise<EvalResult[]> => {
    // 一条轴可能因支援消费、逐击变化和暴击分支展开成几千个请求。按实际请求分批，
    // 同一候选跨批时仍保留此前最优分支，按原始枚举顺序处理同分。
    const results: EvalResult[] = new Array(trials.length);
    const pending = new Map<string, SharedScore>();
    const wideBatch = wide && batcher.usesGpu;
    const planLimit = wideBatch ? trialLimit : 96;
    const panelLimit = wideBatch ? 60000 : 3072;
    type Batch = { plans: { index: number; plan: EvalPlan }[]; requests: DamageRequest[] };
    let batch: Batch = { plans: [], requests: [] };
    const settle = async ({ plans, requests }: Batch) => {
      const values = requests.length ? await batcher.evaluate(requests) : [];
      signal?.throwIfAborted();
      let offset = 0;
      for (const { index, plan } of plans) {
        const result = plan.finish(values, offset);
        if (!results[index] || compare(result, results[index]) > 0) results[index] = result;
        offset += plan.requests.length;
        evaluated++;
      }
      reportProgress();
    };
    // Worker 内最多一批在途：显卡读回时准备下一批；主线程回退仍逐批等待，以便及时取消。
    let flight: Promise<void> | undefined;
    try {
      for (const [index, trial] of trials.entries()) {
        const inputs = candidateInputs(trial,false);
        const plans=axis ? supportFor(trial) : undefined;
        const selected=plans ? distinctPlans(trial,inputs,plans) : [undefined];
        if(plans) {
          reused+=plans.length-selected.length;
          evaluated+=plans.length-selected.length;
        }
        for (const support of selected) {
          if (signal && performance.now() >= deadline) await yieldToBrowser();
          const plan = prepareEval(trial, support, false, pending, inputs);
          batch.plans.push({ index, plan });
          for (const request of plan.requests) batch.requests.push(request);
          if (batch.plans.length < planLimit && batch.requests.length < panelLimit) continue;
          if (flight) await flight;
          pending.clear();
          if (!signal && batcher.canOverlap(batch.requests.length)) {
            flight = settle(batch);
            batch = { plans: [], requests: [] };
          } else {
            flight = undefined;
            await settle(batch);
            batch.requests.length = batch.plans.length = 0;
          }
        }
      }
    } finally {
      if (flight) await flight;
    }
    if (batch.plans.length) await settle(batch);
    // 每套完整配装只用其最优资源分支入榜。旧综合基准在首轮中途才确定归一化分母，不能混入早期结果。
    if (axis && complete) results.forEach((result, index) => remember(trials[index], result));
    return results;
  };

  const evalOne = async (t: TeamMemberState[]): Promise<EvalResult> => (await evalMany([t]))[0];

  const slots = supportSlots;
  const pairs = orderedPairs(data.heroes, hero.id).filter(([first, second]) => {
    const picks = [first, second];
    return slots.every((slot, index) => {
      const lockedHero = lockTeammateAt(slot);
      return !lockedHero || picks[index].id === lockedHero;
    });
  });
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
  const memberForSlot = (slot: number, cand: HeroData, soul: SoulChoice | null) => {
    const lockedPet = lockPetAt(slot);
    const pet = lockedPet ?? team[slot].pet;
    return {
      ...team[slot], heroId: cand.id, grade: gradeOf(cand.id),
      equipment: supportEquipment.get(cand.id) ?? team[slot].equipment, soul,
      pet, petBuild: pet ? buildFor(slot, pet) : undefined,
    };
  };
  // 锁定角色或奇波在首轮装备搜索前就进入初始队伍，后续每个候选都在此约束下产生。
  for (const slot of slots) {
    const lockedHero = lockTeammateAt(slot);
    const cand = lockedHero ? data.heroes.find(h => h.id === lockedHero) : undefined;
    if (!cand) continue;
    team[slot] = {
      ...emptyMember(cand.id),
      equipment: supportEquipment.get(cand.id) ?? supportEquipment.get(data.heroes[0]?.id) ?? emptyMember("").equipment,
      pet: lockPetAt(slot), petBuild: lockPetAt(slot) ? buildFor(slot, lockPetAt(slot)) : undefined,
    };
  }
  for (const slot of [mainIndex, ...slots]) {
    const lockedPet = lockPetAt(slot);
    if (!lockedPet || !team[slot].heroId) continue;
    team[slot] = { ...team[slot], pet: lockedPet, petBuild: buildFor(slot, lockedPet) };
  }
  const bestSupportTeam = async (trials: TeamMemberState[][]) => {
    let best: { team: TeamMemberState[]; result: EvalResult } | undefined;
    const validTrials = trials.filter(locksSatisfied);
    for (let i = 0; i < validTrials.length; i += trialLimit) {
      const chunk = validTrials.slice(i, i + trialLimit);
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
    const best = await searchOutfits(perSlot, width, (outfits, complete) => evalMany(outfits.map(trial), complete), trialLimit);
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
    for (let i = 0; i < combos.length; i += trialLimit) {
      const chunk = combos.slice(i, i + trialLimit);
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
    emitStage(`第 ${pass + 1} 轮 · 主控装备`);
    team[mainIndex] = (await gearSearch(team, beamWidth))[mainIndex];

    // 1.5 主控灵子：与装备分开搜，避免候选维度相乘；每个候选都按当前整队重算。
    if (soulData) {
      emitStage(`第 ${pass + 1} 轮 · 主控灵子`);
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

    if (pass === 0 && legacy?.calibrate) legacy.calibrate((await evalOne(team)).stats);

    // 2. 先在相同槽位条件下同时替换两人，再逐位尝试角色与灵子的联动。
    emitStage(`第 ${pass + 1} 轮 · ${pairs.length} 种队友排列`);
    const trials = pairs.map(pair => {
      const trial = [...team];
      slots.forEach((slot, i) => { trial[slot] = memberForSlot(slot, pair[i], null); });
      return trial;
    });
    if (team.every(m => m.heroId) && locksSatisfied(team)) trials.unshift([...team]);
    await tryTeams(trials);
    for (const slot of slots) {
      const options: TeamMemberState[][] = [];
      const lockedHero = lockTeammateAt(slot);
      for (const cand of data.heroes) {
        if (lockedHero && cand.id !== lockedHero) continue;
        if (team.some((m, i) => i !== slot && m.heroId === cand.id)) continue;
        for (const soul of supportSoulsFor(cand, team[slot].pet)) {
          const trial = [...team];
          trial[slot] = memberForSlot(slot, cand, soul);
          options.push(trial);
        }
      }
      await tryTeams(options);
    }

    // 3. 奇波可重复。与空位相比没有提高当前目标，就不推荐。
    emitStage(`第 ${pass + 1} 轮 · 奇波`);
    for (let mi = 0; mi < team.length; mi++) {
      if (!team[mi].heroId) continue;
      const withPet = (pid: string | null) => team.map((x, i) => (i === mi ? { ...x, pet: pid, petBuild: buildFor(mi, pid) } : x));
      // 同时比较六维培养和全队易伤两种分工。不能让先选中的易伤因子锁死后续槽位。
      const lockedPet = lockPetAt(mi);
      const trials = lockedPet ? [] : [withPet(null)];
      for (const id of lockedPet ? [lockedPet] : petIds) {
        if (signal && performance.now() >= deadline) await yieldToBrowser();
        const trial = withPet(id);
        trials.push(trial);
        const build = trial[mi].petBuild;
        if (!axis || !build?.shiny || !input.petBuildData || !petMap[id]) continue;
        const facts = input.preparation?.petFacts?.[id];
        const contact = petTechniqueDamage(petMap[id], facts).length > 0;
        if (!contact && !facts?.randomDebuff) continue;
        for (const variant of factorVariants(input.petBuildData, id, build)) {
          if (!(contact && variant.shinyFactor === '533817') && !(facts?.randomDebuff && variant.shinyFactor === '533802')) continue;
          trials.push(trial.map((m, i) => i === mi ? { ...m, petBuild: variant } : m));
        }
      }
      const results = await evalMany(trials);
      let best = 0;
      for (const [k, result] of results.entries()) {
        if (!axis && mi === mainIndex) remember(trials[k], result);
        if (compare(result, results[best]) > 0) best = k;
      }
      team[mi] = trials[best][mi];
    }

    emitStage(`第 ${pass + 1} 轮 · 主控整套 4 件与局部最优`);
    team[mainIndex] = (await exactMainGear(team))[mainIndex];
    if (!axis) remember(team, await evalOne(team));
  }

  const refine = input.refinePets ?? legacy?.refine ?? 0;
  if (refine > 0) {
    emitStage(`逐只检查主控奇波与装备（${petIds.length} 只）`);
    const lockedMainPet = lockPetAt(mainIndex);
    const refinePets = lockedMainPet ? [lockedMainPet] : petIds;
    const petTrials = refinePets.map(id => team.map((m, i) => i === mainIndex ? { ...m, pet: id, petBuild: buildFor(i, id) } : m));
    const petResults = await evalMany(petTrials);
    const shortlist: { trial: TeamMemberState[]; result: EvalResult }[] = [];
    for (let k = 0; k < refinePets.length; k++) {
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
      emitStage(`奇波与装备联合复搜 ${i + 1}/${picked.length}`);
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
    emitStage('联合复核队友套装、灵子与奇波因子');
    // 前 12 个排列及其反向都参加。每组保留原配装，同时用同一主控与同一对辅助奇波重算。
    const seeds = new Map<string, TeamMemberState[][]>();
    const withPets = (base: TeamMemberState[], reference: TeamMemberState[]) => base.map((m, i) => i === mainIndex
      ? reference[i] : { ...m, pet: reference[i].pet, petBuild: reference[i].petBuild });
    for (const seed of [...pairBest.values()].sort((a, b) => compare(b, a)).slice(0, 12)) {
      const reversedSeed = reverseWithLocks(seed.team);
      for (const order of reversedSeed ? [seed.team, reversedSeed] : [seed.team]) {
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
        const trials = supportSoulsFor(carrier, base[slot].pet).map(soul => base.map((m, i) => i === slot ? { ...m, soul } : m));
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
        if (!sharesPanel(source.heroId, source.grade) && !(source.pet && scaledPets.has(source.pet))) continue;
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
      finalists.push(best);
      const reversedBest = reverseWithLocks(best);
      if (reversedBest) finalists.push(reversedBest);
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
      const transfers = contactTransfers(builds, petMap, team, input.preparation?.petFacts);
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
    const reversedTeam = reverseWithLocks(team);
    await tryTeams(unique([[...team], ...(reversedTeam ? [reversedTeam] : []), ...finalists.map(base => withPets(base, team))]));
  }
  emitStage("汇总");
  team[mainIndex] = (await exactMainGear(team))[mainIndex];
  const last = await evalOne(team);
  if (!axis) remember(team, last);
  else if (team.every(m => m.heroId)) {
    const reversed = reverseWithLocks(team);
    if (reversed) await evalOne(reversed);
  }
  // 小池整队补全和原队保底都放在常规搜索之后，不改变原本的搜索路径。
  const joint = axis ? jointPool({ data, hero, mainIndex, level, gradeOf, onlyMatched, pairs, pets: petIds,
    petsForSlot: slot => lockPetAt(slot) ? [lockPetAt(slot)] : [null, ...petIds],
    souls: soulOptionsFor(hero), buildFor }) : [];
  if (joint.length) await bestSupportTeam(joint);
  const current = axis && currentCandidate(input, gradeOf, petIds);
  if (current && locksSatisfied(current)) {
    await evalMany([current]);
    const reversedCurrent = reverseWithLocks(current);
    if (reversedCurrent) await evalMany([reversedCurrent]);
  }
  const ranked = [...pool.values()].sort(byResult);
  // 组合可能先以低分入榜、后被更优配装更新。同分时以实际胜出者为首，不能由 Map 插入顺序决定首卡。
  if (axis && ranked.length) cards.set(cardKey(ranked[0].team), ranked[0]);
  const recommended = [...cards.values()].sort((a, b) => byResult(a, b)
    || Number(b === ranked[0]) - Number(a === ranked[0]));
  const toSolutions = (rows: Candidate[]) => rows.slice(0, SOLUTION_KEEP).map(({ team, result }, i) => ({
    rank: i + 1, team, score: result.score, heroScore: result.heroScore, petScore: result.petScore,
    coverage: result.coverage, missingMarks: result.missingMarks, blockedRows: result.blockedRows,
  }));
  let final = ranked[0]?.result ?? last;
  const winner = ranked[0]?.team ?? team;
  // 求解期间只算伤害所需属性；胜出方案再用同一回放构建完整面板、词条和增益列表。
  if (axis && final.support) {
    const full = prepareEval(winner, final.support, true);
    const reference = full.finish(expectedDamageCpu(full.requests));
    if (reference.score !== final.score) throw Error(`首名 CPU 复算不符：${reference.score} / ${final.score}`);
    final = reference;
  }
  const summary = batcher.summary();
  const compute: TeamSolveComputeReport = { ...batcher.report(), reused, reason: summary };
  let reports: ReturnType<typeof settlementReports> | undefined;
  if (axis && final.support) {
    const ledger = mainFor(axis, final.support).axisResult;
    const main = winner[mainIndex], options = { ...battleState, skills:scoringProgram(final.stats,!!main.pet).skills, petCast: !!main.pet };
    const actual = evaluateAxis(axis, final.stats.totals, main.level, targetFor, final.mods, final.support.opening, undefined,
      { ...options, stats: final.stats, ledger });
    if (actual.total !== final.heroScore) throw Error(`首名逐击明细不符：${actual.total} / ${final.heroScore}`);
    reports = settlementReports(input, winner, final.support, axis, actual, final.stats, final.mods, targetFor, options, final.petScore);
  }
  report(summary);
  const completed = { ...detected, detected: detected.backend, backend: compute.backend, reason: summary,
    compute, fallbacks: compute.fallbacks };
  publishComputeBackend(completed);
  input.onBackend?.(completed);
  return {
    team: winner, ...reports,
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
    solutions: toSolutions(ranked),
    recommendations: toSolutions(recommended),
  };
}
