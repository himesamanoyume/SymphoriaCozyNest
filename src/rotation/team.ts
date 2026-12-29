import { IDLE_COMPONENT_KEY, IDLE_SKILL, IDLE_SKILL_ID } from './idle';
import { petHitNotes } from '../combat/rules/petHits';
import { selectedSkillLevel, type HeroData, type HeroSkillsMap, type LoadoutData } from '../logic/loadout';
import { computeStats, type StatsResult } from '../logic/stats';
import { compileSkills } from '../combat/axisCompiler';
import { bindContactFrames } from '../combat/formulas/contacts';
import { elementsFromTags, heroDamageElements, type PetSkillsMap } from '../logic/team';
import type { ParsedSkill, DamageComponent } from '../logic/skills';
import type { HeroSkillSelections, TeamMemberState as Member } from '../combat/contracts';
import { defaultPetBuild, type PetBuildData } from '../logic/petBuild';
import { petOutputPanel } from '../logic/petOutput';
import { openingBonuses } from '../combat/rules/petOpening';
import { petResourceRules, techniqueCooldownMs } from '../combat/rules/petConditions';
import type { SoulessenceData } from '../logic/soulessence';
import type { HeroSegmentBundle } from '../logic/heroSegments';
import type { AxisShare } from '../logic/axis';
import { buildCastPlans, conditionalCooldownMs, paymentVariants, type RotationCastPlan } from './casts';
import { buildRotationCarries } from './carries';
import { componentDuration, misaBasicDuration } from './contacts';
import { buildRotationActorBuffs, rotationBondBundle, rotationFavorability, rotationTeamBonds } from './buffs';
import type { RotationActorBuild, RotationData, RotationSegment } from './types';

export type ActorView = {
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

export type ActionMeta = {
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

export function constructPetParsed(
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
      penetrationBp:spec.penetrationBp,
      sourceText: `${linked.title} · ${spec.element}属性，按奇波攻击力的 ${spec.ratios[tier]}% 计算。`,
    };
    const timing=rotationData?.skills[linked.id];
    jointPet = { percent: joint.percent, part: {
      id: key, componentKey: key, component, actor: actorIndex, source: 'pet', kind: '星结合击',
      skillId: linked.id, skillTitle: `${pet.name} · 星结合击`, heroLevel: outputPanel.level,
      panel: outputPanel.totals, consume: {}, produce: {}, targets: 1, delayMs: 0,
      durationMs: timing ? componentDuration(component,timing) : 0, cooldownMs: spec.cooldownMs,
    } };
  }
  if (!petSkill) return { parsed: [], meta, jointPet };
  const program = rotationData?.petTechniques?.[petSkill.id]?.[tier];
  if (!program) return { parsed: [], meta, jointPet };
  const text = pet.skills.find(s => s.id === petSkill.id)?.descriptions[0]?.[tier] ?? petSkill.title;
  const cost = program.spend;
  const optional = cost && (cost.kind === 'overload' || cost.kind === 'critical');
  const description = text + '\n' + (petHitNotes[petSkill.id]??(program.parts.length ? '按全中估算，未能拆分的合计倍率按一段计。' : '此特技没有直接伤害。'))
    + (cost&&!optional?`\n默认保留印记。可在首段填入${cost.count}枚${cost.element}印记触发控制，缺印时仍施放本体。仅记录控制时限，不模拟敌方移动和打断。`:'')
    + (petSkill.id==='50030901'?'\n按两次起手、2.5 秒内均分 40 次光柱和一次收尾估算。':'')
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
  const durationMs = timed ? Math.max(200,...constructed.map(d=>componentDuration(d,timed))) : 1000;
  const resources = petResourceRules(profile.traits,outputPanel.factors);
  const cooldownMs = techniqueCooldownMs(rotationData?.petEnergy?.[petSkill.id]?.cooldownMs ?? 0, resources.cooldown);
  const energyCost = rotationData?.petEnergy?.[String(petSkill.id)]?.cost ?? 0;
  for (const component of constructed) {
    bindContactFrames(component);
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

export function buildActorViews(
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
      index, heroId: member.heroId, heroElements:mainElements, grade: member.grade, profession:hero.profession,
      name: skillsMap[member.heroId]?.name ?? hero.name, level: member.level,
      panel: stats.totals, selfMods: stats.selfMods,
      skills: buildActorSkillMeta(member, skillsMap, petSpecial?.id),
      jointPet: pet.jointPet,
      petResources: pet.resources,
      petCombat: pet.combat && {...pet.combat,opening:openingBonuses(members,index,petBuildData,soulData,'rotation'),
        jointOpening:openingBonuses(members,index,petBuildData,soulData,'joint')},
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

export function buildSimulationActors(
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

export function buildActionMeta(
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
        const nativeTiming = component.summonCast ? rotationData.skills[skill.id]
          : component.launchHit ? rotationData.skills[component.launchHit.skill]
          : component.nativeSkillId ? rotationData.skills[component.nativeSkillId] : undefined;
        const timing = nativeTiming ?? rotationData.skills[skill.id];
        const durationMs = nativeTiming?.fps===60 && component.nativeSkillId==='10700204' ? misaBasicDuration(nativeTiming)
          : Math.max(150, nativeTiming ? componentDuration(component,nativeTiming) : Math.round((timing?.seconds ?? 0.8) * 1000));
        // 接触帧只决定命中时点，不能用来缩短动作。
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
  map.set(IDLE_COMPONENT_KEY, {
    actor: -1, ownerName: "空闲", source: "idle", skillId: IDLE_SKILL_ID, skillTitle: IDLE_SKILL.title,
    panel: {}, heroLevel: 100, selfMods: {}, durationMs: 0, chainMs: 0, cooldownMs: 0,
    energyCost: 0, energyPool: "hero",
  });
  return map;
}

/** 从整名角色/奇波的施放动作中挑选自动搜索候选；每个动作自带第一击→后续→派生的完整顺序。 */
export function selectAutoActions(actorViews: ActorView[], plans: RotationCastPlan[]): RotationSegment[] {
  const actions: RotationSegment[] = [];
  for (const actor of actorViews) {
    const own = plans.filter(plan => plan.actor === actor.index && plan.auto);
    const heroPlans = own.filter(plan => plan.source === 'hero')
      .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));
    const petPlans = own.filter(plan => plan.source === 'pet');
    const joint = actor.build.jointPet && plans.find(plan => plan.actor === actor.index && plan.kind === '星结合击');
    for (const plan of [...heroPlans, ...petPlans]) for(const action of paymentVariants(plan)) {
      // 零定弦只能由手填完美招架进入，求解器不能假定敌方出手。
      if(action.component.nativeElementId===104001106&&!actor.build.grade)continue;
      actions.push(action);
    }
    if (joint) actions.push(joint.segment);
  }
  return actions;
}

export function buildTeamPlans(actorViews: ActorView[], actionMeta: Map<string,ActionMeta>, skillsMap: HeroSkillsMap,
  skillSelections:HeroSkillSelections) {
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
}
