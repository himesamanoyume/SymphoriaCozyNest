import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  loadHeroSkills, selectedSkillLevel, loadLoadout, loadEnemies, loadEnemyBreak, enemyElements,
  PROFESSION_NAMES, type Enemy, type EnemyBreak, type HeroData, type HeroSkillsMap, type LoadoutData,
} from "../logic/loadout";
import { computeStats, type StatsResult } from "../logic/stats";
import { DataVersionError } from "../data/client";
import { compileSkills, pinLevelKeys, resolveAxis, suggestedProduction } from "../combat/axisCompiler";
import { elementsFromTags, heroDamageElements, loadPetSkills, type PetSkillsMap } from "../logic/team";
import type { ParsedSkill, DamageComponent } from "../logic/skills";
import type { HeroSkillSelections, TeamMemberState } from "../combat/contracts";
import { loadPetBuildData, defaultPetBuild, type PetBuildData } from "../logic/petBuild";
import { petOutputPanel } from "../logic/petOutput";
import { openingBonuses } from '../combat/rules/petOpening';
import { petResourceRules, techniqueCooldownMs } from '../combat/rules/petConditions';
import { loadSoulessence, SOUL_MAX_STAR, type SoulessenceData, type SoulChoice } from "../logic/soulessence";
import { loadHeroSegments, type HeroSegmentBundle } from "../logic/heroSegments";
import { gradeFor, setHeroGrade, useHeroGrades } from "../stores/heroGrades";
import PetBuildCard from "../components/PetBuildCard";
import MemberCard from "../components/MemberCard";
import Combobox from "../components/Combobox";
import AxisPanel, { AxisIoPanel } from "../components/AxisPanel";
import AxisResultList, { HeldMarks, MarkChangeChips, markChanges } from "../components/AxisResultList";
import AxisShareSummary from "../components/AxisShareSummary";
import SkillDamageCard from "../components/SkillDamageCard";
import HeroGradesPanel from "../components/HeroGradesPanel";
import TeamToolbar from "../components/TeamToolbar";
import TeamLocks from "../components/TeamLocks";
import SolveStatusSummary from "../components/SolveStatusSummary";
import CombatLoading from '../components/CombatLoading';
import { DetailSelect } from "../components/FactorSelect";
import DamageSteps from "../components/DamageSteps";
import Term from "../components/Term";
import { NumberField } from "../ui/NumberField";
import { Panel } from "../ui/Panel";
import { loadTeamConfig, saveTeamConfig } from "../stores/rotationTeam";
import { readRotationAxisShare, saveRotationAxisShare, rotationSkillStore } from "../stores/rotationAxis";
import { restoreRotationSolutions, rotationSolveStore, type SavedRotationSolve } from "../stores/solveResults";
import { rotationTargetStore } from "../stores/targetConfig";
import { parseAxisShare, type AxisGroup, type AxisLedgerRow, type AxisSegmentState, type AxisShare } from "../logic/axis";
import type { AxisShareEntry } from "../logic/axisShare";
import { importTeamToNotes } from "../logic/teamNotes";
import { copyText } from "../ui/clipboard";
import { elementTone } from "../logic/richText";
import { loadRotationData } from "../rotation/data";
import { ROTATION_BREAK_MS, ROTATION_TIME_LIMIT_MS, simulateRotation } from "../rotation/engine";
import { solveRotation } from "../rotation/solve";
import { abyssLimit } from '../rotation/abyss';
import { rotationHash } from '../rotation/version';
import { buildCastPlans, conditionalCooldownMs, paymentVariants, type RotationCastPlan } from "../rotation/casts";
import { buildRotationCarries } from "../rotation/carries";
import { buildRotationActorBuffs, rotationBondBundle, rotationFavorability, rotationTeamBonds } from "../rotation/buffs";
import { IDLE_COMPONENT_KEY, IDLE_SKILL, IDLE_SKILL_ID } from "../rotation/idle";
import { MARK_ICON } from "../logic/icons";
import type {
  RotationActorBuild, RotationCustomEffect, RotationData, RotationEffectKind, RotationEnemy,
  RotationEnemyPhaseData, RotationRow, RotationSegment, RotationSimulation, RotationSolution, RotationWave,
} from "../rotation/types";
import "../styles/rotation.css";

const newId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const fmtNum = (value: number) => Math.round(value).toLocaleString("zh-CN");
const fmtTime = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
const EFFECT_KINDS: { value: RotationEffectKind; label: string }[] = [
  { value: "damage", label: "造成伤害 +%" },
  { value: "allElement", label: "全属性伤害 +%" },
  { value: "overloadDamage", label: "超限伤害 +%" },
  { value: "vulnerability", label: "敌方全易伤 +%" },
  { value: "vulnerabilityElement", label: "敌方元素易伤 +%" },
  { value: "overloadElement", label: "敌方元素超限易伤 +%" },
  { value: "defenseReduction", label: "敌方减防 +%" },
  { value: "flatDefenseReduction", label: "敌方固定减防" },
  { value: "breakDamage", label: "破架势增伤 +%" },
  { value: "breakNonOverload", label: "破架势非超限增伤 +%" },
  { value: "efficiency", label: "架势破坏效率 +%" },
  { value: "butterflyReduction", label: "森彩灵蝶转阶段减伤 %" },
];
const effectKindLabel = (kind: RotationEffectKind) => EFFECT_KINDS.find(item => item.value === kind)?.label ?? kind;
const ELEMENTS = Object.keys(MARK_ICON);

type Member = TeamMemberState;

function newMember(heroId: string): Member {
  return { heroId, level: 100, grade: gradeFor(heroId), pet: null, equipment: [null, null, null, null, null] };
}

function enemyAtLevel(enemy: Enemy, level: number) {
  const lv = Math.max(1, Math.min(enemy.maxLevel, Math.round(level)));
  let row = enemy.levels[0] ?? [lv, 0, 1];
  for (const item of enemy.levels) if (item[0] <= lv) row = item;
  return { level: lv, defense: row[1] ?? 0, hp: Math.max(1, row[2] ?? 1) };
}

function enemyPhaseFor(enemy: RotationEnemy, data: RotationData | null): RotationEnemyPhaseData {
  const profile = enemy.enemyId ? data?.enemyPhases?.[enemy.enemyId] : undefined;
  const bars = (enemy.hpBars ?? profile?.hpBars ?? []).map(Number).filter(value => Number.isFinite(value) && value > 0);
  return {
    hpBars: bars.length ? bars : [1],
    joint: profile?.joint,
    breakDurationMs: profile?.breakDurationMs ?? enemy.breakDurationMs,
    rageStages: profile?.rageStages ?? enemy.rageStages ?? [],
  };
}

function makeEnemy(enemy: Enemy, level: number, breaks: Record<string, EnemyBreak>, phases?: Record<string, RotationEnemyPhaseData>): RotationEnemy {
  const stat = enemyAtLevel(enemy, level);
  const breakInfo = breaks[enemy.id];
  const toughnessMax = breakInfo?.canBreak && breakInfo.break > 0 ? breakInfo.break : 0;
  const profile = phases?.[enemy.id];
  const hpBars = (profile?.hpBars ?? []).map(Number).filter(value => Number.isFinite(value) && value > 0);
  const rageStages = profile?.rageStages ?? [];
  const startStage = rageStages.find(stage => stage.trigger === "start");
  return {
    id: newId("enemy"), enemyId: enemy.id, name: enemy.name, category: enemy.category,
    elements: enemyElements(enemy), level: stat.level, hp: stat.hp, maxHp: stat.hp, defense: stat.defense,
    elementResistance: 0, resistance: 0, toughness: toughnessMax, toughnessMax, canBreak: toughnessMax > 0,
    broken: false, brokenUntil: 0, enraged: !!startStage,
    breakDurationMs: profile?.breakDurationMs,
    hpBars: hpBars.length ? hpBars : [1], rageStages, barIndex: 0,
    enrageStageId: startStage?.id, enrageName: startStage?.name, enrageDescription: startStage?.description,
  };
}

function hydrateEnemyPhases(waves: RotationWave[], phases?: Record<string, RotationEnemyPhaseData>): RotationWave[] {
  return waves.map(wave => ({
    ...wave, enemies: wave.enemies.map(enemy => {
      const profile = enemy.enemyId ? phases?.[enemy.enemyId] : undefined;
      if (!profile) return enemy;
      return {
        ...enemy,
        breakDurationMs: profile.breakDurationMs,
        hpBars: enemy.hpBars ?? profile.hpBars,
        rageStages: profile.rageStages,
      };
    }),
  }));
}

function newWave(): RotationWave {
  return { id: newId("wave"), name: "波次", enemies: [], gapMs: 1000 };
}

type ActorView = {
  index: number;
  member: Member;
  hero: HeroData;
  name: string;
  parsed: ParsedSkill[];
  stats: StatsResult;
  build: RotationActorBuild;
  mainElements: string[];
  petMeta: Map<string, ActionMeta>;
  bond: ReturnType<typeof rotationTeamBonds>[number];
};

type ActionMeta = {
  actor: number;
  ownerName: string;
  source: "hero" | "pet" | "idle";
  skillId: string;
  skillTitle: string;
  panel: Record<string, number>;
  heroLevel: number;
  selfMods: RotationActorBuild["selfMods"];
  durationMs: number;
  chainMs: number;
  cooldownMs: number;
  hitCooldownMs?: number;
  energyCost: number;
  energyPool: "hero" | "pet";
};

function constructPetParsed(
  actorIndex: number, member: Member, petMap: PetSkillsMap, petBuildData: PetBuildData | null,
  rotationData: RotationData | null, inherited?: Readonly<Record<string, number>>,
): { parsed: ParsedSkill[]; meta: Map<string, ActionMeta>; jointPet?: RotationActorBuild['jointPet']; resources?: RotationActorBuild['petResources']; combat?: Omit<NonNullable<RotationActorBuild['petCombat']>,'opening'> } {
  const meta = new Map<string, ActionMeta>();
  if (!member.pet || !petMap[member.pet] || !petBuildData) return { parsed: [], meta };
  const pet = petMap[member.pet];
  const profile = petBuildData.pets[member.pet];
  if (!profile) return { parsed: [], meta };
  const build = member.petBuild ?? defaultPetBuild(profile);
  // 使用与奇波卡一致的当前面板（含奇波牵绊继承与直接填写的六维覆盖）。
  const outputPanel = petOutputPanel(petBuildData, member.pet, build, inherited);
  if (!outputPanel) return { parsed: [], meta };
  const joint = rotationData?.joint?.pets[member.pet];
  const spec = joint && rotationData?.joint?.skills[joint.skillId];
  const linked = joint && { id: joint.skillId, title: joint.title };
  const petSkill = joint && { id: joint.techniqueId, title: joint.techniqueTitle };
  const tier = (joint?.levels ?? [1]).filter(level => level <= outputPanel.level).length - 1;
  let jointPet: RotationActorBuild['jointPet'];
  if (joint && spec && linked) {
    // 缺少升级表的雪绒花保留基础档，不套用别的奇波的升级表。
    const key = `pet:${actorIndex}:${linked.id}:joint`;
    const component: DamageComponent = {
      key, name: linked.title, label: linked.title, category: '星结合击', basis: 'ATK', hits: 1,
      ratio: spec.ratios[tier], element: spec.element, type: 'normal', canCrit: true,
      native: true, nativeSkillId: linked.id, nativeElementId: spec.elementId,
      sourceText: `${linked.title} · ${spec.element}属性，按奇波攻击力的 ${spec.ratios[tier]}% 计算。`,
    };
    jointPet = { percent: joint.percent, part: {
      id: key, componentKey: key, component, actor: actorIndex, source: 'pet', kind: '星结合击',
      skillId: linked.id, skillTitle: `${pet.name} · 星结合击`, heroLevel: outputPanel.level,
      panel: outputPanel.totals, consume: {}, produce: {}, targets: 1, delayMs: 0,
      durationMs: (rotationData?.skills[linked.id]?.seconds ?? 0) * 1000, cooldownMs: spec.cooldownMs,
    } };
  }
  if (!petSkill) return { parsed: [], meta, jointPet };
  const program = rotationData?.petTechniques?.[petSkill.id]?.[tier];
  if (!program) return { parsed: [], meta, jointPet };
  const text = pet.skills.find(s => s.id === petSkill.id)?.descriptions[0]?.[tier] ?? petSkill.title;
  const cost = program.spend;
  const optional = cost && (cost.kind === 'overload' || cost.kind === 'critical');
  const description = text + (program.parts.length ? '\n按全中估算，未能拆分的合计倍率按一段计。' : '\n此特技没有直接伤害。')
    + (optional ? `\n首段库存足够时消耗${cost.count}枚${cost.element}印记。移除消耗可保留印记，缺印时仍施放本体。` : '');
  const parts = program.parts.length ? program.parts : [{ basis: 'ATK' as const, ratio: 0, hits: 0, element: '无' }];
  const constructed: DamageComponent[] = parts.map((component, index) => ({
    ...component, petStage: component.stage, key: `pet:${actorIndex}:${petSkill.id}:${index}`, type: 'normal', category: '奇波特技',
    name: component.hits ? petSkill.title : `${petSkill.title}（仅施放）`, label: petSkill.title, sourceText: description, canCrit: component.hits > 0,
    castOnly: !component.hits, nativeSkillId: petSkill.id,
    ...(index === 0 ? { petGain: program.gain, petSpend: program.spend } : {}),
    ...(index === 0 && optional ? { requiredMarks: { [cost.element]: cost.count } } : {}),
  }));
  const skill: ParsedSkill = {
    id: petSkill.id, kind: "特技", title: `${pet.name} · 奇波特技`, level: tier + 1,
    description, damage: constructed, heal: [],
  };
  const timed = rotationData?.skills[petSkill.id];
  const durationMs = Math.max(200, (timed?.seconds ?? 1) * 1000);
  const resources = petResourceRules(profile.traits,outputPanel.factors);
  const cooldownMs = techniqueCooldownMs(rotationData?.petEnergy?.[petSkill.id]?.cooldownMs ?? 0, resources.cooldown);
  const energyCost = rotationData?.petEnergy?.[String(petSkill.id)]?.cost ?? 0;
  for (const component of constructed) {
    meta.set(component.key, {
      actor: actorIndex, ownerName: `${pet.name}（奇波特技）`, source: "pet", skillId: petSkill.id,
      skillTitle: skill.title, panel: outputPanel.totals, heroLevel: outputPanel.level,
      selfMods: {}, durationMs, chainMs: durationMs, cooldownMs,
      energyCost, energyPool: "pet",
    });
  }
  return { parsed: [skill], meta, jointPet, resources, combat:{skill:skill.id,level:tier+1,elements:pet.element.split(/[、/]/),
    traits:profile.traits,base:outputPanel.base,factors:outputPanel.factors} };
}

function buildActorSkillMeta(
  member: Member, skillsMap: HeroSkillsMap, petSkillId?: string,
): NonNullable<RotationActorBuild["skills"]> {
  const heroSkills = skillsMap[member.heroId]?.skills ?? [];
  const star = heroSkills.find(skill => skill.kind === "星鸣技");
  const ult = heroSkills.find(skill => skill.kind === "星决技");
  return {
    ...(star?.id ? { starSkillId: star.id } : {}),
    ...(ult?.id ? { ultSkillId: ult.id } : {}),
    ...(petSkillId ? { petSkillId } : {}),
  };
}

function buildActorViews(
  members: Member[], data: LoadoutData, skillsMap: HeroSkillsMap, petMap: PetSkillsMap,
  petBuildData: PetBuildData, soulData: SoulessenceData, heroSegments: HeroSegmentBundle,
  skillSelections: HeroSkillSelections, rotationData: RotationData,
  favorability?: AxisShare["favorability"],
): ActorView[] {
  const bonds = rotationTeamBonds({ data, heroSkills: skillsMap, petMap, petBuildData, soulData, favorability }, members);
  return members.map((member, index) => {
    const hero = data.heroes.find(item => item.id === member.heroId);
    if (!hero) return null;
    const bond = bonds[index];
    const petInherited = bond?.pet;
    const parsed = compileSkills(member.heroId, skillsMap[member.heroId], skillSelections[member.heroId], heroSegments, member.grade).map(skill => {
      if (skill.id !== '10101412') return skill;
      // 自动周期仅由木棺召唤行携带；旧手填键仍可解析，防止再手动结算三种形态。
      const periodic = skill.damage.filter(d => d.summon && !d.summonCast);
      return { ...skill, damage: skill.damage.filter(d => !periodic.includes(d)), legacyDamage: [...(skill.legacyDamage ?? []), ...periodic] };
    });
    const pet = constructPetParsed(index, member, petMap, petBuildData, rotationData, petInherited);
    const allParsed = [...parsed, ...pet.parsed];
    const mainElements = [...elementsFromTags(skillsMap[member.heroId]?.tags)];
    const stats = computeStats(data, hero, { ...member, favorability: rotationFavorability(hero, favorability) },
      bond ? [rotationBondBundle(bond)] : [], soulData, heroDamageElements(skillsMap[member.heroId]), { eventAxis: true });
    const petSpecial = pet.parsed[0];
    const petEnergy = petSpecial ? rotationData.petEnergy?.[String(petSpecial.id)] : undefined;
    const buffs = buildRotationActorBuffs({
      owner: index, hero, member, heroSkills: skillsMap, levels: skillSelections[member.heroId], grade: member.grade,
      stats, team: members, data, petMap, petBuildData, soulData, favorability, bonds, petInherited, technique: pet.parsed[0],
    });
    const build: RotationActorBuild = {
      index, heroId: member.heroId, grade: member.grade, profession:hero.profession,
      name: skillsMap[member.heroId]?.name ?? hero.name, level: member.level,
      panel: stats.totals, selfMods: stats.selfMods,
      skills: buildActorSkillMeta(member, skillsMap, petSpecial?.id),
      jointPet: pet.jointPet,
      petResources: pet.resources,
      petCombat: pet.combat && {...pet.combat,opening:openingBonuses(members,index,petBuildData,soulData)},
      // 深渊默认三名角色与三只奇波开场能量全满。
      energyMax: 100, energyInitial: 100,
      ...(petEnergy ? { petEnergyMax: petEnergy.max, petEnergyInitial: petEnergy.max } : {}),
      buffs,
    };
    return {
      index, member, hero, name: skillsMap[member.heroId]?.name ?? hero.name, parsed: allParsed, stats,
      build, mainElements, petMeta: pet.meta, bond,
    };
  }).filter((actor): actor is ActorView => !!actor);
}

function buildSimulationActors(
  actorViews: ActorView[], castPlans: RotationCastPlan[], rotationData: RotationData | null,
  skillsMap: HeroSkillsMap, skillSelections: HeroSkillSelections,
): RotationActorBuild[] {
  return actorViews.map(actor => {
    if (!rotationData) return actor.build;
    const heroSkills = skillsMap[actor.member.heroId]?.skills ?? [];
    const carries = buildRotationCarries(actor.build, actor.parsed, castPlans, rotationData, skillId => {
      const skill = heroSkills.find(item => item.id === skillId);
      const rec = skill ? selectedSkillLevel(skill, skillSelections[actor.member.heroId]) : undefined;
      return {
        cooldownMs: Math.max(0, (rec?.cooldownSeconds ?? 0) * 1000),
        energyCost: Math.max(0, rec?.energyCost ?? 0),
      };
    });
    return { ...actor.build, carries };
  });
}

function buildActionMeta(
  actorViews: ActorView[], rotationData: RotationData, skillsMap: HeroSkillsMap,
  skillSelections: HeroSkillSelections,
): Map<string, ActionMeta> {
  const map = new Map<string, ActionMeta>();
  for (const actor of actorViews) {
    for (const skill of actor.parsed) {
      const heroSkill = skillsMap[actor.member.heroId]?.skills.find(item => item.id === skill.id);
      const rec = heroSkill ? selectedSkillLevel(heroSkill, skillSelections[actor.member.heroId]) : undefined;
      const isPet = skill.damage.some(component => component.key.startsWith("pet:"));
      const energyCost = isPet ? 0 : Math.max(0, rec?.energyCost ?? 0);
      for (const component of skill.damage) {
        if (component.reference || component.inactiveVariant) continue;
        if (isPet) {
          const petMeta = actor.petMeta.get(component.key);
          if (petMeta) map.set(component.key, petMeta);
          continue;
        }
        const nativeTiming = component.nativeSkillId ? rotationData.skills[component.nativeSkillId] : undefined;
        const timing = nativeTiming ?? rotationData.skills[skill.id];
        const durationMs = Math.max(isPet ? 200 : 150, (timing?.seconds ?? 0.8) * 1000);
        // 缺少命中与取消帧时按完整动作时长衔接。
        const chainMs = durationMs;
        const cooldownMs = isPet ? 0 : Math.max(0, (rec?.cooldownSeconds ?? 0) * 1000);
        const hitOverride = isPet ? undefined : conditionalCooldownMs(rec?.description ?? skill.description);
        const hitCooldownMs = hitOverride !== undefined ? Math.max(cooldownMs, hitOverride) : cooldownMs;
        map.set(component.key, {
          actor: actor.index, ownerName: actor.name, source: "hero", skillId: skill.id, skillTitle: skill.title,
          panel: actor.stats.totals, heroLevel: actor.member.level, selfMods: actor.stats.selfMods,
          durationMs, chainMs, cooldownMs, hitCooldownMs, energyCost, energyPool: "hero",
        });
      }
    }
  }
  return map;
}

/** 从整名角色/奇波的施放动作中挑选自动搜索候选；每个动作自带第一击→后续→派生的完整顺序。 */
function selectAutoActions(actorViews: ActorView[], plans: RotationCastPlan[]): RotationSegment[] {
  const actions: RotationSegment[] = [];
  for (const actor of actorViews) {
    const own = plans.filter(plan => plan.actor === actor.index && plan.auto);
    const heroPlans = own.filter(plan => plan.source === 'hero')
      .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));
    const petPlans = own.filter(plan => plan.source === 'pet');
    const joint = actor.build.jointPet && plans.find(plan => plan.actor === actor.index && plan.kind === '星结合击');
    for (const plan of [...heroPlans, ...petPlans]) actions.push(...paymentVariants(plan));
    if (joint) actions.push(joint.segment);
  }
  return actions;
}

function rotationSolveKeyFor(
  actions: RotationSegment[], waves: RotationWave[], effects: RotationCustomEffect[],
  locks: { teammates: (string | null)[]; pets: (string | null)[] },
  actors: RotationActorBuild[] = [],
): string {
  return JSON.stringify({
    rotationHash,
    engine: 28,
    actions: actions.map(action => [
      action.id, action.actor, action.componentKey, action.component.ratio, action.component.hits,
      action.component.type, action.component.element, action.skillId, action.kind, action.source, action.heals,
      action.panel, action.selfMods, action.heroLevel, action.durationMs, action.chainMs, action.cooldownMs, action.hitCooldownMs,
      action.energyCost, action.energyPool,
      action.consume, action.produce,
      action.parts?.map(part => [part.componentKey, part.component.ratio, part.component.hits, part.component.type, part.component.element, part.cooldownMs, part.hitCooldownMs, part.consume, part.produce, part.keepPetMarks]),
    ]),
    waves,
    effects,
    locks,
    buffs: actors.map(actor => actor.buffs?.signature ?? null),
    petResources: actors.map(actor => actor.petResources ?? null),
    petCombat: actors.map(({petCombat:p})=>p && [p.skill,p.level,p.base,p.factors.map(f=>f.id),p.traits.map(t=>t.id),p.opening]),
    jointPets: actors.map(actor => actor.jointPet ?? null),
    carries: actors.map(actor => actor.carries?.map(item => [
      item.phase, item.segment.skillId, item.segment.componentKey, item.segment.component.ratio,
      item.segment.component.hits, item.segment.component.element, item.segment.cooldownMs,
      item.segment.hitCooldownMs, item.segment.durationMs, item.segment.energyCost, item.segment.heals,
      item.segment.parts?.map(part => [part.componentKey, part.component.ratio, part.component.hits, part.consume, part.produce]),
    ]) ?? null),
  });
}

function EffectEditor({ effects, onChange, data }: {
  effects: RotationCustomEffect[];
  onChange: (effects: RotationCustomEffect[]) => void;
  data: RotationData | null;
}) {
  const presets = data?.abyssBuffs ?? [];
  const elementKinds = new Set<RotationEffectKind>(["vulnerabilityElement", "overloadElement"]);
  const update = (id: string, patch: Partial<RotationCustomEffect>) => onChange(effects.map(effect => effect.id === id ? { ...effect, ...patch } : effect));
  const addPreset = (id: string) => {
    const preset = presets.find(item => item.id === id);
    if (!preset || effects.some(e => e.presetId === id && e.kind === 'abyss')) return;
    const effect: RotationCustomEffect = {
      id: newId("effect"), name: preset.name, scope: "team",
      kind: 'abyss', value: 0, durationMs: 0, stacks: 1, presetId: preset.id, description: preset.text,
    };
    onChange([...effects, effect]);
  };
  const scopeOptions = [
    { value: "team", label: "全队" },
    { value: "actor", label: "单个角色" },
    { value: "enemy", label: "敌方" },
  ];
  const actorOptions = [0, 1, 2].map(i => ({ value: String(i), label: i === 0 ? "主控" : `队友 ${i}` }));
  return <div className="rotation-effects">
    <div className="rotation-inline-actions">
      <DetailSelect
        value=""
        title="深渊增益预设"
        placeholder="从深渊增益添加…"
        searchPlaceholder="搜索深渊增益名称、效果或触发条件"
        emptyText="没有匹配的深渊增益"
        clearOption={null}
        options={presets.map(preset => ({
          value: preset.id,
          name: preset.name,
          description: preset.text,
          keywords: `深渊 增益 效果 ${preset.effect ? effectKindLabel(preset.effect.kind) : "触发条件"}`,
          icon: <span className="fx-icon r4 is-buff">{preset.name.slice(0, 1)}</span>,
        }))}
        onChange={(id) => { if (id) addPreset(id); }}
      />
      <button type="button" className="axis-mini" onClick={() => onChange([...effects, {
        id: newId("effect"), name: "自定义效果", scope: "team", kind: "damage", value: 10, durationMs: 0, stacks: 1,
      }])}>添加自定义效果</button>
    </div>
    {effects.length === 0 && <p className="muted rotation-empty">未添加自定义 Buff / Debuff。展开「从深渊增益添加」可搜索全部 {presets.length} 条深渊增益并查看完整效果与触发条件；也可手动添加自定义效果。</p>}
    {effects.map(effect => <div key={effect.id} className="rotation-effect-row">
      <input className="rotation-name-input" value={effect.name} onChange={(event) => update(effect.id, { name: event.target.value })} aria-label="效果名称" />
      <Combobox
        compact
        className="rotation-effect-combo"
        ariaLabel="作用对象"
        value={effect.kind === 'abyss' ? 'preset' : effect.scope}
        options={effect.kind === 'abyss' ? [{ value: 'preset', label: '按预设条件' }, ...scopeOptions] : scopeOptions}
        onChange={(value) => value !== 'preset' && update(effect.id, { scope: value as RotationCustomEffect["scope"],
          ...(effect.kind === 'abyss' && value !== 'preset' ? { kind: 'damage', value: 0, presetId: undefined, description: undefined } : {}),
          ...(value === 'actor' ? { actor: effect.actor ?? 0 } : {}),
          ...(value !== 'enemy' && effect.kind === 'butterflyReduction' ? { kind: 'damage', value: 0 } : {}) })}
      />
      {effect.kind !== 'abyss' && <>
      {effect.scope === "actor" && <Combobox
        compact
        className="rotation-effect-combo"
        ariaLabel="角色"
        value={String(effect.actor ?? 0)}
        options={actorOptions}
        onChange={(value) => update(effect.id, { actor: Number(value) })}
      />}
      <Combobox
        compact
        className="rotation-effect-combo rotation-effect-kind"
        ariaLabel="效果类型"
        value={effect.kind}
        options={EFFECT_KINDS.filter(kind => kind.value !== 'butterflyReduction' || effect.kind === kind.value ||
          !effects.some(other => other.kind === kind.value)).map(kind => ({ value: kind.value, label: kind.label }))}
        onChange={(value) => update(effect.id, { kind: value as RotationEffectKind,
          ...(value === 'butterflyReduction' ? { scope: 'enemy', value: 0, durationMs: 0, stacks: 1 } : {}) })}
      />
      {elementKinds.has(effect.kind) && <Combobox
        compact
        className="rotation-effect-combo"
        ariaLabel="元素"
        value={effect.element ?? "无"}
        options={["无", "火", "风", "地", "木", "冰", "水", "雷", "光", "暗"].map(element => ({ value: element, label: element }))}
        onChange={(value) => update(effect.id, { element: value })}
      />}
      <NumberField className="rotation-inline-field" label="数值" min={-Number.MAX_VALUE} step={0.01} value={effect.value} onChange={value => update(effect.id, { value: Number(value) || 0 })} />
      <NumberField className="rotation-inline-field" label="持续秒" step={0.001} value={effect.durationMs / 1000} onChange={value => update(effect.id, { durationMs: Math.max(0, Math.round((Number(value) || 0) * 1000)) })} />
      <NumberField className="rotation-inline-field" label="层数" min={1} value={effect.stacks} onChange={value => update(effect.id, { stacks: Math.max(1, Math.round(Number(value) || 1)) })} />
      </>}
      <button type="button" className="axis-tab-close" aria-label={`删除效果 ${effect.name}`} onClick={() => onChange(effects.filter(item => item.id !== effect.id))}>×</button>
      {effect.kind === 'butterflyReduction' && <p className="rotation-effect-desc">仅对两管血的森彩灵蝶生效。每只进入第二管血后独立计时，减伤计入特殊抗性，叠层上限 95%。数值和持续秒数均大于 0 时才参与模拟。</p>}
      {effect.description && <p className="rotation-effect-desc">{effect.description}{effect.kind === 'abyss' && abyssLimit(effect.presetId ?? '')}</p>}
    </div>)}
  </div>;
}

function EnemyEditor({ enemies, breaks, waves, onChange, onEdit, data }: {
  enemies: Enemy[];
  breaks: Record<string, EnemyBreak>;
  waves: RotationWave[];
  onChange: (waves: RotationWave[]) => void;
  onEdit: () => void;
  data: RotationData | null;
}) {
  const updateWave = (waveId: string, patch: Partial<RotationWave>) => { onEdit(); onChange(waves.map(wave => wave.id === waveId ? { ...wave, ...patch } : wave)); };
  const updateEnemy = (waveId: string, enemyId: string, patch: Partial<RotationEnemy>) => {
    onEdit();
    onChange(waves.map(wave => wave.id === waveId ? {
      ...wave, enemies: wave.enemies.map(enemy => enemy.id === enemyId ? { ...enemy, ...patch } : enemy),
    } : wave));
  };
  return <div className="rotation-enemy-editor">
    {waves.map((wave, waveIndex) => <div key={wave.id} className="rotation-wave">
      <div className="rotation-wave-head">
        <b>第 {waveIndex + 1} 波</b>
        <NumberField className="rotation-inline-field" label="波次间隔" step={0.1} value={wave.gapMs / 1000}
          onChange={value => updateWave(wave.id, { gapMs: Math.max(0, Math.round((Number(value) || 0) * 1000)) })} />
        <span className="muted">秒</span>
        <button type="button" className="axis-mini" onClick={() => onChange(waves.filter(item => item.id !== wave.id))} disabled={waves.length <= 1}>删除波次</button>
      </div>
      {wave.enemies.length === 0 && <p className="muted rotation-empty">这个波次还没有敌人。</p>}
      {wave.enemies.map(enemy => <div key={enemy.id} className="rotation-enemy-card">
        <div className="rotation-enemy-head">
          <Combobox
            value={enemy.enemyId ?? ""}
            options={enemies.map(item => ({ value: item.id, enemyId: item.id, label: item.name, icon: item.icon, hint: `${item.category} · ${item.element}`, keywords: `${item.category} ${item.element}` }))}
            onChange={(id) => {
              const found = enemies.find(item => item.id === id);
              if (found) {
                const template = makeEnemy(found, enemy.level, breaks, data?.enemyPhases);
                updateEnemy(wave.id, enemy.id, { ...template, id: enemy.id });
              }
            }}
            emptyLabel="自定义敌人"
            placeholder="选择敌人"
            className="rotation-enemy-combo"
          />
          <button type="button" className="axis-mini rotation-enemy-delete" onClick={() => onChange(waves.map(item => item.id === wave.id ? { ...item, enemies: item.enemies.filter(x => x.id !== enemy.id) } : item))}>删除</button>
        </div>
        <div className="rotation-enemy-fields">
          <NumberField label="等级" min={1} max={enemies.find(item => item.id === enemy.enemyId)?.maxLevel} value={enemy.level} onChange={value => {
            const level = Math.max(1, Math.round(Number(value) || 1));
            const found = enemies.find(item => item.id === enemy.enemyId);
            if (found) {
              const t = makeEnemy(found, level, breaks, data?.enemyPhases);
              if (t.level !== enemy.level) updateEnemy(wave.id, enemy.id, { level: t.level, hp: t.hp, maxHp: t.maxHp, defense: t.defense, toughnessMax: t.toughnessMax, toughness: t.toughness, canBreak: t.canBreak });
            } else updateEnemy(wave.id, enemy.id, { level });
          }} />
          <NumberField label="生命" min={1} value={enemy.maxHp} onChange={value => {
            const maxHp = Math.max(1, Math.round(Number(value) || 1));
            // 修改生命值视为重新设定登场满血，实际生命与上限一起调整。
            updateEnemy(wave.id, enemy.id, { maxHp, hp: maxHp });
          }} />
          <NumberField label="防御" value={enemy.defense} onChange={value => updateEnemy(wave.id, enemy.id, { defense: Math.max(0, Number(value) || 0) })} />
          <NumberField label="架势上限" value={enemy.toughnessMax} onChange={value => {
            const toughnessMax = Math.max(0, Math.round(Number(value) || 0));
            updateEnemy(wave.id, enemy.id, { toughnessMax, toughness: toughnessMax, canBreak: toughnessMax > 0 });
          }} />
          <NumberField label="当前架势" max={enemy.toughnessMax} value={enemy.toughness} onChange={value => updateEnemy(wave.id, enemy.id, { toughness: Math.min(enemy.toughnessMax, Math.max(0, Math.round(Number(value) || 0))) })} />
          <NumberField label="元素抗 %" min={-100} step={0.01} value={enemy.elementResistance / 100} onChange={value => updateEnemy(wave.id, enemy.id, { elementResistance: Math.round(Number(value) * 100) })} />
          <NumberField label="特殊抗 %" min={-100} max={95} step={0.01} value={enemy.resistance / 100} onChange={value => updateEnemy(wave.id, enemy.id, { resistance: Math.round(Number(value) * 100) })} />
        </div>
        <div className="rotation-enemy-elements">
          <span className="battle-states-label">属性</span>
          <div className="rotation-element-picker" role="group" aria-label="敌人属性">
            {ELEMENTS.map(element => {
              const active = enemy.elements.includes(element);
              return <button
                key={element}
                type="button"
                className={`pill-toggle rotation-element-toggle${active ? " on" : ""}`}
                aria-pressed={active}
                aria-label={`${element}属性`}
                onClick={() => updateEnemy(wave.id, enemy.id, {
                  elements: active ? enemy.elements.filter(item => item !== element) : [...enemy.elements, element],
                })}
              >
                <img src={MARK_ICON[element]} alt="" loading="lazy" />
                {element}
              </button>;
            })}
          </div>
        </div>
        {(() => {
          const phase = enemyPhaseFor(enemy, data);
          return <div className="rotation-rage-plan" aria-label={`${enemy.name}狂暴阶段`}>
            <span className="battle-states-label">狂暴阶段</span>
            <div className="rotation-rage-lines">
              {enemy.canBreak && <span>破架势持续 {(phase.breakDurationMs ?? ROTATION_BREAK_MS) / 1000} 秒{!phase.breakDurationMs && "（按常见时长估算）"}，结束后恢复架势。</span>}
              {enemy.canBreak && phase.joint && data?.joint && <span>星结合击（推算）：剩余架势降至 {phase.joint.points.map(point => `${point / 100}%`).join("、")} 时提示，{data.joint.timerMs / 1000} 秒内可用一次。奇波额外削减按架势上限 × {phase.joint.toughnessRate / 100}% × 奇波击破比例估算。</span>}
              {phase.rageStages.length === 0 && <span className="muted">
                解包配置：{phase.hpBars.length} 条血条（权重 {phase.hpBars.join(" : ")}），无额外狂暴阶段，不自动进入狂暴。
              </span>}
              {phase.rageStages.map(stage => {
                if (stage.trigger === "start") return <span key={stage.id}>
                  <b>{stage.name}</b> · 敌人包固定特性，战斗开始即生效。{stage.description}
                </span>;
                const ratio = stage.thresholdRatio ?? 0;
                const taken = Math.max(0, Math.min(1, 1 - ratio));
                return <span key={stage.id}>
                  第 {stage.barIndex} 条血条耗尽（累计伤害 {(taken * 100).toFixed(1)}% / 剩余总生命 {(ratio * 100).toFixed(1)}%；血条权重 {phase.hpBars.join(" : ")}）→ <b>{stage.name}</b>。{stage.description}
                  {stage.temporaryReduction && '减伤比例和持续时间待确认，默认只标记触发。可在自定义效果中选择「森彩灵蝶转阶段减伤 %」模拟。'}
                </span>;
              })}
            </div>
          </div>;
        })()}
        <p className="muted rotation-empty">破架势按来源破韧值 × 技能破韧倍率 × 架势破坏效率逐击扣减；狂暴阶段按解包血条权重与固定特性自动判定。</p>
      </div>)}
      <div className="rotation-wave-actions">
        <button type="button" className="axis-mini" onClick={() => {
          onEdit();
          const found = enemies[0];
          if (found) onChange(waves.map(item => item.id === wave.id ? { ...item, enemies: [...item.enemies, makeEnemy(found, 60, breaks, data?.enemyPhases)] } : item));
        }}>+ 添加敌人</button>
      </div>
    </div>)}
    <div className="rotation-wave-actions">
      <button type="button" className="axis-mini" onClick={() => onChange([...waves, newWave()])}>+ 添加波次</button>
    </div>
  </div>;
}

// 自动招式仍在原施放计划中用于还原旧轴，不再提供单独添加的入口。
function editableSkill(skill:ParsedSkill) {
  if (!skill.damage.some(d=>d.spiritMoves)) return skill;
  return {...skill,damage:skill.damage.filter(d=>!d.summon),legacyDamage:[...(skill.legacyDamage??[]),...skill.damage.filter(d=>d.summon)]};
}

function SkillColumns({ actors, onAdd, iconOf }: {
  actors: ActorView[];
  onAdd: (actor: number, skill: ParsedSkill, component: DamageComponent) => void;
  iconOf: (skillId: string) => string | null | undefined;
}) {
  return <Panel className="build-skills rotation-skill-panel" title="技能段伤害" extra={<span className="muted" style={{ fontWeight: 400, fontSize: 10 }}>· 点击「加入轴」追加到输出轴</span>}>
    <div className="team-row rotation-skill-columns" aria-label="三名角色技能段">
      {[0, 1, 2].map(index => {
        const actor = actors.find(item => item.index === index);
        return <div key={index} className="member-card rotation-skill-card">
          <div className="member-head"><span className="member-role">{index === 0 ? "主控" : `队友 ${index}`} · 技能段</span><b>{actor?.name ?? "未选择角色"}</b></div>
          {(!actor || actor.parsed.length === 0) && <p className="muted rotation-empty">当前角色没有可添加的技能段。</p>}
          {actor?.parsed.map(skill => <SkillDamageCard
            key={skill.id}
            skill={editableSkill(skill)}
            icon={iconOf(skill.id)}
            onAdd={(selectedSkill, component) => onAdd(actor.index, selectedSkill, component)}
          />)}
        </div>;
      })}
    </div>
  </Panel>;
}

type SkillStatusActor = {
  index: number;
  label: string;
  star?: { title: string; icon: string | null | undefined };
  ult?: { title: string; icon: string | null | undefined; energyCost: number };
  pet?: { title: string; icon: string | null | undefined; energyCost: number };
};

function RowDetail({ row, statusActors }: { row: RotationRow | undefined; statusActors: SkillStatusActor[] }) {
  if (!row) return <div className="rotation-detail-empty muted">展开左侧输出轴并点击任意段，这里显示该时刻的敌人状态、破韧、狂暴与生效中的增益。</div>;
  const before = row.marksBefore ?? row.marks;
  const changes = markChanges(before, row.marks);
  const skillStates = statusActors.flatMap(actor => {
    const state = row.skillStates?.find(item => item.actor === actor.index);
    const energy = row.energy?.[actor.index];
    if (!state || !energy) return [];
    const chips: ReactNode[] = [];
    const chip = (
      kind: "star" | "ult" | "pet", icon: string | null | undefined, title: string,
      remainingMs: number, energyOk: boolean, energyText?: string,
    ) => {
      const cooling = remainingMs > 0;
      const ready = !cooling && energyOk;
      const stateText = [
        cooling ? `冷却 ${fmtTime(remainingMs)}` : energyOk ? "可用" : "能量不足",
        energyText,
      ].filter(Boolean).join(" · ");
      return <span key={`${actor.index}:${kind}`} className={`rotation-skill-chip ${cooling ? "cooling" : energyOk ? "ready" : "low"}`}
        data-kind={kind} data-actor={actor.index} data-ready={ready ? "true" : "false"}>
        {icon ? <img className="skill-icon" src={icon} alt="" loading="lazy" />
          : <span className="rotation-skill-chip-fallback" aria-hidden="true">{title.slice(0, 1)}</span>}
        <span className="rotation-skill-chip-main">
          <span className="rotation-skill-chip-title">{title}</span>
          <span className="rotation-skill-chip-state">{stateText}</span>
        </span>
      </span>;
    };
    if (actor.star && state.starSkillId) {
      const charges = state.starMaxCharges && state.starMaxCharges > 1 ? `充能 ${state.starCharges}/${state.starMaxCharges}` : undefined;
      chips.push(chip("star", actor.star.icon, actor.star.title, state.starRemainingMs, true, charges));
    }
    if (actor.ult && state.ultSkillId) {
      chips.push(chip("ult", actor.ult.icon, actor.ult.title, state.ultRemainingMs,
        energy.hero + 1e-9 >= actor.ult.energyCost, `星决 ${energy.hero}/${energy.heroMax}`));
    }
    if (actor.pet && state.petSkillId) {
      chips.push(chip("pet", actor.pet.icon, actor.pet.title, state.petRemainingMs,
        energy.pet + 1e-9 >= actor.pet.energyCost, `奇波 ${energy.pet}/${energy.petMax}`));
    }
    if (!chips.length) return [];
    return [<div key={actor.index} className="rotation-skill-status-group">
      <span className="rotation-skill-owner">
        <span className="muted">{actor.index === 0 ? "主控" : `队友 ${actor.index}`}</span>
        <b>{actor.label}</b>
      </span>
      <div className="rotation-skill-chips">{chips}</div>
    </div>];
  });
  return <div className="rotation-row-detail">
    <div className="rotation-detail-meta">
      <span>时刻 <b>{fmtTime(row.timeMs)}</b></span>
      <span>开始 {fmtTime(row.startMs)} · {row.chainMs + 1 < row.durationMs
        ? `衔接 ${fmtTime(row.chainMs)}（动作完整 ${fmtTime(row.durationMs)}）`
        : `动作 ${fmtTime(row.durationMs)}`}</span>
      <span>{row.actorName} · {row.skillTitle} · {row.componentName}{row.hitTotal ? ` · 第 ${row.hit}/${row.hitTotal} 击` : ""}</span>
      {row.carry && <span className="combat-label warn">切换触发 · {row.carry === "enter" ? "入场" : "离场"}星携技</span>}
      {row.skipped && <span className="t-gap">{row.skipped}</span>}
    </div>
    <div className="rotation-enemy-snapshots">
      {row.enemies.map(enemy => <div key={`${enemy.wave}:${enemy.id}`} className={`rotation-enemy-snapshot ${enemy.broken ? "broken" : ""} ${enemy.enraged ? "enraged" : ""}`}>
        <div className="rotation-snapshot-head">
          <span>W{enemy.wave + 1} · {enemy.name}</span>
          <span className="muted">血条 {enemy.barIndex + 1}/{enemy.barCount}</span>
          <span className="muted">{enemy.alive ? "存活" : "已击杀"}</span>
          {enemy.enraged && <span className="combat-label warn">{enemy.enrageName ?? "狂暴"}{enemy.rageRemainingMs !== undefined && ` · 自定义减伤 ${enemy.rageReduction}% · 剩余 ${fmtTime(enemy.rageRemainingMs)}`}</span>}
          {enemy.rageTriggered && !enemy.enraged && <span className="combat-label warn">已触发狂暴 · 减伤待确认，未计入</span>}
          {enemy.broken && <span className="combat-label warn">已破韧 · 剩余 {fmtTime(enemy.brokenRemainingMs)}</span>}
          {!!enemy.jointRemainingMs && <span className="combat-label ok">星结合击机会（推算） · 剩余 {fmtTime(enemy.jointRemainingMs)}</span>}
        </div>
        {enemy.enraged && enemy.enrageDescription && <p className="rotation-enrage-desc muted">{enemy.enrageDescription}</p>}
        <div className="rotation-bar-row"><span>生命</span><div className="rotation-bar"><i style={{ width: `${Math.max(0, Math.min(100, enemy.hp / Math.max(1, enemy.maxHp) * 100))}%` }} /></div><b>{fmtNum(enemy.hp)} / {fmtNum(enemy.maxHp)}</b></div>
        {enemy.toughnessMax > 0 && <div className="rotation-bar-row"><span>架势</span><div className="rotation-bar toughness"><i style={{ width: `${Math.max(0, Math.min(100, enemy.toughness / Math.max(1, enemy.toughnessMax) * 100))}%` }} /></div><b>{fmtNum(enemy.toughness)} / {fmtNum(enemy.toughnessMax)}</b></div>}
      </div>)}
    </div>
    <div className="rotation-buffs-snapshot">
      <div className="rotation-detail-subtitle">当前生效 Buff / Debuff</div>
      {row.buffs.length === 0 ? <span className="muted">当前无生效中的 Buff / Debuff</span> : row.buffs.map(buff => <div key={buff.id} className="rotation-buff-line">
        <span>{buff.name}</span>
        <span className="muted">层数 {buff.stacks} · 剩余 {buff.remainingMs === null ? "全程" : fmtTime(buff.remainingMs)}</span>
      </div>)}
    </div>
    <div className="rotation-marks-snapshot rotation-mark-ledger">
      <div className="rotation-detail-subtitle">本段印记变化与持有</div>
      <div className="rotation-mark-change-row">
        <span className="rotation-mark-change-list">
          {changes.length ? <MarkChangeChips changes={changes} /> : <span className="muted">本段无印记变化</span>}
        </span>
        <HeldMarks marks={row.marks} />
      </div>
    </div>
    {skillStates.length > 0 && <div className="rotation-skill-status-section">
      <div className="rotation-detail-subtitle">技能冷却与能量</div>
      <div className="rotation-skill-status-grid">{skillStates}</div>
    </div>}
  </div>;
}

function HitExplanation({row}: {row: RotationRow}) {
  const calculations = row.calculations ?? [];
  return (
    <>
      {calculations.map((calc, calcIndex) => <span key={`${calc.wave}:${calc.enemyName}:${calcIndex}`}>
        <b className="dmg-steps-note">W{calc.wave + 1} · {calc.enemyName}{calc.actual < calc.expected ? ` · 按剩余生命截断入账 ${fmtNum(calc.actual)}` : ""}</b>
        {calc.snapshotMs!==undefined && <span className="dmg-steps-note">按 {fmtTime(calc.snapshotMs)} 施加时的面板和目标状态估算{row.derived==='火印记灼烧'?'，每枚火印记每秒按 10% 火超限计算，共 6 跳':calc.outcomes?'，每跳按累计期望取整后的差额入账':''}。</span>}
        <span className="muted">{calc.snapshotMs!==undefined?'施加时':'生效'}效果：{(calc.buffs ?? row.buffs).map(buff => buff.name).join('、') || '无自定义 Buff / Debuff'}</span>
        {calc.jointBreak !== undefined && <span className="dmg-steps-note">奇波合击额外削减架势 {fmtNum(calc.jointBreak)}（推算，按剩余架势封顶）</span>}
        {calc.rageReduction !== undefined && <span className="dmg-steps-note">森彩灵蝶狂暴 · 自定义减伤 {calc.rageReduction}% 已计入通用增伤中的抗性</span>}
        {calc.outcomes ? <>
          <b className="dmg-steps-note">按触发概率加权估算 · 期望 {fmtNum(calc.expected)}</b>
          {calc.outcomes.map((o,i)=><span key={i}><span className="muted">{Number((o.probability*100).toFixed(3))}% · {o.labels.join('、') || '基础分支'}</span>
            <DamageSteps result={o.result} overloadCritRate={(calc.panel['231'] ?? 0)/1e4} /></span>)}
        </> : <DamageSteps result={calc.result} explanation={calc.explanation} overloadCritRate={(calc.panel["231"] ?? 0) / 1e4} />}
      </span>)}
    </>
  );
}

const HitRow = memo(function HitRow({row, selected, onSelect}: {
  row: RotationRow; selected: boolean; onSelect: (index: number) => void;
}) {
  const tone = elementTone(row.element);
  const calculations = row.calculations ?? [];
  return <div
    className={`axis-result-row rotation-detail-row${row.skipped ? " bad" : ""}${selected ? " is-selected" : ""}`}
    onClick={() => onSelect(row.index)}>
    <span className="axis-result-order">{row.index + 1}</span>
    <span className="axis-result-name">{row.actorName} · {row.skillTitle} · {row.componentName}{row.hitTotal ? ` · 第 ${row.hit}/${row.hitTotal} 击` : ""}</span>
    <span className={`axis-result-element ${tone ? `skill-text-${tone}` : "muted"}`}>{row.element}</span>
    <span className="axis-result-damage">{row.skipped ? "未触发" : fmtNum(row.damage)}</span>
    <span className="axis-result-marks">
      <span className="muted">{fmtTime(row.startMs)} → {fmtTime(row.endMs)}{row.chainMs + 1 < row.durationMs ? ` · 衔接点（动作 ${fmtTime(row.durationMs)}）` : ""}</span>
      <MarkChangeChips changes={markChanges(row.marksBefore ?? row.marks, row.marks)} />
      <HeldMarks marks={row.marks} />
      {row.skipped ? (
        <Term tip="" content={<span className="dmg-steps">
          <b className="dmg-steps-note">{row.skipped} · 本段期望伤害 0</b>
          <span>本段未触发命中、伤害与产印。</span>
        </span>}>
          <button type="button" className="axis-result-calc">查看计算过程</button>
        </Term>
      ) : calculations.length > 0 ? (
        <Term tip="" content={<HitExplanation row={row} />}>
          <button type="button" className="axis-result-calc">查看计算过程</button>
        </Term>
      ) : null}
    </span>
  </div>;
});

function RotationDetails({simulation, entries, rows, groups, statusActors}: {
  simulation: RotationSimulation | null; entries: AxisShareEntry[]; rows: AxisLedgerRow[];
  groups: AxisGroup[]; statusActors: SkillStatusActor[];
}) {
  const [selectedRowIndex, setSelectedRowIndex] = useState(0);
  useEffect(() => setSelectedRowIndex(0), [simulation]);
  const selectedRow = simulation?.rows[selectedRowIndex] ?? simulation?.rows[0];
  return (
    <Panel className="build-settlement rotation-detail-panel" title="输出轴详细">
      <div className="rotation-detail-split">
        <div className="rotation-detail-left">
          {simulation ? <>
            <div className="rotation-detail-summary">
              <span>总伤 <b>{fmtNum(simulation.totalDamage)}</b></span>
              <span>用时 <b>{fmtTime(simulation.killTimeMs)}</b></span>
              <span>共 <b>{simulation.rows.length}</b> 击</span>
              {simulation.killed ? <span className="combat-label ok">已击杀全部敌人</span> : <span className="combat-label warn">未击杀{simulation.invalidReason ? `：${simulation.invalidReason}` : ""}</span>}
            </div>
            <AxisShareSummary entries={entries} rows={rows} groups={groups} />
            <AxisResultList rows={simulation.rows} renderRow={row => <HitRow key={row.index} row={row}
                selected={selectedRow?.index === row.index} onSelect={setSelectedRowIndex} />} />
          </> : <p className="muted">当前没有可结算的输出轴或敌人配置。</p>}
        </div>
        <div className="rotation-detail-right">
          <RowDetail row={selectedRow} statusActors={statusActors} />
        </div>
      </div>
    </Panel>
  );
}

export default function Rotation() {
  const [data, setData] = useState<LoadoutData | null>(null);
  const [skillsMap, setSkillsMap] = useState<HeroSkillsMap | null>(null);
  const [petMap, setPetMap] = useState<PetSkillsMap | null>(null);
  const [petBuildData, setPetBuildData] = useState<PetBuildData | null>(null);
  const [soulData, setSoulData] = useState<SoulessenceData | null>(null);
  const [heroSegments, setHeroSegments] = useState<HeroSegmentBundle | null>(null);
  const [enemies, setEnemies] = useState<Enemy[]>([]);
  const [enemyBreak, setEnemyBreak] = useState<Record<string, EnemyBreak>>({});
  const [rotationData, setRotationData] = useState<RotationData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [team, setTeam] = useState<Member[] | null>(null);
  const [lockedTeammates, setLockedTeammates] = useState<[string | null, string | null]>([null, null]);
  const [lockedPets, setLockedPets] = useState<[string | null, string | null, string | null]>([null, null, null]);
  const [skillSelections, setSkillSelections] = useState<HeroSkillSelections>({});
  const [waves, setWaves] = useState<RotationWave[]>([]);
  const [effects, setEffects] = useState<RotationCustomEffect[]>([]);
  const savedAxis = useMemo(() => readRotationAxisShare(), []);
  const [axis, setAxis] = useState<AxisSegmentState[]>(() => savedAxis?.segments ?? []);
  const [axisGroups, setAxisGroups] = useState<AxisGroup[]>(() => savedAxis?.groups ?? []);
  const [ready, setReady] = useState(false);
  const [solving, setSolving] = useState(false);
  const [solveMsg, setSolveMsg] = useState("");
  const [solveError, setSolveError] = useState("");
  const [solutions, setSolutions] = useState<RotationSolution[]>([]);
  const [appliedRank, setAppliedRank] = useState(0);
  const [axisIoOpen, setAxisIoOpen] = useState(false);
  const [axisIoText, setAxisIoText] = useState("");
  const [axisIoHint, setAxisIoHint] = useState("");
  const [favorability, setFavorability] = useState<AxisShare["favorability"]>(() => savedAxis?.favorability);
  const solveVersion = useRef(0);
  const solveController = useRef<AbortController | null>(null);
  const restoreSolveRef = useRef<SavedRotationSolve | null>(null);
  const solveKeyRef = useRef<string | null>(null);
  const heroGrades = useHeroGrades();

  useEffect(() => {
    const enemyData = loadEnemyBreak().catch(error => { if (error instanceof DataVersionError) throw error; return {}; });
    Promise.all([
      loadLoadout(), loadHeroSkills(), loadPetSkills(), loadEnemies(), loadPetBuildData(), loadSoulessence(),
      loadHeroSegments(), enemyData, loadRotationData(),
    ]).then(([loadout, skills, pets, enemyList, builds, souls, segments, breaks, rotation]) => {
      setData(loadout); setSkillsMap(skills);
      setPetMap(pets); setPetBuildData(builds);
      if (!segments) throw new Error('角色动作数据加载失败，请刷新重试。');
      setSoulData(souls); setHeroSegments(segments); setEnemies(enemyList); setEnemyBreak(breaks); setRotationData(rotation);
      const fallback = loadout.heroes.find(h => h.id === "107001")?.id ?? loadout.heroes[0]?.id ?? "";
      const restored = savedAxis && loadout.heroes.some(h => h.id === savedAxis.heroId) ? savedAxis.heroId : fallback;
      const own = loadTeamConfig('rotation');
      const validOwn = own && own.every(member => !member.heroId || loadout.heroes.some(h => h.id === member.heroId));
      const initialTeam = validOwn ? own.map(m => ({ ...m, grade: gradeFor(m.heroId) })) : [newMember(restored), newMember(""), newMember("")];
      setTeam(initialTeam);
      // 锁定与角色/奇波卡双向对应：以恢复出的队伍槽位为准。
      setLockedTeammates([initialTeam[1]?.heroId || null, initialTeam[2]?.heroId || null]);
      setLockedPets([initialTeam[0]?.pet ?? null, initialTeam[1]?.pet ?? null, initialTeam[2]?.pet ?? null]);
      const savedSolve = rotationSolveStore.get();
      const savedTarget = rotationTargetStore.get();
      const targetFromSave = !!savedTarget && savedTarget.waves.length > 0;
      const targetWaves = targetFromSave ? savedTarget.waves : savedSolve?.waves ?? [];
      if (targetWaves.length > 0) {
        setWaves(hydrateEnemyPhases(targetWaves, rotation.enemyPhases));
        const savedEffects = targetFromSave ? savedTarget.effects : savedSolve?.effects ?? [];
        setEffects(savedEffects.map(effect => {
          if (!effect.presetId || effect.kind === 'abyss') return effect;
          const preset = rotation.abyssBuffs.find(item => item.id === effect.presetId);
          const legacy = Number(/([\d.]+)%/.exec(preset?.text ?? '')?.[1]);
          // 仅迁移旧版自动填入的数值。已经手改的参数作为自定义效果保留。
          if (preset && effect.scope === 'team' && !effect.durationMs && effect.stacks === 1 &&
            (effect.value === 0 || (['damage', 'efficiency'].includes(effect.kind) && effect.value === legacy))) {
            return { ...effect, kind: 'abyss', value: 0, description: preset.text };
          }
          return { ...effect, presetId: undefined };
        }));
      } else {
        const def = enemyList.find(e => e.name === "迅狼") ?? enemyList[0];
        if (def) setWaves([{ id: newId("wave"), name: "波次 1", enemies: [makeEnemy(def, 60, breaks, rotation.enemyPhases)], gapMs: 1000 }]);
      }
      setSkillSelections(rotationSkillStore.get() ?? savedSolve?.skillSelections ??
        (savedAxis && restored === savedAxis.heroId && savedAxis.skillLevels ? { [restored]: savedAxis.skillLevels } : {}));
      restoreSolveRef.current = savedSolve;
      setReady(true);
    }).catch(error => setErr(String(error)));
  }, [savedAxis]);

  const mainHeroId = team?.[0]?.heroId ?? "";
  useEffect(() => {
    setTeam(t => (t ? t.map(m => (m.heroId && (heroGrades[m.heroId] ?? 0) !== m.grade ? { ...m, grade: heroGrades[m.heroId] ?? 0 } : m)) : t));
  }, [heroGrades]);
  useEffect(() => {
    // 主控换成与已锁队友同角色时解除冲突锁定，避免不可满足的约束。
    setLockedTeammates(previous => previous.some(id => id && id === mainHeroId)
      ? previous.map(id => id === mainHeroId ? null : id) as [string | null, string | null]
      : previous);
  }, [mainHeroId]);
  useEffect(() => {
    if (!data) return;
    // 配队锁定与右侧角色/奇波卡双向同步：选角色/奇波即填入卡片，选「不锁定」即清空对应卡片。
    setTeam(current => {
      if (!current) return current;
      let changed = false;
      const next = current.map((member, index) => {
        let picked = member;
        if (index > 0) {
          const lockedHero = lockedTeammates[index - 1] ?? "";
          if (picked.heroId !== lockedHero) {
            picked = { ...newMember(lockedHero), pet: picked.pet, ...(picked.petBuild ? { petBuild: picked.petBuild } : {}) };
            changed = true;
          }
        }
        const lockedPet = lockedPets[index] ?? null;
        if (picked.pet !== lockedPet) {
          picked = { ...picked, pet: lockedPet, petBuild: undefined };
          changed = true;
        }
        return picked;
      });
      return changed ? next : current;
    });
  }, [data, lockedTeammates, lockedPets]);
  useEffect(() => {
    if (!ready || !team || !mainHeroId) return;
    saveTeamConfig('rotation', team);
  }, [ready, team, mainHeroId]);
  useEffect(() => {
    if (!ready) return;
    rotationTargetStore.set({ waves, effects });
  }, [ready, waves, effects]);

  useEffect(() => {
    if (!ready || !mainHeroId) return;
    rotationSkillStore.set(skillSelections);
    saveRotationAxisShare({
      version: 1, heroId: mainHeroId, heroName: skillsMap?.[mainHeroId]?.name,
      skillLevels: skillSelections[mainHeroId], favorability, segments: axis, groups: axisGroups,
    });
  }, [ready, mainHeroId, skillsMap, skillSelections, favorability, axis, axisGroups]);

  const petOptions = useMemo(() => {
    if (!petMap) return [];
    return Object.entries(petMap).map(([id, pet]) => ({
      value: id, label: pet.name, hint: pet.element, icon: `/data/media/pets/${id}.webp`,
    })).sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
  }, [petMap]);

  const actorViews = useMemo<ActorView[]>(() => {
    if (!data || !team || !skillsMap || !soulData || !petBuildData || !rotationData || !heroSegments) return [];
    return buildActorViews(team, data, skillsMap, petMap ?? {}, petBuildData, soulData, heroSegments, skillSelections, rotationData, favorability);
  }, [data, team, skillsMap, petMap, soulData, petBuildData, rotationData, heroSegments, skillSelections, favorability]);

  const allParsed = useMemo(() => actorViews.flatMap(actor => actor.parsed.map(editableSkill)), [actorViews]);
  const rotationParsed = useMemo(() => [...allParsed, IDLE_SKILL], [allParsed]);
  const actionMeta = useMemo(() => {
    if (!rotationData || !skillsMap) return new Map<string, ActionMeta>();
    const map = buildActionMeta(actorViews, rotationData, skillsMap, skillSelections);
    map.set(IDLE_COMPONENT_KEY, {
      actor: -1, ownerName: "空闲", source: "idle", skillId: IDLE_SKILL_ID, skillTitle: IDLE_SKILL.title,
      panel: {}, heroLevel: 100, selfMods: {}, durationMs: 0, chainMs: 0, cooldownMs: 0,
      energyCost: 0, energyPool: "hero",
    });
    return map;
  }, [actorViews, rotationData, skillsMap, skillSelections]);

  const castPlans = useMemo(() => {
    if (!rotationData || !skillsMap || !petBuildData) return [];
    return actorViews.flatMap(actor => buildCastPlans(actor.index, actor.parsed, key => actionMeta.get(key), skill => {
      const heroSkill = skillsMap[actor.member.heroId]?.skills.find(item => item.id === skill.id);
      const rec = heroSkill ? selectedSkillLevel(heroSkill, skillSelections[actor.member.heroId]) : undefined;
      return {
        description: rec?.description ?? skill.description,
        cooldownSeconds: rec?.cooldownSeconds,
        energyCost: rec?.energyCost,
        heals: skill.heal.length > 0,
      };
    }));
  }, [actorViews, actionMeta, skillsMap, petBuildData, rotationData, skillSelections]);
  const planPartMap = useMemo(() => {
    const map = new Map<string, { plan: RotationCastPlan; index: number }>();
    for (const plan of castPlans) {
      plan.parts.forEach((part, index) => map.set(`${plan.actor}:${part.componentKey}`, { plan, index }));
    }
    return map;
  }, [castPlans]);

  const resolved = useMemo(() => {
    const result = resolveAxis(axis, rotationParsed);
    // 旧键可以由编译器映射到新行，但旧形态、参考行和失效技能不能从回放中静默消失。
    const unsupported = result.resolvedAxis.filter(item => !actionMeta.has(item.component.key));
    return { ...result, unresolvedAxis: [...result.unresolvedAxis, ...unsupported] };
  }, [axis, rotationParsed, actionMeta]);
  const segments = useMemo<RotationSegment[]>(() => {
    type Group = { plan: RotationCastPlan; startIndex: number; nextIndex: number; parts: RotationSegment[] };
    const out: RotationSegment[] = [];
    let current: Group | null = null;
    const flush = () => {
      if (!current) return;
      const plan = current.plan;
      const first = current.parts[0];
      out.push({
        id: `cast:${first.id}`, actor: plan.actor, componentKey: first.componentKey, component: first.component,
        skillTitle: plan.skillTitle, kind: plan.kind, panel: first.panel, heroLevel: first.heroLevel,
        consume: {}, produce: {}, delayMs: first.delayMs, targets: first.targets,
        durationMs: plan.durationMs, chainMs: plan.chainMs, cooldownMs: plan.cooldownMs, hitCooldownMs: plan.hitCooldownMs,
        energyCost: plan.energyCost, energyPool: plan.energyPool,
        skillId: plan.skillId, source: plan.source, selfMods: first.selfMods, heals: plan.segment.heals,
        parts: plan.kind === '星结合击' ? current.parts.map(part => ({ ...part, skillId: plan.skillId, skillTitle: plan.skillTitle, consume: {}, produce: {} })) : current.parts,
        ...(current.startIndex > 0 ? { prerequisiteMissing: plan.firstPartName } : {}),
      });
      current = null;
    };
    const byId = new Map(resolved.resolvedAxis.map(item => [item.id, item]));
    for (const segment of axis) {
      const found = byId.get(segment.id);
      if (!found) continue;
      const meta = actionMeta.get(found.component.key);
      if (!meta) continue;
      const part: RotationSegment = {
        id: segment.id, actor: meta.actor, componentKey: segment.componentKey, component: found.component,
        skillTitle: meta.skillTitle, kind: found.component.category, panel: meta.panel, heroLevel: meta.heroLevel,
        consume: segment.consume, produce: segment.produce, delayMs: segment.delayMs ?? 0,
        keepPetMarks: segment.keepPetMarks,
        targets: segment.hits ?? 1, durationMs: meta.durationMs, chainMs: meta.chainMs, cooldownMs: meta.cooldownMs,
        hitCooldownMs: meta.hitCooldownMs ?? meta.cooldownMs,
        energyCost: meta.energyCost, energyPool: meta.energyPool,
        skillId: meta.skillId, source: meta.source, selfMods: meta.selfMods,
      };
      if (part.component.balanceStage) {
        const timing=planPartMap.get(`${meta.actor}:${found.component.key}`)?.plan;
        if (timing) part.durationMs=part.chainMs=timing.durationMs;
      }
      if (meta.actor < 0 || meta.source === 'idle') {
        flush();
        out.push(part);
        continue;
      }
      const currentPlan:RotationCastPlan|undefined=(current as Group|null)?.plan;
      const paymentIndex:number=(found.component.mark || found.component.markParent) && currentPlan?.actor===meta.actor
        ? currentPlan.parts.findIndex(p=>p.componentKey===found.component.key) : -1;
      const info: {plan:RotationCastPlan;index:number}|undefined = currentPlan && paymentIndex>=0 ? {plan:currentPlan,index:paymentIndex} : planPartMap.get(`${meta.actor}:${found.component.key}`);
      if (!info) {
        flush();
        out.push(part);
        continue;
      }
      const samePayment = current && current.plan.id === info.plan.id && (found.component.mark || found.component.markParent)
        && info.index >= current.nextIndex;
      if (!current || current.plan.id !== info.plan.id || (!samePayment && current.nextIndex !== info.index)) {
        flush();
        current = { plan: info.plan, startIndex: info.index, nextIndex: info.index, parts: [] };
      }
      current.parts.push(part);
      current.nextIndex = info.index + 1;
    }
    flush();
    return out;
  }, [axis, resolved, actionMeta, planPartMap]);
  const flatSegments = useMemo(
    () => segments.flatMap(segment => segment.parts?.length ? segment.parts : [segment]),
    [segments],
  );

  const simulationActors = useMemo(() => {
    if (!skillsMap) return [];
    return buildSimulationActors(actorViews, castPlans, rotationData, skillsMap, skillSelections);
  }, [actorViews, castPlans, rotationData, skillsMap, skillSelections]);

  const autoActions = useMemo(() => selectAutoActions(actorViews, castPlans), [actorViews, castPlans]);
  const rotationSolveKey = useMemo(
    () => rotationSolveKeyFor(autoActions, waves, effects, { teammates: lockedTeammates, pets: lockedPets }, simulationActors),
    [autoActions, waves, effects, lockedTeammates, lockedPets, simulationActors],
  );

  const simulation = useMemo(() => {
    if (!data || !rotationData || segments.length === 0 || waves.length === 0 || simulationActors.length === 0 || resolved.unresolvedAxis.length) return null;
    return simulateRotation({
      segments, actors: simulationActors, waves, effects, data: rotationData,
      attributes: data.attributes,
      maxMs: ROTATION_TIME_LIMIT_MS, collectRows: true, strict: false,
    });
  }, [data, rotationData, segments, simulationActors, waves, effects, resolved]);

  const segmentById = useMemo(() => new Map(flatSegments.map(segment => [segment.id, segment])), [flatSegments]);
  const shareData = useMemo(() => {
    const entries: AxisShareEntry[] = [];
    const rows: AxisLedgerRow[] = [];
    if (!simulation) return { entries, rows };
    const axisById = new Map(axis.map(segment => [segment.id, segment]));
    for (const row of simulation.rows) {
      const segment = segmentById.get(row.segmentId);
      const component = row.calculations?.[0]?.result.component ?? segment?.component;
      if (!component) continue;
      entries.push({
        component,
        groupId: axisById.get(row.segmentId)?.groupId ?? null,
        skillTitle: row.skillTitle,
        rowNumber: row.index + 1,
      });
      rows.push({
        component,
        damage: row.damage,
        before: row.marksBefore ?? {},
        after: row.marks,
        failed: [],
        ok: !row.skipped,
      });
    }
    return { entries, rows };
  }, [simulation, segmentById, axis]); // axis groups only

  function cancelSolve() {
    solveVersion.current++;
    solveController.current?.abort();
    solveController.current = null;
  }
  function clearSolve() {
    cancelSolve();
    setSolving(false); setSolveMsg(""); setSolveError(""); setSolutions([]); setAppliedRank(0);
    rotationSolveStore.set(null);
  }
  useEffect(() => () => { cancelSolve(); }, []);
  useEffect(() => {
    if (!ready) return;
    if (solveKeyRef.current === null) {
      solveKeyRef.current = rotationSolveKey;
      const restored = restoreSolveRef.current;
      restoreSolveRef.current = null;
      if (restored) {
        const cached = restored.key === rotationSolveKey ? restoreRotationSolutions(restored, autoActions) : [];
        if (!cached.length) rotationSolveStore.set(null);
        else {
          setSolutions(cached);
          setAppliedRank(restored.appliedRank);
          setSolveMsg(restored.reason ?? '');
        }
      }
      return;
    }
    if (solveKeyRef.current === rotationSolveKey) return;
    solveKeyRef.current = rotationSolveKey;
    cancelSolve();
    setSolving(false); setSolveMsg(""); setSolveError(""); setSolutions([]); setAppliedRank(0);
    rotationSolveStore.set(null);
  }, [ready, rotationSolveKey, autoActions]);

  function handleAxisChange(next: AxisSegmentState[]) {
    if (solving) clearSolve();
    if (appliedRank) {
      setAppliedRank(0);
      rotationSolveStore.set(saved => saved && { ...saved, appliedRank: 0 });
    }
    setAxis(next);
  }
  function handleGroupsChange(next: AxisGroup[]) {
    setAxisGroups(next);
  }
  function clearSolveOnly() { clearSolve(); }
  function patchMember(index: number, patch: Partial<Member>) {
    clearSolveOnly();
    const current = team?.[index];
    if (patch.grade !== undefined && current?.heroId) setHeroGrade(current.heroId, patch.grade);
    const next = patch.heroId ? { ...patch, grade: gradeFor(patch.heroId) } : patch;
    setTeam(current => {
      if (!current) return current;
      if (next.heroId && current.some((member, i) => i !== index && member.heroId === next.heroId)) return current;
      return current.map((member, i) => i === index ? { ...member, ...next } : member);
    });
  }
  function changeSkillLevel(heroId: string, skillId: string, level: string) {
    clearSolveOnly();
    if (skillId === '10101422') setAxis(current => pinLevelKeys(current, allParsed));
    setSkillSelections(current => ({ ...current, [heroId]: { ...current[heroId], [skillId]: Number(level) } }));
  }
  function setEquip(index: number, slot: number, id: string) {
    clearSolveOnly();
    setTeam(current => {
      if (!current) return current;
      const member = current[index];
      const equip = data?.equipment.find(item => item.id === id);
      const equipment = [...member.equipment];
      equipment[slot - 1] = id ? { id, level: equip?.maxLevel ?? 15, star: equip?.maxStar ?? 6, quality: equip?.quality?.length ?? 5 } : null;
      return current.map((item, i) => i === index ? { ...item, equipment } : item);
    });
  }
  function patchEquip(index: number, slot: number, patch: Partial<{ level: number; star: number; quality: number }>) {
    clearSolveOnly();
    setTeam(current => {
      if (!current) return current;
      const member = current[index];
      const currentEquip = member.equipment[slot - 1];
      if (!currentEquip) return current;
      const equipment = [...member.equipment];
      equipment[slot - 1] = { ...currentEquip, ...patch };
      return current.map((item, i) => i === index ? { ...item, equipment } : item);
    });
  }
  function setSoul(index: number, id: string, patch?: Partial<SoulChoice>) {
    clearSolveOnly();
    setTeam(current => {
      if (!current) return current;
      const item = id ? soulData?.items[id] : null;
      const prior = current[index].soul;
      const soul = id && item ? {
        id, level: Math.min(item.maxLevel, prior?.level ?? item.maxLevel),
        star: Math.min(SOUL_MAX_STAR, prior?.star ?? soulData?.maxStar ?? SOUL_MAX_STAR), ...patch,
      } : undefined;
      return current.map((member, i) => i === index ? { ...member, soul } : member);
    });
  }
  function changeWaves(next: RotationWave[]) { clearSolveOnly(); setWaves(next); }
  function changeEffects(next: RotationCustomEffect[]) { clearSolveOnly(); setEffects(next); }
  function addAction(_actorIndex: number, skill: ParsedSkill, component: DamageComponent) {
    const previous = resolved.resolvedAxis.map(item => item.component);
    const segment: AxisSegmentState = {
      id: newId("rot-axis"),
      componentKey: component.key,
      hits: 1,
      consume: { ...(component.requiredMarks ?? {}) },
      produce: suggestedProduction(skill, component, previous),
      groupId: null,
      delayMs: 0,
    };
    handleAxisChange([...axis, segment]);
  }
  function persistRotationSolve(
    solutionsNext: RotationSolution[], rank: number,
    key = rotationSolveKey, reason = solveMsg,
  ) {
    rotationSolveStore.set({
      key,
      // 动作和面板在当前版本的队伍中只构建一次，长轴只存施放编号与结果摘要。
      solutions: solutionsNext.map(({ rank, order, killTimeMs, totalDamage, killed, totalMs, remainingHp }) =>
        ({ rank, order, killTimeMs, totalDamage, killed, totalMs, remainingHp })),
      reason,
      appliedRank: rank,
      waves, effects, skillSelections,
      lockedTeammates,
      lockedPets,
    });
  }
  function solutionToAxis(solution: RotationSolution): AxisSegmentState[] {
    const existing = new Map(axis.map(segment => [segment.id, segment]));
    const flat = solution.segments.flatMap(segment => segment.parts?.length ? segment.parts : [segment]);
    return flat.map(segment => {
      const row = existing.get(segment.id);
      if (row) return row;
      return {
        id: newId("rot-axis"),
        componentKey: segment.componentKey,
        hits: segment.targets ?? 1,
        consume: { ...segment.consume },
        ...(segment.keepPetMarks ? { keepPetMarks: true } : {}),
        produce: { ...segment.produce },
        groupId: null,
        delayMs: segment.delayMs ?? 0,
      };
    });
  }
  function applySolution(solution: RotationSolution) {
    const next = solutionToAxis(solution);
    if (!next.length) return;
    setAxis(next);
    setAppliedRank(solution.rank);
    persistRotationSolve(solutions, solution.rank);
  }
  function exportAxis() {
    if (!team) return;
    const heroId = team[0]?.heroId ?? "";
    const share: AxisShare = {
      version: 1,
      heroId,
      heroName: skillsMap?.[heroId]?.name,
      skillLevels: skillSelections[heroId],
      favorability,
      segments: axis,
      groups: axisGroups,
    };
    const txt = JSON.stringify(share);
    setAxisIoText(txt);
    setAxisIoOpen(true);
    setAxisIoHint(`已生成 ${txt.length} 字符，正在复制…`);
    void copyText(txt).then(
      ok => setAxisIoHint(ok ? `已复制到剪贴板（${txt.length} 字符）` : "自动复制失败，可点「复制」或手动全选"),
    );
  }
  function copyIoText(label: string) {
    if (!axisIoText) {
      setAxisIoHint("还没有可复制的内容");
      return;
    }
    void copyText(axisIoText).then(
      ok => setAxisIoHint(ok ? `已复制${label}（${axisIoText.length} 字符）` : "复制失败，请手动全选复制"),
    );
  }
  function openAxisImport() {
    setAxisIoText("");
    setAxisIoOpen(true);
    setAxisIoHint("把导出的 JSON 粘贴进来，再点「确认导入」");
  }
  function confirmAxisImport() {
    if (!data || !team) return;
    try {
      const share = parseAxisShare(JSON.parse(axisIoText));
      if (!share) throw new Error("不是有效的输出轴 JSON");
      if (!data.heroes.some(hero => hero.id === share.heroId)) throw new Error("JSON 中的主控角色不在当前数据里");
      if (team.some((member, index) => index !== 0 && member.heroId === share.heroId)) {
        throw new Error("JSON 中的主控角色已在队友位置");
      }
      clearSolveOnly();
      const sameHero = team[0]?.heroId === share.heroId;
      setTeam(current => current ? current.map((member, index) => index === 0 ? {
        ...member,
        heroId: share.heroId,
        grade: gradeFor(share.heroId),
        equipment: sameHero ? member.equipment : [null, null, null, null, null],
        soul: sameHero ? member.soul : undefined,
      } : member) : current);
      if (share.skillLevels || share.segments.some(segment => segment.componentKey.startsWith('10101422:seg:'))) {
        setSkillSelections(previous => ({ ...previous, [share.heroId]: share.skillLevels ?? {} }));
      }
      setFavorability(share.favorability);
      setAxis(share.segments);
      setAxisGroups(share.groups);
      setAxisIoHint(`导入成功：${share.segments.length} 个伤害段`);
    } catch (error) {
      setAxisIoHint(`导入失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  async function runRotationSolve() {
    if (!rotationData || !data || !skillsMap || !petMap || !soulData || !petBuildData || !team || !heroSegments) return;
    if (!actorViews.length) {
      setSolveError("请先选择主控角色。");
      return;
    }
    const actions = autoActions;
    if (!actions.length || !waves.some(wave => wave.enemies.length > 0)) {
      setSolveError(!actions.length ? "当前角色与奇波没有可搜索的伤害动作。" : "至少需要一个目标敌人。");
      return;
    }
    const preparedActors = simulationActors;
    const preparedKey = rotationSolveKey;
    const version = ++solveVersion.current;
    solveController.current?.abort();
    const controller = new AbortController();
    solveController.current = controller;
    solveKeyRef.current = preparedKey;
    setSolving(true); setSolveMsg("准备搜索最短击杀轴…"); setSolveError(""); setSolutions([]); setAppliedRank(0);
    rotationSolveStore.set(null);
    await new Promise(resolve => setTimeout(resolve, 20));
    try {
      const output = await solveRotation({
        segments: [], auto: true, actions,
        actors: preparedActors, waves, effects, data: rotationData,
        beamWidth: 20, maxResults: 50, maxMs: ROTATION_TIME_LIMIT_MS, signal: controller.signal,
        onProgress: message => { if (version === solveVersion.current) setSolveMsg(message); },
      });
      if (version !== solveVersion.current) return;
      const best = output.solutions[0];
      setSolutions(output.solutions);
      setSolveMsg(output.reason);
      if (best) {
        setAxis(solutionToAxis(best));
        setAppliedRank(best.rank);
        persistRotationSolve(output.solutions, best.rank, preparedKey, output.reason);
      } else setSolveError(output.reason);
    } catch (error) {
      if (version !== solveVersion.current) return;
      if ((error as Error).name === "AbortError" || controller.signal.aborted) return;
      setSolveError(error instanceof Error ? error.message : String(error));
    } finally {
      if (version === solveVersion.current) {
        setSolving(false);
        if (solveController.current === controller) solveController.current = null;
      }
    }
  }

  if (err) return <div className="empty">数据加载失败：{err}</div>;
  if (!data || !skillsMap || !petMap || !team || !soulData || !ready) return <CombatLoading page="rotation" />;
  const heroName = (id: string) => skillsMap[id]?.name || data.heroes.find(h => h.id === id)?.name || "—";
  const h2prof = (id: string) => { const hero = data.heroes.find(h => h.id === id); return (hero && PROFESSION_NAMES[hero.profession]) || ""; };
  // 可选技能段来自三名角色与各自奇波：图标必须按全队技能编号查找，不能只看主控。
  const skillIconOf = (skillId: string) => {
    for (const member of team) {
      if (!member.heroId) continue;
      const heroIcon = skillsMap[member.heroId]?.skills.find(skill => skill.id === skillId)?.icon;
      if (heroIcon) return heroIcon;
      if (member.pet && petMap[member.pet]?.skills.some(skill => skill.id === skillId)) return `/data/media/pets/${member.pet}.webp`;
    }
    return null;
  };
  const skillStatusActors: SkillStatusActor[] = team.map((member, index) => {
    const actor = actorViews.find(item => item.index === index);
    const heroSkills = member.heroId ? skillsMap[member.heroId]?.skills ?? [] : [];
    const star = heroSkills.find(skill => skill.kind === "星鸣技");
    const ult = heroSkills.find(skill => skill.kind === "星决技");
    const levels = skillSelections[member.heroId] ?? {};
    const ultLevel = ult ? selectedSkillLevel(ult, levels) : undefined;
    const pet = member.pet ? petMap[member.pet] : undefined;
    const petSkill = member.pet ? rotationData?.joint?.pets[member.pet] : undefined;
    const petCost = petSkill ? rotationData?.petEnergy?.[petSkill.techniqueId]?.cost ?? 0 : 0;
    return {
      index,
      label: actor?.name ?? heroName(member.heroId),
      ...(star ? { star: { title: star.title, icon: star.icon ?? skillIconOf(star.id) } } : {}),
      ...(ult ? { ult: { title: ult.title, icon: ult.icon ?? skillIconOf(ult.id), energyCost: Math.max(0, ultLevel?.energyCost ?? 0) } } : {}),
      ...(petSkill && member.pet ? {
        pet: { title: petSkill.techniqueTitle || `${pet?.name ?? "奇波"} · 奇波特技`, icon: `/data/media/pets/${member.pet}.webp`, energyCost: petCost },
      } : {}),
    };
  });
  const equipOptions = (slot: number) => data.equipment.filter(eq => eq.slot === slot)
    .sort((a, b) => Number((b.rarityLabel || "").replace(/[^\d]/g, "")) - Number((a.rarityLabel || "").replace(/[^\d]/g, "")) || a.name.localeCompare(b.name, "zh-CN"));
  const memberStat = (index: number) => actorViews.find(actor => actor.index === index)?.stats ?? null;
  const unresolved = resolved.unresolvedAxis.length;

  const renderMember = (member: Member, index: number, selectionOnly = false, extra?: ReactNode) => {
    const actor = actorViews.find(item => item.index === index);
    const mainElements = actor?.mainElements ?? [];
    return <MemberCard
      key={index}
      member={member}
      index={index}
      active={index === 0}
      selectionOnly={selectionOnly}
      extra={extra}
      data={data}
      team={team}
      skillsMap={skillsMap}
      soulData={soulData}
      memberStat={memberStat(index)}
      settled={{ facts: {}, effects: new Map(), preview: true }}
      mainElements={mainElements}
      skillSelections={skillSelections}
      heroName={heroName}
      h2prof={h2prof}
      equipOptions={equipOptions}
      onPatch={patchMember}
      onHeroChange={(mi, heroId) => {
        clearSolveOnly();
        setAxis(current => current.filter(segment => actionMeta.get(segment.componentKey)?.actor !== mi));
        patchMember(mi, { heroId, equipment: [null, null, null, null, null], soul: undefined });
        if (mi > 0) setLockedTeammates(previous => {
          const next: [string | null, string | null] = [...previous];
          next[mi - 1] = heroId || null;
          return next;
        });
      }}
      onEquip={setEquip}
      onEquipPatch={patchEquip}
      onSoul={setSoul}
      onSkillLevel={changeSkillLevel}
    />;
  };
  const solutionTeamNames = team.map(member => heroName(member.heroId)).join(" · ");
  const solutionPetNames = team.map(member => member.pet ? petMap[member.pet]?.name ?? "未知奇波" : "无奇波").join(" / ");

  return <div className="rotation-page">
    <p className="lede">
      排轴模拟聚焦当前三人队伍与奇波，从 t=0 连续生成伤害段并立即在可衔接时点接入下一段，直到全部敌人被击杀或到达深渊 10 分钟时限。
      已纳入装备与灵子提供的面板数值、词条/套装/定弦限时增益、奇波牵绊与奇波特技增益，以及队友施放技能后触发的全队增益和敌方易伤/减防（按触发时刻与持续时间逐击结算）；同时纳入角色技能冷却（含命中后的条件冷却）、星决能量、奇波特技冷却与能量，深渊默认三名角色与三只奇波开场能量全满；切换角色时按入场/离场相别自动触发未在冷却中的星携技（含仅施放类星携的增益与事件），输出轴详情与自动搜索会一并计入；破架势按来源破韧值 × 技能破韧倍率 × 架势破坏效率逐击结算。左侧先配置敌人和输出轴，右侧查看详细结算与最短击杀候选。
    </p>
    <TeamToolbar
      onClear={() => {
        setTeam([newMember(team[0].heroId), newMember(""), newMember("")]);
        setLockedTeammates([null, null]);
        setLockedPets([null, null, null]);
        clearSolve();
      }}
      onImportNotes={() => {
        if (data && team && petBuildData && skillsMap) void importTeamToNotes({ data, team, skillsMap, skillSelections, petBuildData });
      }}
      canImportNotes={team.some(m => m.heroId) && !!petBuildData && !!skillsMap}
      hasAxis={axis.length > 0}
      solving={solving}
      guide="rotation"
    />
    {data && skillsMap && <HeroGradesPanel heroes={data.heroes} skillsMap={skillsMap} heroName={heroName} />}
    <div className="build-layout rotation-layout">
      <section className="build-left" id="rotation-controls" aria-label="排轴设置">
        {renderMember(team[0], 0, true, <TeamLocks
          heroes={data.heroes}
          skillsMap={skillsMap}
          mainHeroId={team[0].heroId}
          teamHeroIds={team.map(member => member.heroId)}
          lockedTeammates={lockedTeammates}
          onTeammates={next => { clearSolveOnly(); setLockedTeammates(next); }}
          petOptions={petOptions}
          lockedPets={lockedPets}
          onPets={next => { clearSolveOnly(); setLockedPets(next); }}
        />)}
        <Panel title="目标敌人" className="build-target rotation-enemy-panel">
          <EnemyEditor enemies={enemies} breaks={enemyBreak} waves={waves} onChange={changeWaves} onEdit={clearSolveOnly} data={rotationData} />
          <div className="rotation-effect-section">
            <div className="rotation-effect-title">自定义 Buff / Debuff</div>
            <EffectEditor effects={effects} onChange={changeEffects} data={rotationData} />
          </div>
        </Panel>
        <Panel title="输出轴" className="build-axis">
          <AxisPanel
            segments={axis}
            groups={axisGroups}
            parsed={allParsed}
            heroSkills={skillsMap[team[0]?.heroId]}
            heroId={team[0]?.heroId}
            presetScope="rotation"
            iconOf={skillIconOf}
            onChange={handleAxisChange}
            onGroups={handleGroupsChange}
            onExport={exportAxis}
            onImport={openAxisImport}
            ioPanel={axisIoOpen && <AxisIoPanel text={axisIoText} hint={axisIoHint} onText={setAxisIoText}
              onCopy={() => copyIoText("输出轴")} onImport={confirmAxisImport} onClose={() => setAxisIoOpen(false)} />}
            timed
            allowIdle
            ownerOf={key => actionMeta.get(key)?.ownerName}
            actions={<div className="solve-row axis-solve-row">
              <button type="button" onClick={runRotationSolve} disabled={solving || !team[0]?.heroId || !autoActions.length || !waves.some(wave => wave.enemies.length > 0)}>
                {solving ? "计算中…" : "搜索最短击杀轴"}
              </button>
              {solving && <button type="button" onClick={() => { cancelSolve(); setSolving(false); setSolveMsg(""); }}>取消计算</button>}
            </div>}
          />
          <div className="muted" style={{ marginTop: 6 }}>
            {!segments.length && axis.length === 0 ? "选好主控、可选队友与奇波以及目标敌人后，直接点击「搜索最短击杀轴」即可自动连续生成到击杀的输出轴；下方仍可手动添加动作或空闲段微调。"
              : unresolved > 0 ? `有 ${unresolved} 行无法匹配当前队伍技能，请修正后再查看整轴结算。`
                : "当前输出轴会按顺序连续执行，用完仍未击杀会停止并提示；点击「搜索最短击杀轴」会从当前队伍与奇波的可用动作连续生成下一段，直到击杀全部敌人。"}
          </div>
          <div className="muted" style={{ marginTop: 4, fontSize: 10 }}>
            按完整动作时长衔接，直接命中在动作结束时依次结算，切换按 0.25 秒估算。命中次数缺失时按动作标签或倍率估算，缺少削韧数据的段只计伤害。有回能间隔的同一伤害元素在一次施放的同一时刻只回复一次。特殊回能、条件派生和取消时机未完全覆盖。搜索仅比较已评估的候选。
            {team.some(m=>m.heroId==='199008') && ' 枫糖法阵按每秒一次、共十次估算，重复施放刷新。继承连击取当前主控攻击力，二定弦爆炸取枫糖面板。'}
            {team.some(m=>m.heroId==='107002') && ' 米砂拾取只计行前等待，搜索按一次拾取同类全部种子估算。'}
            {team.some(m=>m.heroId==='108003') && ' 米蒂闪电球按 2 秒内均匀放电估算，弱球 6 次，强球和反击球各 12 次。蓄电满蓄力按三箭全中、三球同时放电估算，额外两箭未确认的直伤不计。'}
            {team.some(m=>m.heroId==='108002') && ' 勇气之灵从星决结束起持续 40 秒，降临命中后获得一枚冰印记。按完整动作时长和冷却轮流使用啃咬、撕裂、冰锥，换人后继续攻击，重新召唤替换旧召唤物。选招和命中时点为估算。'}
            {team.some(m=>m.pet==='500124'||m.pet==='500125') && ' 飞绒风场按始终在范围内估算。生成后每 2 秒叠一层，最多 3 层，第 8 秒刷新至第 12 秒。'}
            {team.some(m=>['500001','500092','500085','500249','500602','500819','500820'].includes(m.pet??'')) && ' 奇波定时攻击从施放结束起算，按原目标持续处于范围内估算。球形闪电在 10 秒内均匀命中，雾气首击施加一次中毒，超过 3 秒的追加伤害在第 3.5 秒结算。'}
            {team.some(m=>m.pet==='500083') && ' 滚地犰的合击说明写作火属性，此处按攻击配置的地属性计算。'}
            {team.some(m=>m.pet==='500467'||m.pet==='500468') && ' 铁蹄按本奇波过去 5 秒内至少一次直接暴击的概率估算后续削韧，同一击命中多个目标只计一次。'}
            {team.some(m=>['500609','500610','500611'].includes(m.pet??'')) && ' 缘按每只灵狐分别计层，同组取火伤增幅最高的来源。按特技起手前已有九层缘才追加火焰估算。'}
            {' 火印记灼烧与奇波持续伤害按施加时的面板和目标状态估算，按时逐跳扣血，目标阵亡后不转移。奇波同类持续伤害满层后按新层替换最早层估算。'}
            {effects.some(e=>e.kind==='defenseReduction'||e.kind==='flatDefenseReduction') && ' 减防按每条效果的实际层数计算，固定减防与百分比减防各取当前最高值，先扣固定值。'}
            {team.some(m=>m.heroId==='101008') && ' 佩佩强化重击四段共用一条动作时长，按四段均分估算。'}
            {team.map(m => m.pet && !rotationData?.joint?.pets[m.pet] ? ` ${petMap[m.pet]?.name ?? '所选奇波'}缺少独立技能映射，未计入其特技和合击。` : '')}
          </div>
        </Panel>
      </section>

      <section className="build-right">
        <section className="solution-row rotation-solution-row" aria-label="排轴求解结果">
          <div className="solution-row-head">
            <b>求解结果</b>
            <span className="muted" role="status">
              {solving ? "正在搜索最短击杀轴…" : solutions.length
                ? (solutions.some(solution => solution.killed)
                  ? `共 ${solutions.length} 个输出轴排布，按击杀时间排序；点击候选切换左侧输出轴`
                  : `共 ${solutions.length} 个未击杀的输出轴排布，按剩余生命与总伤害排序；点击候选切换左侧输出轴`)
                : "选好主控、可选队友与奇波及目标敌人后，点击「搜索最短击杀轴」，这里显示自动搜索出的前 50 个候选排布。"}
            </span>
          </div>
          {(solving || solutions.length > 0) && (
            <SolveStatusSummary backend="cpu" pending={solving} className="rotation-solution-summary">
              {solving && <span className="solve-msg">{solveMsg || "正在搜索最短击杀轴…"}</span>}
              {!solving && solveMsg && <span className="solve-msg">{solveMsg}</span>}
            </SolveStatusSummary>
          )}
          {solveError && <p role="alert">求解失败：{solveError}</p>}
          {solutions.length > 0 && <div className="solution-cards">
            {solutions.map(solution => <button key={solution.rank} type="button"
              className={`solution-card rotation-solution-card${solution.rank === appliedRank ? " on" : ""}`}
              onClick={() => applySolution(solution)}>
              <span className="solution-rank">#{solution.rank}</span>
              <b>{solution.killed ? fmtTime(solution.killTimeMs) : "未击杀"} · {fmtNum(solution.totalDamage)} 伤害</b>
              <span className="solution-team">{solutionTeamNames}</span>
              <span className="solution-pets">{solutionPetNames}</span>
              <span className="solution-pets rotation-solution-stats">共 {solution.segments.reduce((n, cast) => n + (cast.parts?.length || 1), 0)} 段 · 剩余生命 {fmtNum(solution.remainingHp)}</span>
            </button>)}
          </div>}
        </section>

        <div className="team-row">
          {team.map((member, i) => renderMember(member, i))}
        </div>
        <div className="team-row pet-cards-row" aria-label="奇波培养">
          {team.map((member, i) => {
            const pet = member.pet ? petMap[member.pet] : undefined;
            const actor = actorViews.find(item => item.index === i);
            const opts = { elements: actor?.mainElements ?? [], isPartner: true };
            const technique = actor?.parsed.find(skill => skill.kind === '特技');
            return <PetBuildCard key={i} role={i === 0 ? "主控" : `队友 ${i}`}
              petId={member.pet} pet={pet} options={petOptions} data={petBuildData} build={member.petBuild}
              objective={undefined} target={opts} battle={{ breakable: waves.flatMap(w => w.enemies).some(e => e.canBreak) }}
              bond={actor?.bond} technique={technique} techniqueCooldownMs={technique && actor?.petMeta.get(technique.damage[0]?.key)?.cooldownMs}
              buffs={[]} recipients={[]} delta={null} directAxes
              onPet={(id) => {
                clearSolveOnly();
                const petData = id ? petMap[id] : undefined;
                const profile = id ? petBuildData?.pets[id] : undefined;
                patchMember(i, { pet: id || null, petBuild: petData && profile && petBuildData ? defaultPetBuild(profile) : undefined });
                setLockedPets(previous => {
                  const next: [string | null, string | null, string | null] = [...previous];
                  next[i] = id || null;
                  return next;
                });
              }}
              onBuild={(build) => { clearSolveOnly(); patchMember(i, { petBuild: build }); }}
            />;
          })}
        </div>

        <RotationDetails simulation={simulation} entries={shareData.entries} rows={shareData.rows} groups={axisGroups} statusActors={skillStatusActors} />

        <SkillColumns actors={actorViews} onAdd={addAction} iconOf={skillIconOf} />
      </section>
    </div>
  </div>;
}
