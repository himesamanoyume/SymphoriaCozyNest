import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  loadHeroSkills, selectedSkillLevel, loadLoadout, loadEnemies, loadEnemyBreak, enemyElements, enemyAtLevel,
  PROFESSION_NAMES, type Enemy, type EnemyBreak, type HeroSkillsMap, type LoadoutData,
} from "../logic/loadout";
import { DataVersionError } from "../data/client";
import { pinLevelKeys, suggestedProduction } from "../combat/axisCompiler";
import { loadPetSkills, type PetSkillsMap } from "../logic/team";
import type { ParsedSkill, DamageComponent } from "../logic/skills";
import type { HeroSkillSelections, TeamMemberState } from "../combat/contracts";
import { loadPetBuildData, defaultPetBuild, type PetBuildData } from "../logic/petBuild";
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
import { restoreRotationSolutions, rotationSolveStore, segmentRevision, type SavedRotationSolve } from "../stores/solveResults";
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
import { attributeKinds, eventOptions, triggerActions, triggerFields, type AttributeKind, type EffectTrigger } from '../rotation/customEffects';
import { rotationHash } from '../rotation/version';
import { assembleAxis, editableSkill, indexCastParts, solutionToAxis } from '../rotation/replay';
import { buildActorViews, buildActionMeta, buildTeamPlans, buildSimulationActors, selectAutoActions, type ActorView, type ActionMeta } from '../rotation/team';
import { IDLE_SKILL } from "../rotation/idle";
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
  ...Object.entries(attributeKinds).map(([value,[label]])=>({value:value as AttributeKind,label})),
  { value: "allElement", label: "全属性伤害 +%" },
  { value: "overloadDamage", label: "超限伤害 +%" },
  { value: "vulnerability", label: "敌方全易伤 +%" },
  { value: "vulnerabilityElement", label: "敌方元素易伤 +%" },
  { value: "overloadElement", label: "敌方元素超限易伤 +%" },
  { value: "defenseReduction", label: "敌方减防 +%" },
  { value: "flatDefenseReduction", label: "敌方固定减防" },
  { value: "resistanceReduction", label: "敌方元素减抗 +%" },
  { value: "mitigationReduction", label: "敌方通用减免降低 +%" },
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

function enemyPhaseFor(enemy: RotationEnemy, data: RotationData | null): RotationEnemyPhaseData {
  const profile = enemy.enemyId ? data?.enemyPhases?.[enemy.enemyId] : undefined;
  const bars = (enemy.hpBars ?? profile?.hpBars ?? []).map(Number).filter(value => Number.isFinite(value) && value > 0);
  return {
    hpBars: bars.length ? bars : [1],
    joint: profile?.joint,
    preBreakBp:profile?.preBreakBp,recovery:profile?.recovery,
    breakDurationMs: profile?.breakDurationMs ?? enemy.breakDurationMs,
    rageStages: profile?.rageStages ?? enemy.rageStages ?? [],
  };
}

function makeEnemy(enemy: Enemy, level: number, breaks: Record<string, EnemyBreak>, phases?: Record<string, RotationEnemyPhaseData>): RotationEnemy {
  const stat = enemyAtLevel(enemy, level);
  const breakInfo = breaks[enemy.id];
  const toughnessMax = breakInfo?.canBreak ? stat.toughnessMax : 0;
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

function rotationSolveKeyFor(
  actions: RotationSegment[], waves: RotationWave[], effects: RotationCustomEffect[],
  locks: { teammates: (string | null)[]; pets: (string | null)[] },
  actors: RotationActorBuild[] = [],
): string {
  return JSON.stringify({
    rotationHash,
    engine: 52,
    segmentRevision,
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
    jointBonuses: actors.map(actor => actor.petCombat?.jointOpening ?? null),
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
  const elementKinds = new Set<RotationEffectKind>(["vulnerabilityElement", "overloadElement", "elementDamage", "resistanceReduction"]);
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
    { value: "leader", label: "当前主控" },
    { value: "heroes", label: "全体角色" },
    { value: "pets", label: "全体奇波" },
    { value: "actor", label: "单个角色" },
    { value: "enemy", label: "敌方" },
  ];
  const actorOptions = [0, 1, 2].map(i => ({ value: String(i), label: i === 0 ? "首发位" : `队友 ${i}` }));
  const options=(labels:string[])=>labels.map(value=>({value,label:value}));
  const elements=options([...'无火风地木冰水雷光暗']);
  const conditions=[{value:'',label:'不限状态'},{value:'broken',label:'敌方架势被破坏期间'},{value:'intact',label:'敌方架势未破坏'},
    {value:'enraged',label:'敌方狂暴期间'},{value:'boss',label:'仅首领'}];
  const seconds=(v:string)=>Math.max(0,Math.round((Number(v)||0)*1000));
  const layers=(v:string)=>Math.max(1,Math.round(Number(v)||1));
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
    {effects.map(effect => {
      const t=effect.trigger;
      const changeTrigger=(patch:Partial<EffectTrigger>)=>t&&update(effect.id,{trigger:{...t,...patch}});
      const fields=triggerFields(t?.event),{hit,marks}=fields;
      const actions=options(t?triggerActions(t):[]);
      const changeSource=(value:string)=>{
        if(!t)return;
        const source=(value===''?undefined:/^\d$/.test(value)?Number(value):value) as EffectTrigger['source'];
        changeTrigger({source,...(t.action&&!triggerActions({...t,source}).includes(t.action)?{action:undefined,phase:undefined}:{})});
      };
      const sources=[{value:'',label:'不限来源'},...actorOptions];
      if(fields.main)sources.splice(1,0,{value:'leader',label:'当前主控'},{value:'main',label:'角色本体'});
      if(fields.pet)sources.push({value:'pet',label:'奇波'});
      if(fields.summon)sources.push({value:'summon',label:'召唤物'});
      if(fields.secondary)sources.push({value:'secondary',label:'附加伤害'});
      const scopes=fields.target?[...scopeOptions,{value:'target',label:'本次目标'}]:scopeOptions;
      const combo=(label:string,value:string|undefined,items:{value:string;label:string}[],select:(v:string)=>void,search=false)=><Combobox
        compact={!search} className={`rotation-effect-combo${search?' rotation-effect-search':''}`} ariaLabel={label} value={value??''} options={items} onChange={select}/>;
      return <div key={effect.id} className="rotation-effect-row">
      <div className="rotation-effect-group">
      <input className="rotation-name-input" value={effect.name} onChange={(event) => update(effect.id, { name: event.target.value })} aria-label="效果名称" />
      {effect.kind!=='abyss'&&effect.kind!=='butterflyReduction'&&<>
        {combo('触发事件',t?.event,[{value:'',label:'开场生效'},...eventOptions],event=>update(effect.id,{
          trigger:event?{event:event as EffectTrigger['event'],cooldownMs:t?.cooldownMs,perEvent:t?.perEvent,independent:t?.independent}:undefined,
          ...(effect.scope==='target'&&!triggerFields(event).target?{scope:'enemy'}:{})}),true)}
        {combo('生效条件',effect.condition,conditions,v=>update(effect.id,{condition:(v||undefined) as RotationCustomEffect['condition']}))}
      </>}
      </div>
      {t&&<div className="rotation-effect-group">
        <span className="rotation-effect-caption">触发</span>
        {fields.source&&combo('触发来源',String(t.source??''),sources,changeSource)}
        {fields.action&&combo('技能类别',t.action,[{value:'',label:'不限技能'},...actions],v=>changeTrigger({action:v||undefined,phase:undefined}))}
        {t.event==='cast'&&t.action==='星携技'&&combo('施放相别',t.phase,[{value:'',label:'入场与离场'},{value:'enter',label:'仅入场'},{value:'leave',label:'仅离场'}],v=>changeTrigger({phase:(v||undefined) as EffectTrigger['phase']}))}
        {(hit||marks)&&combo('触发元素',t.element,[{value:'',label:'不限元素'},...(marks?elements.slice(1):elements)],v=>changeTrigger({element:v||undefined}))}
        {hit&&!['heavyContact','finishHit','derivedHeavy','soulShadow'].includes(t.event)&&combo('伤害类型',t.damageType,[{value:'',label:'不限伤害'},{value:'normal',label:'普通伤害'},{value:'overload',label:'超限伤害'},
          ...t.event==='critical'?[]:[{value:'true',label:'真实伤害'}]],v=>changeTrigger({damageType:v||undefined}))}
        {combo('持印条件',t.marks,[{value:'',label:'不限持印'},{value:'*',label:'持印总数'},...elements.slice(1).map(o=>({...o,label:`持有${o.value}印记`}))],v=>changeTrigger({marks:v||undefined}))}
        {t.marks&&<NumberField className="rotation-inline-field" label="至少" min={1} value={t.minimum??1} onChange={v=>changeTrigger({minimum:layers(v)})}/>}
      </div>}
      <div className="rotation-effect-group">
      <span className="rotation-effect-caption">效果</span>
      <Combobox
        compact
        className="rotation-effect-combo"
        ariaLabel="作用对象"
        value={effect.kind === 'abyss' ? 'preset' : effect.scope}
        options={effect.kind === 'abyss' ? [{ value: 'preset', label: '按预设条件' }, ...scopeOptions] : scopes}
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
        className="rotation-effect-combo rotation-effect-kind rotation-effect-search"
        ariaLabel="效果类型"
        value={effect.kind}
        options={EFFECT_KINDS.filter(kind => kind.value !== 'butterflyReduction' || effect.kind === kind.value ||
          !effects.some(other => other.kind === kind.value)).map(kind => ({ value: kind.value, label: kind.label }))}
        onChange={(value) => update(effect.id, { kind: value as RotationEffectKind,
          ...(value === 'butterflyReduction' ? { scope: 'enemy', value: 0, durationMs: 0, stacks: 1, trigger:undefined, condition:undefined } : {}) })}
      />
      {elementKinds.has(effect.kind) && <Combobox
        compact
        className="rotation-effect-combo"
        ariaLabel="元素"
        value={effect.element ?? "无"}
        options={elements}
        onChange={(value) => update(effect.id, { element: value })}
      />}
      <NumberField className="rotation-inline-field" label="数值" min={-Number.MAX_VALUE} step={0.01} value={effect.value} onChange={value => update(effect.id, { value: Number(value) || 0 })} />
      </>}
      </div>
      {effect.kind!=='abyss'&&<div className="rotation-effect-group">
        <span className="rotation-effect-caption"><Term tip="持续秒为 0 表示不计时。触发型从零层开始，数值按每层填写。冷却从成功触发时开始，冷却期间不刷新。独立计时满层后替换最早的一层。">时限</Term></span>
        <NumberField className="rotation-inline-field" label="持续秒" step={0.001} value={effect.durationMs/1000} onChange={v=>update(effect.id,{durationMs:seconds(v)})}/>
        {t&&<NumberField className="rotation-inline-field" label="冷却秒" step={0.001} value={(t.cooldownMs??0)/1000} onChange={v=>changeTrigger({cooldownMs:seconds(v)})}/>}
        {t&&effect.scope==='target'&&!!t.cooldownMs&&combo('冷却方式',t.cooldownPerEnemy?'each':'shared',[{value:'shared',label:'所有目标共享'},{value:'each',label:'各目标独立'}],v=>changeTrigger({cooldownPerEnemy:v==='each'}))}
        {t&&marks&&combo('叠层依据',t.perMark?'marks':'event',[{value:'event',label:'按事件'},{value:'marks',label:'每枚一层'}],v=>changeTrigger({perMark:v==='marks'}))}
        {t&&!t.perMark&&<NumberField className="rotation-inline-field" label="每次叠层" min={1} value={t.perEvent??1} onChange={v=>changeTrigger({perEvent:layers(v)})}/>}
        <NumberField className="rotation-inline-field" label={t?'层数上限':'层数'} min={1} value={effect.stacks} onChange={v=>update(effect.id,{stacks:layers(v)})}/>
        {t&&effect.stacks>1&&effect.durationMs>0&&combo('叠层计时',t.independent?'independent':'refresh',[{value:'refresh',label:'整组刷新'},{value:'independent',label:'各层独立'}],v=>changeTrigger({independent:v==='independent'}))}
      </div>}
      {t?.event==='critical'&&<p className="rotation-effect-desc">暴击后从下一击生效。<Term tip="同一击按首个目标的暴击率抽样，装备与自定义效果共享结果。直伤按概率加权；超过 256 条历史时分层近似。削韧、回能及奇波附伤采用期望层数估算。">概率与估算说明</Term></p>}
      {t?.event==='lastHit'&&<p className="rotation-effect-desc">只计本次施放的最后一次直接命中。印记附伤、召唤物和周期伤害不计入。</p>}
      {t?.event==='finishHit'&&<p className="rotation-effect-desc">只计技能规则指定的终结段。后面仍可能有其他攻击。</p>}
      {t?.event==='gain'&&<p className="rotation-effect-desc">来源按获得印记时的主控判断，技能类别按产印动作判断。已达上限的印记不触发。</p>}
      {t&&['hurt','dodge','shieldLost','highHp','notHighHp','lowHp'].includes(t.event)&&<p className="rotation-effect-desc">需要输出轴记录对应行前事件或生命值。</p>}
      <button type="button" className="axis-tab-close" aria-label={`删除效果 ${effect.name}`} onClick={() => onChange(effects.filter(item => item.id !== effect.id))}>×</button>
      {effect.kind === 'butterflyReduction' && <p className="rotation-effect-desc">仅对两管血的森彩灵蝶生效。数值和持续秒数均大于 0 时覆盖默认狂暴，手填减伤叠加到目标抗性，叠层上限 95%。锁架势和禁止合击采用同一时长。</p>}
      {effect.description && <p className="rotation-effect-desc">{effect.description}{effect.kind === 'abyss' && abyssLimit(effect.presetId ?? '')}</p>}
    </div>;})}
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
              {enemy.canBreak && <span>破架势持续 {((phase.breakDurationMs ?? ROTATION_BREAK_MS)+(phase.recovery?.endMs??0)) / 1000} 秒{phase.recovery?`，前 ${(phase.breakDurationMs??ROTATION_BREAK_MS)/1000} 秒逐渐回满，随后 ${phase.recovery.endMs/1000} 秒仍按破架势计算。`:'（估算），结束后恢复架势。'}默认上限按单人场景的基础难度和等级估算。</span>}
              {enemy.canBreak && !!phase.recovery?.rateBp && <span>未击破时，按连续 {phase.recovery.delayMs/1000} 秒未损失架势后，每秒恢复上限的 {phase.recovery.rateBp/100}% 估算。</span>}
              {enemy.canBreak && !!phase.preBreakBp && <span>架势降至初始上限的 {phase.preBreakBp/100}% 或以下时进入预破，可发起合击，不受普通提示倒计时限制。{enemy.enemyId==='400068' && '满架势入场时按被动在第 2 帧进入强制击破状态估算。'}</span>}
              {enemy.canBreak && phase.joint && data?.joint && <span>星结合击（推算）：剩余架势降至 {phase.joint.points.map(point => `${point / 100}%`).join("、")} 时提示，{data.joint.timerMs / 1000} 秒内可用一次。英雄与奇波分别按命中顺序削减架势，出现提示不会自动击破。默认按单人场景计算。双方按同时起手估算，单发弹道按近身命中，夏儿取基础形态。双方命中且奇波解除按键屏蔽后，按英雄的输入窗口衔接下一招。</span>}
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
                  {stage.rage && `狂暴 ${stage.rage.durationMs/1000} 秒，伤害减免设为 ${stage.rage.resistance/100}%，削韧按 ${stage.rage.breakRate/100}% 估算，架势下限 ${stage.rage.breakFloor/100}%，期间无法合击。可自定义覆盖。`}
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
          {enemy.enraged && <span className="combat-label warn">{enemy.enrageName ?? "狂暴"}{enemy.rageRemainingMs !== undefined && ` · ${enemy.rageCustom?'自定义减伤':'闹脾气减伤'} ${enemy.rageReduction}% · 剩余 ${fmtTime(enemy.rageRemainingMs)}`}</span>}
          {enemy.rageTriggered && !enemy.enraged && <span className="combat-label warn">已触发狂暴 · 减伤待确认，未计入</span>}
          {enemy.broken && <span className="combat-label warn">已破韧{enemy.breakEnding?'（结束阶段）':''} · 剩余 {fmtTime(enemy.brokenRemainingMs)}</span>}
          {enemy.preBreak && <span className="combat-label ok">预破 · 可星结合击（推算）</span>}
          {!!enemy.jointRemainingMs && <span className="combat-label ok">星结合击机会（推算） · 剩余 {fmtTime(enemy.jointRemainingMs)}</span>}
          {!!enemy.bindRemainingMs && <span className="combat-label">束缚 · 剩余 {fmtTime(enemy.bindRemainingMs)}</span>}
          {!!enemy.freezeRemainingMs && <span className="combat-label">冰冻估算 · 剩余 {fmtTime(enemy.freezeRemainingMs)}</span>}
          {!!enemy.shockRemainingMs && <span className="combat-label">触电 10 层 · 麻痹剩余 {fmtTime(enemy.shockRemainingMs)}</span>}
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
        <span className="muted">{buff.expectedStacks?`期望 ${Number(buff.stacks.toFixed(3))} 层 · 按分支计时`:`层数 ${buff.stacks} · 剩余 ${buff.remainingMs === null ? "全程" : fmtTime(buff.remainingMs)}`}</span>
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
        {calc.jointBreak !== undefined && <span className="dmg-steps-note">星结合击削减架势 {fmtNum(calc.jointBreak)}{calc.forcedBreak?'（强制击破）':'（本次命中）'}</span>}
        {calc.rageReduction !== undefined && <span className="dmg-steps-note">森彩灵蝶狂暴 · {calc.rageCustom?'自定义减伤':'闹脾气减伤'} {calc.rageReduction}% 已计入通用增伤中的抗性</span>}
        {calc.outcomes ? <>
          <b className="dmg-steps-note">按触发概率加权估算 · 期望 {fmtNum(calc.expected)}</b>
          {calc.outcomes.map((o,i)=><span key={i}><span className="muted">{Number((o.probability*100).toFixed(3))}% · {o.labels.join('、') || '基础分支'}</span>
            <DamageSteps result={o.result} overloadCritRate={o.result.component.type==='overload'?o.result.critRate:(calc.panel['231'] ?? 0)/1e4} /></span>)}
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
              {!!simulation.criticalApproximations&&<Term tip="暴击状态的到期时间或冷却组合超过 256 种，后续伤害使用分层抽样估算。">暴击分支近似 {simulation.criticalApproximations} 次</Term>}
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
    return buildActionMeta(actorViews, rotationData, skillsMap, skillSelections);
  }, [actorViews, rotationData, skillsMap, skillSelections]);

  const castPlans = useMemo(() => {
    if (!rotationData || !skillsMap || !petBuildData) return [];
    return buildTeamPlans(actorViews,actionMeta,skillsMap,skillSelections);
  }, [actorViews, actionMeta, skillsMap, petBuildData, rotationData, skillSelections]);
  const planPartMap = useMemo(() => indexCastParts(castPlans), [castPlans]);
  const { resolved, segments } = useMemo(() => assembleAxis(axis, rotationParsed, actionMeta, planPartMap),
    [axis, rotationParsed, actionMeta, planPartMap]);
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
  function applySolution(solution: RotationSolution) {
    const next = solutionToAxis(solution, newId("rot-axis"));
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
      const automatic=share.segments.some(s=>s.beforeAction?.kill||s.restoreBefore||s.breakAfterHit);
      setAxisIoHint(`导入成功：${share.segments.length} 个伤害段${automatic?'。击杀、破架势和恢复架势由目标实际状态判定，忽略对应的手填事件。':''}`);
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
        setAxis(solutionToAxis(best, newId("rot-axis")));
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
            <div className="rotation-effect-title">自定义 Buff / Debuff · <Term tip="开场效果直接按填写层数生效。施放在该技能命中前触发；命中和暴击影响后续攻击。获印只计实际到账，持印条件读取事件发生时的库存。全队含奇波，当前主控随切人变化。本次目标只对事件涉及的敌人生效，换波不继承。架势、狂暴等生效条件按每一击的实际目标判断。">触发说明</Term></div>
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
            直接攻击按判定起始帧估算全中，击杀计至致命一击。同一角色连续出招时，按末击后允许下一招的窗口尽早衔接。手填行前等待从完整动作结束起算，切换另计 0.25 秒。完整普攻和单次齐射的弹道按近身命中估算，部分多轮弹道按末发在动作结束时命中倒推。无法对应的攻击或手填段间等待按动作结束依次结算。搜索会尝试等回能、召唤产印或合击机会，也会让不同击次对齐狂暴结束。等待时间写入对应动作的首行。仅比较已评估的候选。
            {team.some(m=>m.heroId==='101014') && ' 木棺按生成后立即启动砸地动作估算，每 3 秒按当时形态发动一轮，共六轮。升级不刷新计时，已发出的攻击不会随升级改变。'}
            {' 角色的战斗百分比增益按养成与固定牵绊结算后的数值计算。限定增伤按每一击的标签判断，附伤不自动沿用。'}
            {team.some(m=>m.pet==='500206') && ' 折光表皮按带光标签的命中增加常驻超限强度的22%，与技能说明有差异。'}
            {team.some(m=>m.heroId==='199003') && ' 诺诺星决从首击起两秒内，每实付一枚地印记，星决本体的架势破坏效率增加20个百分点。首击按立即生效估算。普通蓄力按最早松手估算，星鸣或星决紧接满蓄可直接释放。满蓄第二击授予全队攻击，末击刷新。'}
            {team.some(m=>m.heroId==='104001') && ' 源千代普五、星鸣或星决后，下一次重击使用加速蓄力。满蓄按持续长按、九击全中估算。'}
            {team.some(m=>m.heroId==='101007') && ' 芃芃强化星鸣的首击和火地增伤同时出现，按首击已享受增伤、命中后产地估算。'}
            {team.some(m=>m.heroId==='199008') && ' 枫糖星决末击后才获得喵喵连击，星鸣不刷新连击。法阵按发射后立即落地、每秒一次共十次估算，再次施放时刷新。继承连击取当前主控攻击力，二定弦按枫糖常驻攻击的8%增加固定攻击力，爆炸分四击。重击和完美招架的多次接触仍按动作结束估算。'}
            {team.some(m=>m.heroId==='111001') && ' 法兰塔星鸣命中后两秒内可开始追击，第二、三段按连续输入估算。一定弦的六次保证从星鸣或星决起手时计时，持续二十秒。'}
            {team.some(m=>m.heroId==='107002') && ' 米砂普攻连段和星鸣按近身全中估算，分裂弹紧随母弹命中。普攻第三段最多生成 6 颗蝶生之种，星鸣分 4 次生成灵木之种。两类种子各自保留 15 秒，星决额外生成的种子不占普通上限。拾取只计行前等待，搜索按一次拾取同类全部种子估算。'}
            {team.some(m=>m.heroId==='107002' && m.grade>=2) && ' 米砂二定弦星决后的首次重击提前 31 帧。普攻第四段第六击、重击第三击和精准防御反击第六击后，按敌方风木抗性各降低 15% 估算。'}
            {team.some(m=>m.heroId==='107001') && ' 西芙莉雅星鸣按露米收到指令后立即响应估算，五枚箭矢按动作结束时命中。'}
            {team.some(m=>m.pet==='500001') && ' 迅狼风刃按特技结束 0.5 秒后首次命中估算，每轮三枚依次相隔 0.03 秒，共六轮。'}
            {team.some(m=>m.heroId==='108003') && ' 米蒂按最早松手、近身即中估算。四定弦星决后可接未蓄或加速满蓄，满蓄释放时开始提升强度 24 秒；有蓄电时产雷。命中后才结算追猎、回能和闪电球。闪电球按 2 秒内均匀放电估算，弱球 6 次，强球和反击球各 12 次。蓄电满蓄力按三箭全中、三球同时放电估算，额外两箭未确认的直伤不计。'}
            {team.some(m=>m.heroId==='108002') && ' 勇气之灵在星决起手 3 秒后生成，持续 40 秒，降临命中后获得一枚冰印记。啃咬首击与三枚弹道分开计算，冰锥每 0.12 秒一击。按动作时长和冷却轮流选招，换人后继续攻击，重召替换。选招与实际接触时点为估算。'}
            {team.some(m=>m.heroId==='108002') && ' 活力之灵按离场星携召唤后立即启动治疗动作估算，六次治疗各按判定帧结算，实际启动延迟待确认。'}
            {team.some(m=>m.heroId==='101010') && ' 涂山小玉普通重击连按交替左右滑，两枚风弹按近身先命中估算。缘结值满 100 的该击后产风，结缘和回能从该击开始计时。'}
            {team.some(m=>m.pet==='500124'||m.pet==='500125') && ' 飞绒风场按始终在范围内估算。生成后每 2 秒叠一层，最多 3 层，第 8 秒刷新至第 12 秒。'}
            {team.some(m=>m.pet==='500305'||m.pet==='500306') && ' 风舞按风暴每击命中后叠一层估算，库库尔上限 10 层、库库尔克上限 15 层。消散段只享受增益。'}
            {team.some(m=>['500001','500092','500085','500249','500602','500819','500820'].includes(m.pet??'')) && ' 奇波定时攻击从施放结束起算，按原目标持续处于范围内估算。球形闪电在 10 秒内均匀命中，雾气首击按施加一次中毒和 10 秒暗减抗估算，超过 3 秒的追加伤害在第 3.5 秒结算。'}
            {team.some(m=>m.pet==='500083') && ' 滚地犰的合击说明写作火属性，此处按攻击配置的地属性计算。'}
            {team.some(m=>['500368','500369','500370'].includes(m.pet??'')) && ' 乐曲每次演奏分别为风属性角色和风属性奇波恢复各自能量上限的一定比例。按两路施加目标估算，结束时的额外治疗不再回能。'}
            {actorViews.some(v=>v.build.petCombat?.traits.some(t=>['5101401','5101514'].includes(t.id))) && ' 奇波入场和离场按搭档切换时点估算，光合叶片离场清空，机灵可爱重新入场计时。'}
            {actorViews.some(v=>v.build.petCombat?.factors.some(f=>f.id==='533824')) && ' 特技触发的十秒概率增益按独立施放、期间至少一次触发估算，合击沿用有效增益。'}
            {team.some(m=>m.pet==='500467'||m.pet==='500468') && ' 铁蹄按本奇波过去 5 秒内至少一次直接暴击的概率估算后续削韧，同一击命中多个目标只计一次。'}
            {team.some(m=>['500609','500610','500611'].includes(m.pet??'')) && ' 缘按每只灵狐分别计层，同组取火伤增幅最高的来源。按特技起手前已有九层缘才追加火焰估算。'}
            {' 火印记灼烧与奇波持续伤害按施加时的面板和目标状态估算，按时逐跳扣血，目标阵亡后不转移。奇波同类持续伤害满层后按新层替换最早层估算。'}
            {effects.some(e=>e.kind==='defenseReduction'||e.kind==='flatDefenseReduction') && ' 减防按每条效果的实际层数计算，固定减防与百分比减防各取当前最高值，先扣固定值。'}
            {team.some(m=>m.heroId==='101008') && ' 佩佩强化重击每段按蓄力 0.5 秒后松开估算，起手时检查阴阳聚气。星决先产地印，再检查引爆。连续输入时星鸣、星决均可接完四段。'}
            {team.some(m=>m.heroId==='109002') && ' 夏儿星鸣的攻击提升按第七击后生效，早于说明中的最后一击。投枪在引爆时检查持印和技能强化，起手消耗勇毅。'}
            {team.some(m=>m.heroId==='108005') && ' 卡塔露反击和星决起手授盾，星鸣约 1.43 秒时持盾可支付，约 1.68 秒时获得地印记。离场加攻按自身常驻防御估算，破盾后保留已生效的加攻。'}
            {team.some(m=>m.heroId==='108002') && ' 智慧之灵约 0.5 秒后出现。星鸣暴击率从施放起按 24 秒估算，说明中的在场条件是否会提前结束增益尚不确定。普三或星鸣紧接重击按速蓄估算。速蓄二段首击、三段第五击产水并减防，手填产印另计。水柱按两批近身命中估算。'}
            {team.some(m=>m.heroId==='112002'||m.heroId==='108003') && ' 艾妮丝星鸣、米蒂星决和离场星携的弹道缺少逐击接触时间，伤害按动作结束时结算，治疗和增益另计。'}
            {team.some(m=>m.pet==='500209') && ' 森境束缚首击约在 0.47 秒，第二击按 0.5 秒时目标已在草丛内估算，同时获得木印记。'}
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
