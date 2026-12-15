import { PROFESSION_NAMES, selectedSkillLevel, type Equipment, type LoadoutData } from '../../logic/loadout';
import { computeStats, type EffectOrigin, type StatBundle, type StatsResult } from '../../logic/stats';
import { type TeamMods } from '../../logic/damage';
import { buffNameOf } from '../../logic/stackPolicy';
import { type LayerInput } from '../../logic/layers';
import type { PetBuildData } from '../../logic/petBuild';
import type { SoulessenceData } from '../../logic/soulessence';
import { soulDynamicTeam, soulProfessionMatches, soulSkillText, soulTeamContribution } from '../../logic/soulessence';
import { compileAxisEffects, type AxisSource } from '../rules/axisEffects';
import { permanentTeamSoul } from '../rules/gear';
import { equippedSets } from '../rules/equipment';
import { prepareSupportGear, supportGearIds } from '../rules/supportGear';
import { supportHealing } from '../formulas/healing';
import { timedTransfers } from './transfers';
import { applySupportActions } from '../rules/supportActions';
import { supportGrades, gradedCasts } from '../rules/support';
import { preparedSkills } from '../rules/preparedSkills';
import { type SupportPlan } from '../optimizer/supportPlan';
import { pickupFacts, replayCasts, replaySupport } from '../rules/preparation';
import { appliesTo, elementsFromTags, heroDamageElements, parseBuffText, parseMarks, petTeamBuffs, teammateCasts, supportCasts, layersFromCasts, petTechniqueCasts, TEAM_SCOPE, type BuffParseOptions, type TeamBuff, type PetSkillsMap } from '../../logic/team';
import type { HeroSkillSelections, TeamHeroSkills, TeamMemberState, TeamContext, ModEntry, MarkSource } from '../contracts';
import { parseTeamMods, previewSkillEffects } from '../legacyPreview';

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
    baseCasts: new Map<string, ReturnType<typeof gradedCasts>>(),
    routes: new Map<string, { casts: ReturnType<typeof replayCasts>; layers: LayerInput }>(),
    transfers: new WeakMap<LayerInput, ReturnType<typeof preparedSkills>>(),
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
): TeamContext {
  const bundles: StatBundle[] = [];
  const mods: TeamMods = {};
  const modEntries: ModEntry[] = [];
  const reductions: ModEntry[] | undefined = mainLayers.timedAxis ? [] : undefined;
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
  const support = originalPlan && replaySupport(originalPlan, team);
  const localPayments = team.map((_, i) => i === mainIndex ? undefined : support?.payments.filter(p => p.member === i && p.count > 0));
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
    const routeKey = cache && `${key}:${member.level}:${support.waitForHeal !== false}:` + JSON.stringify(steps?.map(s => [s.skill, s.charge, s.chase,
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
    const skillHeals = steps && supportHealing(steps, support.waitForHeal);
    const layers = { ...facts, spentElements, marksSpent: payments.reduce((n, p) => n + p.count, 0),
      skillHeals, ultimateHeal: skillHeals ? !!skillHeals[`${member.heroId}13`] : facts.ultimateHeal,
      pickups: picked, pickupEnergy: energy, pickupHeals: heals, chase,
      casts: (facts.casts ?? 0) + extra, castsByKind: extra ? { ...facts.castsByKind, 追击: extra } : facts.castsByKind,
      kit: facts.kit && { ...facts.kit, pickup: !!pickupItems.length, pickupItems, chase,
        heal: skillHeals ? heals > 0 || Object.keys(skillHeals).length > 0 : facts.kit.heal } };
    const route = { casts: plan, layers };
    if (cache && routeKey) {
      if (cache.routes.size >= 4096) cache.routes.clear();
      cache.routes.set(routeKey, route);
    }
    return route;
  });
  const plans = routes.map(r => r.casts);
  const memberLayerInputs = routes.map(r => r.layers);
  if (originalPlan) cache?.casts.set(originalPlan, plans);

  const mergeMods = (m: TeamMods, label: string, detail: string, origin?: EffectOrigin) => {
    for (const kind of ["damage", "overloadDamage", "allElement", "vulnerability", "breakDamage", "breakNonOverload"] as const) {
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
    if (supportHero && hs && support?.steps) {
      const label = (name: string) => `${tag} · ${hs.name} · ${name}`;
      applySupportActions({ actor: m, member: mi, casts: plans[mi], skills: hs.skills, levels, plan: support,
        panel() {
          const carrier = cache?.carriers.get(m) ?? computeStats(data, supportHero, { ...m, favorability: 1 }, [], soulData,
            damageElementsOf(m.heroId), { eventAxis: true });
          cache?.carriers.set(m, carrier);
          return carrier;
        },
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
      let effects = cache?.transfers.get(memberLayers);
      if (!effects) {
        effects = preparedSkills(supportHero, hs.skills, levels, m.level, m.grade, plans[mi], memberLayers,
          localPayments[mi]!, support.waitForHeal);
        cache?.transfers.set(memberLayers, effects);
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
        if (!claimBuff(desc)) continue;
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
    for (const bundle of permanent.values()) bundles.push(bundle);
  }

  for (const { member, buff, layers } of selected.values()) {
    const partner = member === mainIndex;
    const label = `${partner ? '主控' : `队友${member}`} · 奇波 ${buff.source} · ${buff.title}`;
    petBuffs[member].push(buff);
    const origin = { member, sourceId: buff.id };
    if (Object.keys(buff.attributes).length) bundles.push({ ...origin, name: label, attributes: buff.attributes, white: false, detail: buff.text });
    if (buff.vulnerability) mergeMods({ vulnerability: buff.vulnerability.all, vulnerabilityElement: buff.vulnerability.elements }, label, buff.text, origin);
    if (buff.defenseReduction) mergeMods({ defenseReduction: buff.defenseReduction }, label, buff.text, { sourceId: buff.id, member });
    if (buff.overloadElement) mergeMods({ overloadElement: buff.overloadElement }, label, buff.text);
    if (!buff.structured) mergeMods(parseTeamMods(buff.text, { ...opts, isPartner: partner }, layers), label, buff.text);
  }
  const preparedGear = support?.steps ? prepareSupportGear(support, plans, gear, cache?.compile) : undefined;
  const context = { bundles, mods, modEntries, marks, markSources, support, preparedGear, memberLayerInputs, petBuffs,
    priorDebuffs: earlier.size ? [...earlier.values()] : undefined };
  return reductions ? timedTransfers(context, team, reductions) : context;
}
