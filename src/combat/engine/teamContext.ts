import { PROFESSION_NAMES, type Equipment, type LoadoutData } from '../../logic/loadout';
import { computeStats, type EffectOrigin, type StatBundle, type StatsResult } from '../../logic/stats';
import { type TeamMods } from '../../logic/damage';
import { pursuitCredits } from '../rules/pursuit';
import { darkResidue, residuePayment, waterPayment, waterResonance } from '../rules/marks';
import { type LayerInput } from '../../logic/layers';
import { selectedFactors, type PetBuildData } from '../../logic/petBuild';
import type { SoulessenceData } from '../../logic/soulessence';
import { soulProfessionMatches, soulSkillText } from '../../logic/soulessence';
import { compileAxisEffects, type AxisSource } from '../rules/axisEffects';
import { permanentTeamSoul } from '../rules/gear';
import { equippedSets } from '../rules/equipment';
import { prepareSupportGear, supportGearIds, withTransfers } from '../rules/supportGear';
import {targetMods} from '../../logic/effects';
import { supportLayers } from './supportLayers';
import { timedTransfers } from './transfers';
import { applySupportActions } from '../rules/supportActions';
import { supportGrades, gradedCasts, usesFormulaBase } from '../rules/support';
import { preparedSkills } from '../rules/preparedSkills';
import { type SupportPlan } from '../optimizer/supportPlan';
import { replayCasts, replaySupport } from '../rules/preparation';
import { elementsFromTags, heroDamageElements, parseMarks, petTeamBuffs, teammateCasts, supportCasts, layersFromCasts, petTechniqueCasts, type BuffParseOptions, type TeamBuff, type PetSkillsMap } from '../../logic/team';
import type { HeroSkillSelections, TeamHeroSkills, TeamMemberState, TeamContext, ModEntry, MarkSource } from '../contracts';
import { favorabilityOf, type Favorability } from '../rules/favorability';
import { bondBundle, teamBonds, type TeamBonds } from './petBond';
import { legacySupportLayers, parseTeamMods, previewClaim, previewSkillEffects, previewSet, previewSoul } from '../legacyPreview';

export function supportSetSource(member: number, name: string, effect: NonNullable<Equipment['set']>['effects'][number]): AxisSource {
  return { member, id: effect.id, level: effect.pieces, label: `队友${member} · 套装 ${name} ${effect.pieces}件`, text: effect.description };
}

export function supportSoulSource(member: number, item: SoulessenceData['items'][string], star: number): AxisSource {
  return { member, id: item.skill!.id, label: `队友${member} · 灵子 ${item.name}`, level: star, text: soulSkillText(item, star) };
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
    byPlan: new WeakMap<SupportPlan, {casts:ReturnType<typeof replayCasts>;layers:LayerInput}[]>(),
    prepared: new WeakMap<SupportPlan, {key:string;gear:ReturnType<typeof prepareSupportGear>}>(),
    baseCasts: new Map<string, ReturnType<typeof gradedCasts>>(),
    routes: new Map<string, { casts: ReturnType<typeof replayCasts>; layers: LayerInput }>(),
    transfers: new WeakMap<LayerInput, ReturnType<typeof preparedSkills>>(),
    scaledTransfers:new WeakMap<LayerInput,{value:number;effects:ReturnType<typeof preparedSkills>}>(),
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
  originalPlan?: SupportPlan,
  // 仅同一求解任务共享。技能数据和选级在任务内不可变，不跨 Worker 消息复用。
  damageElementCache = new Map<string, Set<string>>(),
  // 仅供批量求解或页面内单次回放，独立的参考回放不读取缓存。
  cache?: ReturnType<typeof searchContextCache>,
  petFacts?: import('../rules/petFacts').PetFacts,
  favorability?: Favorability,
  bonds: TeamBonds = teamBonds({ data, heroSkills, petMap, petBuildData, soulData: soulData ?? undefined,
    favorability, preparation: { petFacts } }, team, undefined, damageElementCache),
): TeamContext {
  const mainBond = bonds[mainIndex];
  const bundles: StatBundle[] = mainBond ? [bondBundle(mainBond)] : [];
  const mods: TeamMods = {};
  const modEntries: ModEntry[] = [];
  const reductions: ModEntry[] | undefined = mainLayers.timedAxis ? [] : undefined;
  const marks: Record<string, number> = {};
  const markSources: MarkSource[] = [];
  // 同一效果组暂取已触发的最高档。仅在组内比较同一属性，不按名称或成员顺序抢占。
  const petBuffs: TeamBuff[][] = team.map(() => []);
  const selected = new Map<string, { member: number; buff: TeamBuff; layers: LayerInput }>();
  const earlier = new Map<string, TeamBuff>();
  const petWindows: { member: number; buff: TeamBuff }[] = [];
  const strength = (buff: TeamBuff) => (buff.vulnerability?.all ?? 0) + (buff.defenseReduction ?? 0) + (buff.flatDefenseReduction ?? 0)
    + Object.values(buff.vulnerability?.elements ?? {}).reduce((a, b) => a + b, 0)
    + (buff.vulnerability?.mitigationReduction??0) + Object.values(buff.vulnerability?.resistanceReduction??{}).reduce((a,b)=>a+b,0)
    + Object.values(buff.attributes).reduce((a, b) => a + b, 0) / 100;
  const claimBuff = mainLayers.eventAxis && originalPlan ? undefined : previewClaim();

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
  const formulaBases:Record<number,Record<string,number>>={};
  const support = originalPlan && replaySupport(originalPlan, team);
  // 队友奇波先手实付可影响主控奇波。角色准备和主控奇波自己的付款都在这之后。
  for(const request of support?.petRequests??[]) {
    const p=request.payment;
    if(request.main||!p)continue;
    const dark=residuePayment(p.skill,p.element,p.count),water=waterPayment(p.skill,p.element,p.count);
    if(!dark&&!water)continue;
    const rule=dark?darkResidue:waterResonance;
    const id=`resonance:${request.member}`;
    earlier.set(id,{id,group:id,title:rule.name,source:petMap[team[request.member].pet!]?.name??'奇波',text:rule.detail,attributes:{},
      ...(dark?{vulnerability:{all:0,elements:{},resistanceReduction:darkResidue.reduction}}:{defenseReduction:water*waterResonance.reduction})});
  }
  const localPayments = team.map((_, i) => i === mainIndex ? undefined : support?.payments.filter(p => p.member === i && p.count > 0));
  // 求解中的计划已经按站位、角色、等级和实际付款隔离；换装只重放装备事件。
  const knownRoutes=originalPlan&&cache?.byPlan.get(originalPlan);
  const routes = knownRoutes ?? team.map((member, i) => {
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
    const routeKey = cache && `${key}:${member.level}:${support.waitForHeal !== false}:` + JSON.stringify(steps?.map(s => [s.skill, s.charge, s.chase,
      s.extension, s.burst, s.guard, s.ultimateMarks, s.copy, s.gained, s.later, s.seeds, s.paid, s.derived]) ?? payments);
    const known = routeKey && cache?.routes.get(routeKey);
    if (known) return known;
    let base = cache?.baseCasts.get(key);
    if (!base) {
      base = gradedCasts(supportCasts(skills, levels), member.grade);
      cache?.baseCasts.set(key, base);
    }
    const plan = replayCasts(base, steps);
    const facts = steps ? supportLayers(member.heroId, member.grade, plan, steps, payments, support.waitForHeal)
      : legacySupportLayers(plan, payments);
    const layers = { ...facts, ...battle };
    const route = { casts: plan, layers };
    if (cache && routeKey) {
      if (cache.routes.size >= 4096) cache.routes.clear();
      cache.routes.set(routeKey, route);
    }
    return route;
  });
  const plans = routes.map(r => r.casts);
  if(originalPlan&&!knownRoutes)cache?.byPlan.set(originalPlan,routes);
  const memberLayerInputs = routes.map(r => r.layers);
  if (originalPlan) cache?.casts.set(originalPlan, plans);

  const mergeMods = (m: TeamMods, label: string, detail: string, origin?: EffectOrigin) => {
    for (const kind of ["damage", "overloadDamage", "allElement", "vulnerability", "mitigationReduction", "breakDamage", "breakNonOverload"] as const) {
      const value = m[kind];
      if (!value) continue;
      mods[kind] = (mods[kind] ?? 0) + value;
      modEntries.push({ ...origin, label, kind, value, detail });
    }
    if (m.defenseReduction && reductions) reductions.push({ ...origin, label, kind: 'defenseReduction', value: m.defenseReduction, detail });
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
    for (const [element,value] of Object.entries(m.resistanceReduction??{})) {
      mods.resistanceReduction??={};
      mods.resistanceReduction[element]=(mods.resistanceReduction[element]??0)+value;
      modEntries.push({...origin,label,kind:'resistanceReduction',element,value,detail});
    }
  };
  const mergeMarks = (detail: string, label: string, cooldown?: number | null, explicit?: Record<string, number>, skillLevel?: number,
    fromMainSkill = false, echoMember?: number, carry = false) => {
    const produces = explicit ?? parseMarks(detail).produces;
    if (!Object.keys(produces).length) return;
    for (const [el, n] of Object.entries(produces)) marks[el] = (marks[el] || 0) + n;
    markSources.push({ label, produces, cooldown, detail, skillLevel, fromMainSkill, echoMember, carry });
  };

  if (support?.payments.length) {
    for (const credit of pursuitCredits(support.payments, team, mainIndex, heroSkills)) {
      mods.breakNonOverload = (mods.breakNonOverload ?? 0) + credit.value;
      modEntries.push(credit);
    }
  }

  for (const [mi, m] of team.entries()) {
    const tag = mi === mainIndex ? "主控" : `队友${mi}`;

    if (!m.heroId) continue;
    // 印记产出和增益分开读：只有产印记、不加属性的技能也要参与求解。
    const pet = m.pet ? petMap[m.pet] : undefined;
    if (m.pet && pet) {
      const facts = petFacts?.[m.pet];
      const inherited = bonds[mi]?.pet;
      const key = `${mi === mainIndex}:${m.pet}:${cache?.refId(m.petBuild)}:${cache?.refId(facts)}:${inherited?.[1]}:${inherited?.[3]}:${inherited?.[5]}`;
      let info = cache?.pets.get(key);
      if (!info) {
        const profile = petBuildData?.pets[m.pet];
        const casts = petTechniqueCasts(pet, profile, m.petBuild?.level);
        const setup = petBuildData && profile ? { data: petBuildData, profile, build: m.petBuild, facts, inherited } : undefined;
        info = { casts, layers: setup ? {} : layersFromCasts(casts), buffs: petTeamBuffs(pet, { ...opts, isPartner: mi === mainIndex }, setup, battle) };
        // 换装会产生大量不同的三维继承组合，只缓存最近的批次，不长期保留每套配装的特技快照。
        if (cache && cache.pets.size >= 2048) cache.pets.clear();
        cache?.pets.set(key, info);
      }
      for (const cast of info.casts) {
        mergeMarks(cast.text, `${tag} · ${pet.name} · ${cast.title}`, cast.cooldown, cast.produces, cast.level);
      }
      if (reductions && facts?.randomDebuff && (facts.elapsed ?? 0) < 10 && m.petBuild?.shiny && m.petBuild.shinyFactor === '533802'
        && facts.randomDebuff !== 'attack' && petBuildData?.pets[m.pet]
        && selectedFactors(petBuildData, petBuildData.pets[m.pet], m.petBuild).some(f => f.id === '533802')) {
        petWindows.push({ member: mi, buff: { id: '533802', group: `533802:${facts.randomDebuff}`, title: '因子 · 捣蛋鬼', source: pet.name,
          text: '每10秒按指定分支刷新，持续16秒。', attributes: {}, structured: true } });
      }
      for (const buff of info.buffs) {
        if (reductions && buff.structured && Object.keys(buff.attributes).length) petWindows.push({ member: mi, buff });
        if (mi !== mainIndex && (buff.vulnerability || buff.defenseReduction || buff.flatDefenseReduction)) {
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
    const carrierPanel=()=>{
      const bond=bonds[mi];
      const carrier=cache?.carriers.get(m)??computeStats(data,supportHero!,{...m,favorability:favorabilityOf(supportHero!,favorability)},
        bond?[bondBundle(bond)]:[],soulData,damageElementsOf(m.heroId),{eventAxis:true});
      cache?.carriers.set(m,carrier);
      return carrier;
    };
    if (supportHero && hs && support?.steps) {
      const label = (name: string) => `${tag} · ${hs.name} · ${name}`;
      applySupportActions({ actor: m, member: mi, casts: plans[mi], skills: hs.skills, levels, plan: support,
        panel:carrierPanel,
        grant(sourceId, name, attributes, detail, stacks = 1) {
          bundles.push({ name: label(name), sourceId, member: mi, stacks, attributes, white: false, detail });
        },
        modify(sourceId, name, values, detail, stacks) {
          mergeMods(values, label(name), detail, { member: mi, sourceId, stacks });
        },
      });
    }
    if (supportHero && m.grade > 0) {
      for (const bonus of supportGrades(supportHero, m.grade, plans[mi], memberLayers.skillHeals, localPayments[mi])) {
        const name = `${tag} · ${supportHero.name} · 定弦 ${bonus.grade} ${bonus.source.name}`;
        const detail = bonus.source.description;
        const origin = { member: mi, sourceId: `grade:${m.heroId}:${bonus.grade}`, stacks: bonus.stacks };
        if (bonus.attributes) bundles.push({ name, ...origin, attributes: bonus.attributes, white: false, detail });
        if (bonus.mods) mergeMods(bonus.mods, name, detail, origin);
      }
    }
    if (support && supportHero && hs) {
      // 个人状态（如蓄电）不是被交接的属性。只读取获选分支的技能、付款、拾取与追击。
      const panel=usesFormulaBase(m.heroId)?carrierPanel().formulaBase:undefined;
      if(panel)formulaBases[mi]=panel;
      const value=panel?.[m.heroId==='101014'?229:5];
      const saved=panel&&cache?.scaledTransfers.get(memberLayers);
      let effects = panel?(saved&&saved.value===value?saved.effects:undefined):cache?.transfers.get(memberLayers);
      if (!effects) {
        effects = preparedSkills(supportHero, hs.skills, levels, m.level, m.grade, plans[mi], memberLayers,
          localPayments[mi]!, support.waitForHeal,panel);
        if(value!==undefined)cache?.scaledTransfers.set(memberLayers,{value,effects});
        else cache?.transfers.set(memberLayers, effects);
      }
      for (const { sourceId, title, detail, stacks, attributes, mods } of effects) {
        const name = `${tag} · ${hs.name} · ${title}`;
        if (attributes) bundles.push({ name, sourceId, member: mi, stacks, attributes, white: false, detail });
        if (mods) mergeMods(mods, stacks > 1 ? `${name} · ${stacks}层` : name, detail, { member: mi, sourceId, stacks });
      }
    } else if (hs && (mi === mainIndex ? !mainLayers.eventAxis : !support)) {
      const effects = previewSkillEffects(hs, levels, memberLayers, opts, () => damageElementsOf(m.heroId), m, supportHero);
      for (const { s, skillLevel, desc, breakBonus, vulnerability, teamDesc, attributes, stacks, teamMods } of effects) {
        const name = `${tag} · ${hs.name} · ${s.title}`;
        if (mi === mainIndex) mergeMarks(desc, name, skillLevel?.cooldownSeconds, undefined, skillLevel?.level, true);
        if (!claimBuff?.(desc)) continue;
        const origin = { sourceId: s.id, member: mi };
        mergeMods({ breakDamage: breakBonus.damage, breakNonOverload: breakBonus.nonOverload, vulnerability }, name, desc, origin);
        if (!teamDesc.trim()) continue;
        if (Object.keys(attributes).length) bundles.push({ name, ...origin, stacks, attributes, white: false, detail: teamDesc });
        mergeMods(teamMods, name, teamDesc, origin);
      }
    }

    // 套装的全队文字效果也包括主控自己触发的；已有结构化属性不重复加。
    for (const { set, count } of equippedSets(data, m)) {
      for (const eff of set.effects) {
        if (count < eff.pieces) continue;
        if (mainLayers.eventAxis || support?.steps) {
          if (mi !== mainIndex && supportGearIds.has(eff.id)) gear[mi].push(supportSetSource(mi, set.name, eff));
          continue;
        }
        const preview = previewSet(eff, mi === mainIndex, opts, memberLayers, claimBuff!);
        if (!preview) continue;
        const { attributes, teamMods } = preview;
        if (Object.keys(attributes).length) bundles.push({ name: `${tag} · 套装 ${set.name} ${eff.pieces}件`,
          attributes, white: false, detail: eff.description });
        const label = `${tag} · 套装 ${set.name} ${eff.pieces}件`;
        mergeMods(teamMods, label, eff.description);
        mergeMarks(eff.description, label);
      }
    }
  }

  // 灵子技能：印记门槛与「热火朝天」的印记种类要等全队印记汇总后才成立。
  // 只有职业相符（或全职业通用）才吃特殊效果；不符时只保留基础/副属性（在 stats.ts 里计入）。
  if (soulData) {
    const professionOf = (heroId: string) => {
      const hero = data.heroes.find((h) => h.id === heroId);
      return hero ? PROFESSION_NAMES[hero.profession] ?? null : null;
    };
    const permanent = new Map<string, StatBundle>();
    for (const [mi, m] of team.entries()) {
      if (!m.heroId || !m.soul) continue;
      const item = soulData.items[m.soul.id];
      if (!item) continue;
      const tag = mi === mainIndex ? "主控" : `队友${mi}`;
      const label = `${tag} · 灵子 ${item.name}`;
      const matched = soulProfessionMatches(item, professionOf(m.heroId));
      if (!matched) continue;
      if (mainLayers.eventAxis || support?.steps) {
        if (item.skill && supportGearIds.has(item.skill.id)) {
          if (mi !== mainIndex) gear[mi].push(supportSoulSource(mi, item, m.soul.star));
        } else if (item.skill) {
          const attributes = permanentTeamSoul(item.skill, m.soul.star);
          if (!attributes) continue;
          const old = permanent.get(item.skill.id);
          if (!old || Object.values(old.attributes)[0] < Object.values(attributes)[0]) {
            permanent.set(item.skill.id, { name: label, attributes, white: false, sourceId: item.skill.id, member: mi,
              detail: soulSkillText(item, m.soul.star) });
          }
        }
        continue;
      }
      const available = support?.opening ?? marks;
      const { attributes: merged, mods: soulMods } = previewSoul(item, m.soul, available, damageElementsOf(m.heroId), memberLayerInputs[mi]);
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
    for (const bundle of permanent.values()) bundles.push(bundle);
  }

  for (const { member, buff, layers } of selected.values()) {
    const partner = member === mainIndex;
    const label = `${partner ? '主控' : `队友${member}`} · 奇波 ${buff.source} · ${buff.title}`;
    petBuffs[member].push(buff);
    const origin = { member, sourceId: buff.id };
    if ((!reductions || !buff.structured) && Object.keys(buff.attributes).length) bundles.push({ ...origin, name: label, attributes: buff.attributes, white: false, detail: buff.text });
    if (buff.vulnerability) mergeMods(targetMods(buff.vulnerability), label, buff.text, origin);
    if (buff.flatDefenseReduction) {
      mods.flatDefenseReduction = buff.flatDefenseReduction;
      modEntries.push({ ...origin, label, kind: 'flatDefenseReduction', value: buff.flatDefenseReduction, detail: buff.text });
    }
    if (buff.defenseReduction) mergeMods({ defenseReduction: buff.defenseReduction }, label, buff.text, { sourceId: buff.id, member });
    if (buff.overloadElement) mergeMods({ overloadElement: buff.overloadElement }, label, buff.text);
    if (!buff.structured) mergeMods(parseTeamMods(buff.text, { ...opts, isPartner: partner }, layers), label, buff.text);
  }
  const prepare = (plan:SupportPlan) => {
    const key=cache && gear.map(group=>group.map(s=>`${s.id}:${s.level}`).join(',')).join('|');
    const known=cache?.prepared.get(plan);
    if(known && known.key===key)return known.gear;
    const result=prepareSupportGear(plan,plans,gear,cache?.compile);
    if(key)cache?.prepared.set(plan,{key,gear:result});
    return result;
  };
  // 单人也有奇波准备阶段。到账事件要交给「热火朝天」，与支援角色是否行动无关。
  const preparedGear = support && (support.steps || support.petReceipts?.length || support.petShields?.length) ? prepare(support) : undefined;
  const context = { bundles, mods, modEntries, marks, markSources, support, preparedGear, memberLayerInputs, petBuffs,
    priorDebuffs: earlier.size ? [...earlier.values()] : undefined };
  if (mainLayers.shieldEvents) {
    const inherited = bundles.findIndex(b => b.sourceId === '10800513');
    if (inherited >= 0) {
      const [bundle] = bundles.splice(inherited, 1);
      const source = { id: '10800513', member: bundle.member, label: bundle.name, level: 1, text: bundle.detail ?? '' };
      context.preparedGear = withTransfers(preparedGear, [{ effect: { source, status: 'inherited:shield', attributes: bundle.attributes }, count: 1 }]);
    }
  }
  return reductions ? timedTransfers(context, team, reductions, data, gear, petWindows, petFacts,formulaBases) : context;
}
