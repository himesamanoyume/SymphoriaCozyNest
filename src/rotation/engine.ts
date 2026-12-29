import { computeDamage, damageScalars, elementAdvantage, enemyBreakBonus, hitScope, hitTags, mergeTeamMods, primaryElement, roundExpectation, roundHalfUp, type TargetProfile, type TeamMods } from '../logic/damage';
import { buffFrames, burnTicks, contactFrames, earthFrame, vineElement, levelPressure, markEffects, paymentFrames, petEventFrames, spiritTiming, summonBehavior, windTiming } from '../data/combatRules';
import { spawnSeeds } from '../combat/rules/seeds';
import { finalHit, lumiHit } from '../combat/formulas/segmentGroups';
import { applyBonuses, type StatBundle, type StatsResult } from '../logic/stats';
import { explainDamage } from '../logic/damageExplain';
import type { DamageComponent } from '../logic/skills';
import { appendGrant, createBattle, endsAt, grantTotal, type BattleHandle, type Event, type TimedGrant } from '../combat/engine/events';
import { MARK_CAP, markAttack, markCost, copiedMark, lastReceipt, darkResidue, residuePayment, waterPayment, waterResonance, personalResonance, windRecovery, earthResonance, freezeDurationMs } from '../combat/rules/marks';
import { bondPerHit, createFormRule } from '../combat/rules/forms';
import { handSpendFrame, settleFire } from '../combat/rules/chiyo';
import type { HeroAction } from '../combat/engine/heroActions';
import { isCounter, opensDerivedPayment } from './casts';
import { isChase } from '../combat/engine/casts';
import { coffinSchedule, contactSchedule, electricTiming, enhancedBoxing, frameMs, jointSchedule, matchesBridge, petPlayer, playerDuration, recoveryWindows, skillClock, splitUltimate, supportBuffFrame, supportFrames, volleyTimes } from './contacts';
import { petHealFrames, petShieldFrames, waterSchedule, waterTiming } from './contacts';
import { triggerCount } from '../combat/rules/petConditions';
import { quickWater } from '../combat/rules/spirits';
import { basicClock } from './basicChain';
import {paidVariants} from '../data/combatRules';
import { heavyChain, jessieReleaseIndex } from '../combat/rules/derivedHeavy';
import { criticalBranches, type CriticalState } from '../combat/engine/critical';
import { criticalRules } from '../combat/rules/gear';
import { markExtras } from '../combat/rules/markExtras';
import { petMarkDamage } from '../combat/rules/petPayment';
import { techniqueTiming } from '../combat/rules/petHits';
import { transact } from '../combat/engine/resources';
import { isSummonHit } from '../combat/formulas/summons';
import { spiritCycle, wisdomCycle, type SpiritCycle, type SpiritAttack } from './spirit';
import { contactEvents } from '../combat/rules/contactEvents';
import { healsAfterHit, immediateHeals, selfHealSkills } from '../combat/formulas/healing';
import { strongestBonuses } from '../combat/rules/supportGear';
import { mapleArea, mapleAttackBonus } from '../combat/rules/maple';
import { periodic } from '../combat/engine/clock';
import { pursuitActions } from '../combat/rules/pursuit';
import type { Bonus } from '../combat/rules/axisEffects';
import { echoChanges, echoCharges, echoCooldown, echoTrigger, type EchoChangeRule } from '../combat/rules/echo';
import { defenseAmount, skillShield } from '../combat/rules/katalu';
import { contactRecovery, healingCast, hitRecoveryBp } from '../combat/rules/recovery';
import { applyGains, healingPulses, petPulse, pulseGains, restore, restorePet, restoreSong, startPulse, type ActorEnergy } from './energy';
import { interruptFollow, missingFollow, rememberAction, separateFollow, type FollowState } from './continuations';
import { extraWood } from '../combat/rules/symphoria';
import { abyssCritical, abyssSetup } from './abyss';
import { advanceCritical, compileCustomEffects, criticalPanels, effectValue, receives, triggerCritical } from './customEffects';
import { addPetAttributes } from '../combat/rules/petOpening';
import { fateGroup, fateTraits } from '../logic/petEffects';
import { bleedTiming, contactDots, inflictsBleed, nebulaChance, petAilmentIds, randomAbove, type ExtraPhase, type PetPart } from '../combat/rules/petSecondary';
import { advancePetCycle, hoofEfficiency, recordHoof, prepareTechnique, techniqueRoll, techniqueWindows, timedTechnique, type PetCycle, type PetHistory } from './petCombat';
import { curseMass, gateAffects, gateRoll, mergeLayers, periodicStacks, remainingOutcomes, reserveNewStacks, targetTags, vacantLayers, type CurseWindow, type PeriodicStacks, type ProcGate } from './periodic';
import {
  createSymphoriaState, isSymphoriaBloomComponent, isSymphoriaHeavyHit, isSymphoriaHero,
  isSymphoriaWhisperHit, SYMPHORIA_WIND_MS, type SymphoriaState,
} from './symphoria';
import type {
  RotationActorBuild, RotationBuffDef, RotationBuffSnapshot, RotationBuffTrigger, RotationEnergySnapshot, RotationEnemy, RotationRowCalculation,
  RotationEnemySnapshot, RotationModSource, RotationRow, RotationSegment, RotationSimulateInput, RotationSimulation,
  RotationSkillStateSnapshot, RotationWave,
} from './types';

export const ROTATION_SWITCH_MS = 250;
/** 未关联模板的敌人沿用最常见的 WP_BREAK_TIME。 */
export const ROTATION_BREAK_MS = 11_000;
export const ROTATION_TIME_LIMIT_MS = 10 * 60_000;
/** 角色星决能量默认上限；消耗值来自技能等级 energyCost（星决技为 100）。 */
export const ROTATION_HERO_ENERGY_MAX = 100;

function resonanceBuff(owner: number,element:string): RotationBuffDef {
  if(element==='水')return {id:'waterResonance',owner,scope:'enemy',name:waterResonance.name,detail:waterResonance.detail,
    maxStacks:waterResonance.max,stackMode:'independent',durationMs:waterResonance.seconds*1000,mods:{defenseReduction:waterResonance.reduction}};
  return {
    id:'darkResidue', owner, scope:'enemy', name:darkResidue.name, detail:darkResidue.detail,
    maxStacks:darkResidue.max, stackMode:'independent', durationMs:darkResidue.seconds*1000, mods:{resistanceReduction:darkResidue.reduction},
  };
}

function timeLimitReason(maxMs: number): string {
  const label = maxMs > 0 && maxMs % 60_000 === 0
    ? `${maxMs / 60_000} 分钟`
    : `${Math.max(1, Math.round(maxMs / 1000))} 秒`;
  return `到达 ${label}时限，未击杀全部敌人`;
}

interface EnemyState extends RotationEnemy {
  recovery?: {delayMs:number;rateBp:number;endMs:number};
  recoveryAt:number;
  recoveryFrom:number;
  forceAt?:number;
  preBreakBp:number;
  initialMax:number;
  breakCount:number;
  growthBp?:readonly number[];
  baseBreakDamage:number;
  instance: string;
  debuffs: Map<string, ActiveTimedBuff>;
  bleedUntil?:number;
  curses?:readonly CurseWindow[];
  periodicAccrued:Map<number|string,number>;
  lingering:readonly TimedDamage[];
  fireworkUntil?: number;
  bindUntil?:number;
  shockUntil?:number;
  freezeUntil?:number;
  alive: boolean;
  brokenUntil: number;
  hpBars: number[];
  rageStages: NonNullable<RotationEnemy['rageStages']>;
  barIndex: number;
  joint?: { points: number[]; toughnessRate: number };
  jointUntil: number;
  rageStart?: number;
  rageUntil?: number;
  rageReduction?: number;
  rageCustom?: boolean;
  rage?: NonNullable<RotationEnemy['rageStages']>[number]['rage'];
}

interface ActiveTimedBuff {
  readonly grants?:readonly TimedGrant[];
  readonly def: RotationBuffDef;
  readonly stacks: number;
  readonly beginsAt?: number;
  readonly expiresAt?: number;
}

interface ActorSnapshot {
  /** 仅在简算的同一次施放内复用；到独立计时效果的下一个边界失效。 */
  validUntil:number;
  bonuses:StatBundle[];
  stagger: Record<string,number>;
  panel: Record<string, number>;
  mods: TeamMods;
  buffs: RotationBuffSnapshot[];
  explanation?: { stats: StatsResult; sources: RotationModSource[] };
}

/** 说明只在打开这一击时拆分来源。单独捕获本击数据，避免闭包留住执行器、整条轴或后续时刻。 */
function withExplanation(calc: RotationRowCalculation, attributes: RotationSimulateInput['attributes'],
  detail: ActorSnapshot['explanation']) {
  if (!attributes || !detail) return calc;
  let cached: RotationRowCalculation['explanation'];
  Object.defineProperty(calc, 'explanation', { enumerable:true, get() {
    if (cached) return cached;
    // 排轴保留的是每个来源的完整数值。和实际乘区一致，固定与百分比减防各只归给最高的一项。
    const sources=detail.sources;
    const selfMods={...detail.stats.selfMods};
    const winners=new Set<RotationModSource>();
    for (const kind of ['defenseReduction','flatDefenseReduction'] as const) {
      let best:RotationModSource|undefined;
      for(const entry of sources) if(entry.kind===kind && entry.value>(best?.value??selfMods[kind]??0)) best=entry;
      if(best) {
        winners.add(best);
        delete selfMods[kind];
      }
    }
    return cached=explainDamage(attributes,{...detail.stats,selfMods},calc.result.component,
      sources.filter(s=>s.kind!=='defenseReduction' && s.kind!=='flatDefenseReduction' || winners.has(s)));
  } });
  return calc;
}

/** 随受击实例消失的持续伤害。保留施加时的面板和分支期望；各分支只复制时钟。 */
interface TimedDamage {
  instance: string;
  part: RotationSegment;
  next: number;
  interval: number;
  tick: number;
  ticks: number;
  /** 当前层数不变时的整段期望；刷新只改变此后的跳数。 */
  fullExpected: number;
  settled: number;
  refreshedAt: number;
  stacks?: PeriodicStacks;
  calculation?: RotationRowCalculation;
  buffs?: RotationBuffSnapshot[];
}

// 直接求累计值，避免连续相加 30 次把恰好 x.5 的期望舍低一分。
function accruedDamage(dot:TimedDamage,tick=dot.tick) {
  return dot.settled+dot.fullExpected*((tick-dot.refreshedAt)/dot.ticks);
}

interface SummonCycle {
  kind:'木棺周期'|'法阵周期';
  fieldStart?: number;
  action: RotationSegment;
  next: number;
  round: number;
  stage: number;
  shocks: number;
  groups: DamageComponent[][];
  timed?:boolean;
}

interface CoffinHits {
  kind:'木棺追踪'; key:symbol; next:number; round:number; wave:number; attacks:readonly SpiritAttack[];
}
interface ComboBurst {
  kind:'连击爆炸'; key:symbol; next:number; round:number; start:number; frames:readonly number[];
  targets:string[]; action:RotationSegment;
}

interface ElectricCycle {
  kind:'闪电球';
  action: RotationSegment;
  next: number;
  round: number;
  start: number;
  wave: number;
  count: number;
  key: symbol;
}

interface JointStop {
  kind:'奇波合击结束';key:symbol;next:number;start:number;action:RotationSegment;
  target:string;marks:Record<string,number>;hits:PetPart[];
}

interface SimState {
  custom?:ReturnType<typeof compileCustomEffects>;
  time: number;
  recovery?:{start:number;end:number;actor:number;row:number;windows:ReturnType<typeof recoveryWindows>;stop?:symbol};
  waveIndex: number;
  awaitingWave?: boolean;
  waves: EnemyState[][];
  prevActor: number | undefined;
  hpFacts?:Readonly<Record<string,number>>;
  readyAt: Map<string, number>;
  echoDue: Map<number, number[]>;
  triggerDue: Map<string, number>;
  follows: Map<number, FollowState>;
  cycles: Map<number|symbol, SummonCycle|ElectricCycle|SpiritCycle|PetCycle|CoffinHits|ComboBurst|JointStop>;
  dots: TimedDamage[];
  energy: Map<number, ActorEnergy>;
  pets: Map<number,PetHistory>;
  critical: Map<number,CriticalState>;
  symphoria: Map<number, SymphoriaState>;
  battles: Map<number, BattleHandle>;
  buffs: Map<string, ActiveTimedBuff>;
  abyss: Map<number, ReturnType<typeof abyssSetup>>;
  abyssIds: Set<string>;
  carryAt?: number;
  giftReadyAt?: number;
  buffRevision: number;
  marks: Record<string, number>;
  lastMark?: string;
  will?: {owner:number;until:number};
  totalDamage: number;
  rows: RotationRow[];
  actions: number;
  valid: boolean;
  invalidReason?: string;
  killed: boolean;
  killTimeMs: number;
}

interface PlannedPart {
  burn?: boolean;
  parentOnly?: boolean;
  signal?: HeroAction['signal'];
  markedOnly?: boolean;
  derived?: string;
  part: RotationSegment;
  marksBefore: Record<string, number>;
  marksAfter: Record<string, number>;
  skipped?: string;
  windHit?: number;
}

// 默认产印仍按旧键保存。只有所有同槽命中都在本次施放内，才把默认合计移到对应的逐击结算。
const directDeposits:Record<string,[string,number,number[],number[]]>={
  '10100313':['火',101003122,[193,207,223],[101003118,101003118,101003122]],
  '10100322':['火',101003071,[57],[101003074]],
  '10700312':['水',107003063,[21,94],[107003063,107003113]],
  '10400112':['暗',104001117,[20],[104001168]],
  '10400113':['暗',104001095,[100,110],[104001095,104001095]],
  '10100713':['地',101007121,[157,171,240],[101007121,101007127,101007121]],
  '10900213':['光',109002151,[156],[109002151]],
  '10100813':['地',101008080,[208],[101008081]],
  '19900812':['光',199008030,[53],[199008030]],
  '10800513':['地',108005152,[230],[108005158]],
  '10800121':['火',108001252,[89],[108001255]],
};
function contactDeposits(owner:string,parts:PlannedPart[],events:readonly {index:number;hit:number;at:number}[]) {
  const rule=directDeposits[owner];
  if(!rule)return;
  const [element,source,frames,elements]=rule;
  const from=parts.find(p=>p.part.component.nativeElementId===source&&!p.skipped);
  if(!from||from.part.produce[element]!==frames.length||parts.some(p=>p.part.consume[element]))return;
  const result=new Map<number,Map<number,string>>();
  for(const [i,frame] of frames.entries()) {
    const event=events.find(e=>e.at===Math.round(frame*1000/60)&&parts[e.index].part.component.nativeElementId===elements[i]);
    if(!event||parts[event.index]!==from&&parts[event.index].part.produce[element])return;
    if(!result.has(event.index))result.set(event.index,new Map());
    result.get(event.index)!.set(event.hit,element);
  }
  const produce={...from.part.produce};
  delete produce[element];
  from.part={...from.part,produce};
  return result;
}

interface StepOptions {
  bridge?:{target?:string;index?:number};
  incoming?: number;
  tick?: SummonCycle['kind']|ElectricCycle['kind']|SpiritCycle['kind']|PetCycle['kind']|ComboBurst['kind'];
  burst?:ComboBurst;
  petCycle?:PetCycle;
  discharge?: ElectricCycle;
  summonHit?:SpiritAttack;
  active?: number;
  /** 直接指定动作开始时刻（用于切换瞬间自动触发的星携技） */
  startMs?: number;
  /** 自动触发的星携技缺印/缺能量时跳过而不是判为整个轴非法 */
  lenient?: boolean;
  carryTrigger?: 'enter' | 'leave';
}

export interface RotationStepOutcome {
  ok: boolean;
  skipped?: string;
  stopped?: boolean;
}

export interface RotationRunnerSummary {
  timeMs: number;
  totalDamage: number;
  remainingHp: number;
  killed: boolean;
  killTimeMs: number;
  actions: number;
  valid: boolean;
  invalidReason?: string;
}

function normalizeBars(weights: number[] | undefined): number[] {
  const clean = (weights ?? []).map(Number).filter(value => Number.isFinite(value) && value > 0);
  return clean.length ? clean : [1];
}

/** 按解包血条权重切分总生命；血条耗尽时进入对应狂暴阶段，不假设固定血量百分比。 */
function syncEnemyBars(enemy: EnemyState, time: number, effects: RotationSimulateInput['effects']): void {
  if (!enemy.alive || enemy.hpBars.length <= 1) return;
  const total = enemy.hpBars.reduce((sum, value) => sum + value, 0);
  let nextBar = enemy.barIndex;
  for (let bar = enemy.barIndex + 1; bar < enemy.hpBars.length; bar++) {
    const remainingRatio = enemy.hpBars.slice(bar).reduce((sum, value) => sum + value, 0) / total;
    if (enemy.hp <= enemy.maxHp * remainingRatio + 1e-6) nextBar = bar;
  }
  while (enemy.barIndex < nextBar) {
    const bar = enemy.barIndex + 1;
    const stage = enemy.rageStages.find(item => item.trigger === 'bar' && item.barIndex === bar);
    enemy.barIndex = bar;
    if (!stage) continue;
    if (stage.temporaryReduction) {
      // 换血条后按立即施放闹脾气估算；手填值沿用旧口径，覆盖同一次狂暴。
      const effect = effects.find(item => item.kind === 'butterflyReduction' && item.scope === 'enemy'
        && item.durationMs > 0 && item.value > 0);
      enemy.rageStart = time;
      enemy.rage=stage.rage;
      enemy.rageCustom=!!effect;
      enemy.rageUntil = time + (effect?.durationMs ?? stage.rage?.durationMs ?? 0);
      enemy.rageReduction = effect ? Math.min(95, effect.value * Math.max(1, effect.stacks)) : stage.rage && stage.rage.resistance/100;
      if (enemy.rage) enemy.jointUntil=0;
    }
    enemy.enraged = true;
    enemy.enrageStageId = stage.id;
    enemy.enrageName = stage.name;
    enemy.enrageDescription = stage.description;
  }
}

function cloneEnemy(enemy: RotationEnemy, data: RotationSimulateInput['data'], instance: string): EnemyState {
  const profile = enemy.enemyId ? data.enemyPhases?.[enemy.enemyId] : undefined;
  const hpBars = normalizeBars(enemy.hpBars ?? profile?.hpBars);
  const rageStages = profile?.rageStages ?? enemy.rageStages ?? [];
  const startStage = rageStages.find(stage => stage.trigger === 'start');
  const canBreak = enemy.toughnessMax > 0;
  const packs=profile?.dynamicPacks;
  const dynamic=enemy.dynamicToughnessEnabled ?? (data.dynamicToughness?.multiplayer.includes(enemy.sceneModeId??1) &&
    (packs==='all' || (enemy.enemyPackId!==undefined && packs?.includes(enemy.enemyPackId))));
  const state: EnemyState = {
    ...enemy,
    recovery:profile?.recovery,recoveryAt:0,recoveryFrom:enemy.toughness,
    preBreakBp:profile?.preBreakBp??0, initialMax:enemy.toughnessMax, breakCount:0,
    growthBp:dynamic?data.dynamicToughness?.growthBp:undefined,
    instance, debuffs: new Map(),periodicAccrued:new Map(),lingering:[],
    baseBreakDamage:profile?.breakDurationMs ? enemyBreakBonus : 0,
    breakDurationMs: profile?.breakDurationMs ?? enemy.breakDurationMs,
    joint: profile?.joint,
    jointUntil: 0,
    canBreak,
    hpBars,
    rageStages,
    barIndex: 0,
    enrageStageId: startStage?.id,
    enrageName: startStage?.name,
    enrageDescription: startStage?.description,
    hp: Math.max(0, enemy.hp),
    maxHp: Math.max(1, enemy.maxHp),
    toughness: canBreak ? Math.min(enemy.toughnessMax, Math.max(0, enemy.toughness)) : 0,
    toughnessMax: canBreak ? Math.max(0, enemy.toughnessMax) : 0,
    elements: [...enemy.elements],
    alive: enemy.hp > 0,
    broken: canBreak && (enemy.broken || enemy.toughness <= 0),
    brokenUntil: canBreak && enemy.broken ? enemy.brokenUntil : 0,
    enraged: !!startStage,
  };
  state.recoveryFrom=state.toughness;
  // 唯一的状态 18 被动：按入场起播估算。保留存档指定的残余架势、击破或强制状态。
  if(enemy.enemyId==='400068' && data.skills['40001100']?.fps===60 && canBreak && !state.broken &&
    enemy.forceBreak===undefined && enemy.toughness===enemy.toughnessMax)state.forceAt=Math.round(2000/60);
  if (state.broken && state.brokenUntil <= 0) state.brokenUntil = breakWindow(state);
  return state;
}

function cloneWaves(waves: RotationWave[], data: RotationSimulateInput['data']): EnemyState[][] {
  return waves.map((wave, w) => wave.enemies.map((enemy, i) => cloneEnemy(enemy, data, `${w}:${i}`)));
}

function cloneEnemyState(enemy: EnemyState): EnemyState {
  return {
    ...enemy,
    debuffs: new Map(enemy.debuffs),
    periodicAccrued:new Map(enemy.periodicAccrued),
    elements: [...enemy.elements],
    hpBars: [...enemy.hpBars],
    rageStages: enemy.rageStages.map(stage => ({ ...stage })),
  };
}

function cloneState(state: SimState): SimState {
  return {
    ...state,
    custom:state.custom && {...state.custom,battle:state.custom.battle.clone(),
      branches:state.custom.branches.map(({state,probability})=>({state:state.clone(),probability}))},
    waves: state.waves.map(wave => wave.map(cloneEnemyState)),
    readyAt: new Map(state.readyAt),
    echoDue: new Map([...state.echoDue].map(([actor, due]) => [actor, [...due]])),
    triggerDue: new Map(state.triggerDue),
    follows: new Map(state.follows),
    cycles: new Map([...state.cycles].map(([index, value]) => [index,{ ...value }])),
    dots: state.dots.map(dot=>({...dot})),
    energy: new Map([...state.energy].map(([index, value]) => [index, { ...value }])),
    pets: new Map([...state.pets].map(([index,value])=>[index,{...value}])),
    critical:new Map(state.critical),
    symphoria: new Map([...state.symphoria].map(([index, value]) => [index, { ...value }])),
    battles: new Map([...state.battles].map(([index, battle]) => [index, battle.clone()])),
    buffs: new Map(state.buffs), // 条目只在触发时整条替换，分叉共享只读窗口。
    marks: { ...state.marks },
    rows: [...state.rows],
  };
}

function initialEnergy(actors: RotationActorBuild[]): Map<number, ActorEnergy> {
  const map = new Map<number, ActorEnergy>();
  for (const actor of actors) {
    const heroMax = Math.max(0, actor.energyMax ?? ROTATION_HERO_ENERGY_MAX);
    const petMax = Math.max(0, actor.petEnergyMax ?? 0);
    map.set(actor.index, {
      // 深渊默认开场满能量；只有测试或显式未填写时才退回满值。
      hero: Math.max(0, Math.min(heroMax, actor.energyInitial ?? heroMax)),
      heroMax,
      pet: Math.max(0, Math.min(petMax, actor.petEnergyInitial ?? petMax)),
      petMax,
    });
  }
  return map;
}

function enemyBonus(bonus: Bonus) {
  return !!(bonus.vulnerability || bonus.vulnerabilityElement || bonus.resistanceReduction || bonus.mitigationReduction || bonus.defenseReduction || bonus.flatDefenseReduction);
}

function initialBattles(actors: RotationActorBuild[]): Map<number, BattleHandle> {
  const map = new Map<number, BattleHandle>();
  for (const actor of actors) {
    const program = actor.buffs?.program;
    const statuses = new Set(program?.bonuses.filter(enemyBonus).map(b => b.status));
    const triggers=[...(program?.triggers ?? [])];
    // 原状态记携带者自己受疗。全队治疗另记一份，后来的自疗不会延长队友的到期时刻。
    const healed=new Set(program?.bonuses.filter(b=>b.recipient==='healed').map(b=>b.status));
    if (healed.size && program) for (const trigger of program.triggers) {
      if (trigger.on.kind!=='heal') continue;
      for (const action of trigger.actions) if ('grant' in action && healed.has(action.grant.id)) {
        const teamHeal={not:{any:[...selfHealSkills].map(skill=>({event:{skill}}))}};
        triggers.push({...trigger,id:`${trigger.id}:team`,when:trigger.when?{all:[trigger.when,teamHeal]}:teamHeal,
          actions:[{...action,grant:{...action.grant,id:`${action.grant.id}:team`}}]});
      }
    }
    const battle = createBattle(triggers, undefined, undefined, undefined, statuses);
    battle.advance(0);
    battle.dispatch({ kind: 'enter', actor: 'main' });
    battle.dispatch({ kind: 'inventory', actor: 'main', inventory: {} });
    map.set(actor.index, battle);
  }
  return map;
}

function initialBuffs(actors: RotationActorBuild[]): Map<string, ActiveTimedBuff> {
  const map = new Map<string, ActiveTimedBuff>();
  for (const actor of actors) {
    for (const def of actor.buffs?.static ?? []) {
      map.set(def.id, {
        def,
        stacks: def.windowStacks??1,
        ...(def.beginsMs ? { beginsAt: def.beginsMs } : {}),
        ...(def.durationMs && def.durationMs>0 ? { expiresAt: def.durationMs } : {}),
      });
    }
  }
  return map;
}

function buffWeight({def,stacks}: ActiveTimedBuff): number {
  let total = def.stagger?.percent ?? 0;
  for (const value of Object.values(def.attributes ?? {})) total += Math.abs(value);
  if (def.mods) for (const value of Object.values(def.mods)) {
    if (typeof value === 'number') total += Math.abs(value);
    else if (value && typeof value === 'object') for (const nested of Object.values(value as Record<string, number>)) total += Math.abs(nested);
  }
  total*=stacks;
  if (stacks===def.maxStacks && def.fullAttributes) for (const value of Object.values(def.fullAttributes)) total+=Math.abs(value);
  return total;
}

function inWindow(entry:ActiveTimedBuff,time:number) {
  return (entry.beginsAt===undefined || entry.beginsAt<=time) && (entry.expiresAt===undefined || time<entry.expiresAt);
}

// 「已获得」在本次起手前判断。按持有者取实际生效来源，三只灵狐各自计层和续期。
function hasFate(state:SimState,recipient:number,time:number) {
  let best:ActiveTimedBuff|undefined;
  for (const entry of state.buffs.values()) {
    if (entry.def.group!==fateGroup || entry.def.recipient!==recipient || !inWindow(entry,time)) continue;
    if (!best || buffWeight(best)<buffWeight(entry)) best=entry;
  }
  return !!best && best.stacks===best.def.maxStacks;
}

function actionKindOf(action: RotationSegment): string {
  return action.kind ?? action.parts?.[0]?.component.category ?? action.component.category;
}

function triggerActionMatch(triggerAction: string | undefined, action: string | undefined): boolean {
  return triggerAction === undefined || triggerAction === action;
}

function advanceBattles(state: SimState, time: number): void {
  // 事件程序的 Stack.seconds 以秒为单位，而排轴时钟以毫秒推进。
  for (const battle of state.battles.values()) battle.advance(time / 1000);
  const custom=state.custom;
  if (!custom || time===custom.now) return;
  const pending:{time:number;kind:'second'|'restored';enemies?:string[]}[]=[];
  if(custom.listens.has('second')) for(let t=(Math.floor(custom.now/1000)+1)*1000;t<=time;t+=1000)pending.push({time:t,kind:'second'});
  if(custom.listens.has('restored')) for(const enemy of state.waves[state.waveIndex]??[]) {
    if(enemy.alive&&enemy.broken&&enemy.brokenUntil>custom.now&&enemy.brokenUntil<=time)
      pending.push({time:enemy.brokenUntil,kind:'restored',enemies:[enemy.instance]});
  }
  for(const entry of pending.sort((a,b)=>a.time-b.time))custom.battle.dispatch({...entry,time:entry.time/1000,
    actor:'main',owner:state.prevActor,controlled:true,inventory:state.marks});
  custom.battle.advance(time/1000);
  advanceCritical(custom,time);
  custom.now=time;
}

function customEvent(state:SimState,owner:number,event:Omit<Event,'actor'>,actor='main') {
  if(!state.custom?.listens.has(event.kind))return;
  state.custom.battle.dispatch({...event,actor,owner,controlled:owner===(state.prevActor??owner),inventory:event.inventory??state.marks,
    action:event.action==='特技'?'奇波特技':event.action});
}

function dispatchBattleEvent(state: SimState, sourceActor: number, event: Omit<Event, 'actor'>,
  origin:'main'|'pet'|'summon'='main',shieldRecipient=state.prevActor): void {
  customEvent(state,sourceActor,event,event.kind==='petCast'?'pet':origin);
  for (const [owner, battle] of state.battles) {
    const actor=event.kind==='inventory' ? 'main' : owner===sourceActor ? origin : 'party';
    const events=battle.dispatch({ ...event, actor });
    if(state.custom)for(const emitted of events.slice(1))customEvent(state,owner,emitted);
    for (const emitted of events.slice(1)) if (emitted.kind==='shield' && emitted.target==='party') {
      // 全队获得护盾，只有此时在场的携带者满足「攀高的幼崽」。离场盾按交接给下一人估算。
      if (shieldRecipient!==undefined && shieldRecipient!==owner) state.battles.get(shieldRecipient)?.dispatch({...emitted,actor:'party',target:'main'});
    }
  }
}

function applyTimedBuff(state: SimState, def: RotationBuffDef, time: number, store = state.buffs, amount = 1): void {
  const key = def.id;
  const existing = store.get(key);
  const active = existing && (existing.expiresAt === undefined || existing.expiresAt > time) ? existing : undefined;
  const maxStacks = Math.max(1, def.maxStacks ?? 1);
  const mode = def.stackMode ?? 'add';
  if(mode==='independent'&&def.durationMs){
    const grants=appendGrant(active?.grants??[],time,time+def.durationMs,amount,maxStacks);
    store.set(key,{def,grants,stacks:grantTotal(grants),expiresAt:time+def.durationMs});
    state.buffRevision++;
    return;
  }
  const stacks = mode === 'add' ? Math.min(maxStacks, (active?.stacks ?? 0) + (def.perEvent ?? amount)) : 1;
  store.set(key, {
    def,
    stacks:def.windowStacks??stacks,
    ...(def.beginsMs ? {beginsAt:time+def.beginsMs} : {}),
    ...(def.durationMs && def.durationMs > 0 ? { expiresAt: time + def.durationMs } : {}),
  });
  state.buffRevision++;
}

function scanMaple(state:SimState,owner:number,recipient:number,time:number) {
  applyTimedBuff(state,{id:`19900813:${owner}:${recipient}`,owner,recipient,scope:'party',name:'枫糖 · 法阵',
    attributes:mapleArea.attributes,durationMs:mapleArea.retainMs,group:'19900813',
    detail:'按主控在法阵内估算，每半秒检查一次，超限强度提高6%，最后一次生效后保留10秒。'},time);
}

function runTriggersForActor(state: SimState, actors: Map<number, RotationActorBuild>, actorIndex: number, time: number,
  event: RotationBuffTrigger, targets?: readonly EnemyState[], sharedOnly = false): void {
  const actor = actors.get(actorIndex);
  for (const list of [actor?.buffs?.triggers, state.abyss.get(actorIndex)?.triggers]) for (const item of list ?? []) {
    const trigger = item.trigger;
    if (trigger.on !== event.on) continue;
    if (trigger.source && trigger.source!==event.source) continue;
    if (sharedOnly && !trigger.partyEvent) continue;
    if (trigger.petStage !== undefined && trigger.petStage !== event.petStage) continue;
    if (trigger.stageEnd && !event.stageEnd) continue;
    if (trigger.directOnly && !event.directOnly) continue;
    if (trigger.lastDirect && !event.lastDirect) continue;
    if (trigger.firstGroupEnd && !event.firstGroupEnd) continue;
    if (trigger.firstContact && !event.firstContact) continue;
    if (trigger.contacts && !trigger.contacts.includes(event.contact??0)) continue;
    if (trigger.firstRound && !event.firstRound) continue;
    if (trigger.hitsEvery && (state.pets.get(actorIndex)?.contacts ?? 0)%trigger.hitsEvery) continue;
    if (!triggerActionMatch(trigger.action, event.action)) continue;
    if (trigger.skillId && trigger.skillId !== event.skillId) continue;
    if (trigger.element && trigger.element !== event.element) continue;
    if (trigger.damageType && trigger.damageType !== event.damageType) continue;
    if (item.buff.scope === 'enemy') {
      for (const enemy of targets ?? waveAlive(state, state.waveIndex)) applyTimedBuff(state, item.buff, time, enemy.debuffs);
    } else applyTimedBuff(state, item.buff, time, state.buffs, item.buff.scope==='pet' ? event.amount : 1);
  }
  if (!sharedOnly && event.on === 'gain') for (const owner of actors.keys()) {
    if (owner !== actorIndex) runTriggersForActor(state, actors, owner, time, event, targets, true);
  }
}

function primaryKindOfMods(mods: TeamMods, attrs?: Record<string, number>): RotationBuffSnapshot['kind'] {
  if (mods.resistanceReduction) return 'resistanceReduction';
  if (mods.mitigationReduction) return 'mitigationReduction';
  if (mods.vulnerability !== undefined || mods.vulnerabilityElement) return 'vulnerability';
  if (mods.flatDefenseReduction) return 'flatDefenseReduction';
  if (mods.defenseReduction) return 'defenseReduction';
  if (mods.breakNonOverload) return 'breakNonOverload';
  if (mods.breakDamage) return 'breakDamage';
  if (mods.allElement) return 'allElement';
  if (mods.overloadDamage) return 'overloadDamage';
  if (mods.damage) return 'damage';
  if (attrs) for (const id of Object.keys(attrs)) {
    if (/^5[1-9]$|^60$/.test(id)) return 'allElement';
    if (id === '125' || id === '127' || id === '129' || id === '131' || id === '133') return 'damage';
  }
  return 'damage';
}

function valueOfMods(mods: TeamMods): number {
  if (mods.resistanceReduction) return Math.max(0,...Object.values(mods.resistanceReduction));
  return mods.vulnerability ?? mods.mitigationReduction ?? mods.allElement ?? mods.overloadDamage ?? mods.breakDamage ?? mods.breakNonOverload
    ?? mods.damage ?? mods.defenseReduction ?? mods.flatDefenseReduction ?? 0;
}

function addEnemyMods(mods: TeamMods, source: TeamMods | undefined): TeamMods {
  if (!source) return mods;
  let next = mods;
  const enemy: TeamMods = {};
  if (source.vulnerability) enemy.vulnerability = source.vulnerability;
  if (source.vulnerabilityElement) enemy.vulnerabilityElement = source.vulnerabilityElement;
  if (source.resistanceReduction) enemy.resistanceReduction = source.resistanceReduction;
  if (source.mitigationReduction) enemy.mitigationReduction=source.mitigationReduction;
  if (source.defenseReduction) enemy.defenseReduction = source.defenseReduction;
  if (source.flatDefenseReduction) enemy.flatDefenseReduction = source.flatDefenseReduction;
  if (hasTeamMods(enemy)) next = mergeTeamMods(next, enemy);
  return next;
}

function hasTeamMods(mods: TeamMods | undefined): boolean {
  if (!mods) return false;
  return Object.values(mods).some(value => typeof value === 'number' ? value !== 0 : !!value && Object.values(value).some(v => v !== 0));
}

function addPersonalMods(mods: TeamMods, source: TeamMods | undefined): TeamMods {
  if (!source) return mods;
  const personal: TeamMods = {};
  if (source.damage) personal.damage = source.damage;
  if (source.overloadDamage) personal.overloadDamage = source.overloadDamage;
  if (source.allElement) personal.allElement = source.allElement;
  if (source.breakDamage) personal.breakDamage = source.breakDamage;
  if (source.breakNonOverload) personal.breakNonOverload = source.breakNonOverload;
  if (source.overloadElement) personal.overloadElement = source.overloadElement;
  return hasTeamMods(personal) ? mergeTeamMods(mods, personal) : mods;
}

function scaledAttributes(attrs: Record<string, number> | undefined, multiplier: number): Record<string, number> | undefined {
  if (!attrs || !multiplier) return undefined;
  return multiplier === 1 ? attrs : Object.fromEntries(Object.entries(attrs).map(([id, value]) => [id, value * multiplier]));
}

function evaluateActorSnapshot(
  state: SimState, actors: Map<number, RotationActorBuild>, actorIndex: number, action: RotationSegment,
  time: number, heroMode: boolean, enemy?: EnemyState, active=actorIndex, harmony?: string, detail=true, critical?:BattleHandle,
): ActorSnapshot {
  const actor = actors.get(actorIndex);
  const kind = hitScope(action.component,actionKindOf(action));
  const basePanel = heroMode && actor?.buffs?.stats ? actor.buffs.stats.totals : action.panel;
  const baseSelf = heroMode ? (action.selfMods ?? actor?.selfMods ?? {}) : {};
  let mods: TeamMods = { ...baseSelf };
  const bundles: StatBundle[] = [];
  const snapshots: RotationBuffSnapshot[] = [];
  const seenSnapshot = new Set<string>();
  const addSnapshot = (item: RotationBuffSnapshot) => {
    if (seenSnapshot.has(item.id)) return;
    seenSnapshot.add(item.id);
    snapshots.push(item);
  };
  const modSources: RotationModSource[] = [];
  const hoof=heroMode?undefined:state.pets.get(actorIndex)?.hoof;
  let validUntil=detail || hoof?.length ? time : Infinity;
  if (hoof?.length) {
    const value=hoofEfficiency(state.pets.get(actorIndex)!,time);
    if (value>0) {
      const name=`铁蹄 · 期望架势破坏效率 +${Number(value.toFixed(2))}%`;
      bundles.push({name,sourceId:'5101218',white:false,attributes:{222:value*100}});
      addSnapshot({id:`hoof:${actorIndex}`,name,kind:'efficiency',value,stacks:1,remainingMs:hoof[hoof.length-1].until-time});
    }
  }
  if (harmony) {
    const label=`深渊 · 谐动（${harmony}印记）`;
    bundles.push({name:label,sourceId:'2030003',attributes:{125:3000},white:false});
    addSnapshot({id:'abyss:2030003',name:label,stacks:1,kind:'damage',value:30,remainingMs:null});
  }
  const pushMods = (label: string, source: TeamMods) => {
    for (const kind of ['damage', 'overloadDamage', 'allElement', 'breakDamage', 'breakNonOverload'] as const) {
      const value = source[kind];
      if (value) modSources.push({ label, kind, value });
    }
    if (source.vulnerability) modSources.push({ label, kind: 'vulnerability', value: source.vulnerability });
    if (source.mitigationReduction) modSources.push({label,kind:'mitigationReduction',value:source.mitigationReduction});
    if (source.defenseReduction) modSources.push({ label, kind: 'defenseReduction', value: source.defenseReduction });
    if (source.flatDefenseReduction) modSources.push({ label, kind: 'flatDefenseReduction', value: source.flatDefenseReduction });
    for (const [element, value] of Object.entries(source.vulnerabilityElement ?? {})) {
      if (value) modSources.push({ label, kind: 'vulnerability', element, value });
    }
    for (const [element,value] of Object.entries(source.resistanceReduction??{})) {
      if (value) modSources.push({label,kind:'resistanceReduction',element,value});
    }
    for (const [element, value] of Object.entries(source.overloadElement ?? {})) {
      if (value) modSources.push({ label, kind: 'overloadElement', element, value });
    }
  };

  // 先按受益者和命中目标筛选，再沿用毕业搭配的同状态择强规则。每个来源单独计时。
  const activeBonuses:{owner:number;effect:Bonus;count:number;seconds:number|null}[]=[];
  for (const [owner, build] of actors) {
    const program = build.buffs?.program;
    const battle = state.battles.get(owner);
    if (!program || !battle) continue;
    for (const bonus of program.bonuses) {
      if (bonus.only && bonus.only !== kind) continue;
      if (bonus.blockedBy && battle.stacks(bonus.blockedBy) > 0) continue;
      const enemyModifier = enemyBonus(bonus);
      // 离场注入之前本人先免疫同一个包；再次切回也不能补领。米蒂的主控增益随在场者转移。
      if(bonus.recipient==='others'&&owner===actorIndex||bonus.recipient==='leader'&&active!==actorIndex)continue;
      const instance = enemyModifier ? enemy?.instance : undefined;
      if (enemyModifier && !instance) continue;
      if (!enemyModifier && (!heroMode || owner!==actorIndex && !bonus.recipient)) continue;
      const status=bonus.recipient==='healed' && owner!==actorIndex ? `${bonus.status}:team` : bonus.status;
      const count = bonus.brokenTarget ? Number(!!enemy?.broken) : battle.stacks(status, instance);
      if (count < (bonus.threshold ?? 1)) continue;
      const seconds = !detail ? null : bonus.brokenTarget && enemy ? (enemy.brokenUntil-time)/1000 : battle.remainingSeconds(status, instance);
      activeBonuses.push({owner,effect:bonus,count,seconds});
    }
  }
  const selected=actors.size>1 && activeBonuses.length>1 ? strongestBonuses(activeBonuses) : activeBonuses;
  for (const {owner,effect:bonus,count,seconds} of selected) {
    const multiplier = bonus.threshold ? 1 : count;
    const receives = heroMode && (owner===actorIndex || !!bonus.recipient);
    const suffix=bonus.resistanceReduction?` · ${bonus.source.id==='19900161'?'全属性':[...'无火风地木冰水雷光暗'].filter(el=>bonus.resistanceReduction![el]).join('')}减抗`:bonus.mitigationReduction?' · 通用减免降低':'';
    const label = `${bonus.source.label}${suffix}${count > 1 ? ` · ${count}层` : ''}`;
    const attrs = receives ? scaledAttributes(bonus.attributes, multiplier) : undefined;
    if (attrs) bundles.push({name:label,attributes:attrs,white:false,member:owner,sourceId:bonus.source.id,stacks:count,detail:bonus.source.text});
    const effectMods: TeamMods = {};
    if (receives) {
      if (bonus.overloadDamage) effectMods.overloadDamage = bonus.overloadDamage * multiplier;
      if (bonus.allElement) effectMods.allElement = bonus.allElement * multiplier;
      if (bonus.breakNonOverload) effectMods.breakNonOverload = bonus.breakNonOverload * multiplier;
    }
    if (bonus.breakDamage) effectMods.breakDamage=bonus.breakDamage*multiplier;
    if (bonus.vulnerability) effectMods.vulnerability = bonus.vulnerability * multiplier;
    if (bonus.mitigationReduction) effectMods.mitigationReduction=bonus.mitigationReduction*multiplier;
    if (bonus.defenseReduction) effectMods.defenseReduction = bonus.defenseReduction * multiplier;
    if (bonus.flatDefenseReduction) effectMods.flatDefenseReduction = bonus.flatDefenseReduction * multiplier;
    if (bonus.vulnerabilityElement) {
      effectMods.vulnerabilityElement = Object.fromEntries(Object.entries(bonus.vulnerabilityElement).map(([el, v]) => [el, v * multiplier]));
    }
    if (bonus.resistanceReduction) effectMods.resistanceReduction=Object.fromEntries(Object.entries(bonus.resistanceReduction).map(([el,v])=>[el,v*multiplier]));
    mods = addEnemyMods(mods, effectMods);
    mods = addPersonalMods(mods, effectMods);
    if (!detail) continue;
    pushMods(label, effectMods);
    addSnapshot({
      id: `program:${owner}:${bonus.source.id}:${bonus.status}`, name: label,
      stacks: count, remainingMs: seconds === null ? null : Math.round(seconds * 1000), kind: primaryKindOfMods(effectMods, attrs), value: valueOfMods(effectMods),
      ...(bonus.resistanceReduction && bonus.source.id.startsWith('107002') ? {description:'二定弦：命中后降低目标风、木属性抗性各 15%，持续 24 秒。'}
        : bonus.source.text ? { description: bonus.source.text } : {}),
    });
  }

  // 技能/奇波/定弦正文触发的限时增益，以及开场常驻增益。
  const applicable = new Map<string, ActiveTimedBuff>();
  const stagger: Record<string,number> = {};
  if(state.custom) {
    const {battle,regular,scoped,branches,gear}=state.custom;
    for(const effect of branches.length?[...regular,...state.custom.critical]:regular) {
      if(!receives(effect,actorIndex,active,heroMode,enemy))continue;
      const instance=scoped.has(effect.id)?enemy?.instance:undefined;
      const source=effect.trigger?.event==='critical'?critical:battle;
      const count=source?source.stacks(effect.id,instance):branches.reduce((sum,b)=>sum+b.probability*b.state.stacks(effect.id,instance),0);
      if(!count)continue;
      const {attributes,mods:extra,efficiency}=effectValue(effect,count);
      const label=`自定义效果 · ${effect.name}`;
      if(attributes)bundles.push({name:label,attributes,white:false,stacks:count});
      if(efficiency) {
        const key=effect.scope==='enemy'||effect.scope==='target'?'*':'source';
        stagger[key]=(stagger[key]??0)+efficiency;
      }
      if(extra)mods=mergeTeamMods(mods,extra);
      if(!detail)continue;
      if(extra)pushMods(label,extra);
      const seconds=source?.remainingSeconds(effect.id,instance)??null;
      const expectedStacks=!source&&branches.some(b=>b.state.stacks(effect.id,instance)!==Math.round(count)||
        b.state.remainingSeconds(effect.id,instance)!==branches[0].state.remainingSeconds(effect.id,instance));
      const window=source?seconds:branches[0].state.remainingSeconds(effect.id,instance);
      const until=effect.condition==='broken'?enemy?.brokenUntil:effect.condition==='enraged'?enemy?.rageUntil:undefined;
      const remaining=Math.min(window===null?Infinity:Math.round(window*1000),until===undefined?Infinity:until-time);
      addSnapshot({id:effect.id,name:effect.name,stacks:expectedStacks?count:Math.round(count),expectedStacks,remainingMs:Number.isFinite(remaining)?remaining:null,
        kind:effect.kind,value:effect.value,description:effect.description});
    }
    if(critical&&heroMode)for(const {bonus,owner,id} of gear) {
      const stacks=critical.stacks(id);
      if(owner!==actorIndex||!stacks)continue;
      bundles.push({name:`${bonus.source.label} · ${stacks}层`,white:false,sourceId:bonus.source.id,stacks,
        attributes:Object.fromEntries(bonus.attrs.map((attr,i)=>[attr,bonus.values[i]*stacks]))});
    }
  }
  for (const store of [state.buffs, enemy?.debuffs]) if (store) for (let entry of store.values()) {
    const def = entry.def;
    if (!detail) {
      if (entry.beginsAt!==undefined && entry.beginsAt>time) validUntil=Math.min(validUntil,entry.beginsAt);
      if (entry.expiresAt!==undefined && entry.expiresAt>time) validUntil=Math.min(validUntil,entry.expiresAt);
    }
    if (!inWindow(entry,time)) continue;
    if(entry.grants){
      // 队伍和分叉共用不可变记录。快照在最近一个实例过期时失效，不能沿用最后一次的截止时间。
      const grants=entry.grants.filter(g=>g.end>time);
      if(!grants.length)continue;
      validUntil=Math.min(validUntil,grants[0].end);
      entry={...entry,stacks:grantTotal(grants),expiresAt:grants[0].end};
    }
    if (def.recipient !== undefined && (!heroMode || def.recipient !== actorIndex)) continue;
    if (def.scope === 'self' && (!heroMode || def.owner !== actorIndex)) continue;
    if (def.scope === 'pet' && (heroMode || def.owner !== actorIndex)) continue;
    if (def.scope === 'pets' && (heroMode || def.petElements && !def.petElements.some(e=>actor?.petCombat?.elements.includes(e)))) continue;
    // 当前主控随切换变化；后台角色与奇波不能继承主控限定增益。
    if (def.scope === 'leader' && (!heroMode || active!==actorIndex)) continue;
    if (def.onlyAction && def.onlyAction !== kind) continue;
    const key = def.group ?? def.id;
    const previous = applicable.get(key);
    if (!previous || buffWeight(previous) < buffWeight(entry) ||
      (def.windowStacks && previous.def.owner===def.owner && entry.stacks===previous.stacks && (entry.beginsAt??0)>(previous.beginsAt??0))) applicable.set(key, entry);
  }
  for (const entry of applicable.values()) {
    const def = entry.def;
    const multiplier = def.stackMode === 'strongest' ? 1 : entry.stacks;
    let attrs = scaledAttributes(def.attributes, multiplier);
    if (def.fullAttributes && entry.stacks===def.maxStacks) {
      // 单层时 scaledAttributes 复用模板，满层附加值只能写入本次快照。
      attrs={...attrs};
      for (const [key,value] of Object.entries(def.fullAttributes)) attrs[key]=(attrs[key]??0)+value;
    }
    if (def.stagger) {
      const element = def.stagger.element ?? '*';
      stagger[element]=(stagger[element]??0)+def.stagger.percent*multiplier;
    }
    if (attrs && def.scope !== 'enemy') {
      bundles.push({
        name: `${def.name}${entry.stacks > 1 ? ` · ${entry.stacks}层` : ''}`,
        attributes: attrs, white: false, ...(def.detail ? { detail: def.detail } : {}),
        member: def.owner, sourceId: def.id, stacks: entry.stacks,
      });
    }
    if (def.mods) {
      const scaledMods: TeamMods = {};
      if (def.mods.vulnerability) scaledMods.vulnerability = def.mods.vulnerability * multiplier;
      if (def.mods.mitigationReduction) scaledMods.mitigationReduction=def.mods.mitigationReduction*multiplier;
      if (def.mods.resistanceReduction) scaledMods.resistanceReduction=Object.fromEntries(Object.entries(def.mods.resistanceReduction).map(([el,v])=>[el,v*multiplier]));
      if (def.mods.vulnerabilityElement) scaledMods.vulnerabilityElement = Object.fromEntries(Object.entries(def.mods.vulnerabilityElement).map(([el, v]) => [el, v * multiplier]));
      if (def.mods.defenseReduction) scaledMods.defenseReduction = def.mods.defenseReduction * multiplier;
      if (def.mods.flatDefenseReduction) scaledMods.flatDefenseReduction = def.mods.flatDefenseReduction * multiplier;
      if (def.mods.overloadElement) scaledMods.overloadElement = Object.fromEntries(Object.entries(def.mods.overloadElement).map(([el, v]) => [el, v * multiplier]));
      if (def.mods.damage) scaledMods.damage = def.mods.damage * multiplier;
      if (def.mods.overloadDamage) scaledMods.overloadDamage = def.mods.overloadDamage * multiplier;
      if (def.mods.allElement) scaledMods.allElement = def.mods.allElement * multiplier;
      if (def.mods.breakDamage) scaledMods.breakDamage = def.mods.breakDamage * multiplier;
      if (def.mods.breakNonOverload) scaledMods.breakNonOverload = def.mods.breakNonOverload * multiplier;
      mods = addEnemyMods(mods, scaledMods);
      mods = addPersonalMods(mods, scaledMods);
      if (detail) pushMods(`${def.name}${entry.stacks > 1 ? ` · ${entry.stacks}层` : ''}`, scaledMods);
    }
    if (detail) addSnapshot({
      id: def.id, name: `${def.name}${entry.stacks > 1 ? ` · ${entry.stacks}层` : ''}`, stacks: entry.stacks,
      remainingMs: entry.expiresAt !== undefined ? Math.max(0, entry.expiresAt - time) : null,
      kind: def.stagger ? 'efficiency' : def.attributeKind??primaryKindOfMods(def.mods ?? {}, attrs),
      value: def.attributeKind ? Object.values(attrs!)[0]/100 : (def.stagger?.percent ?? valueOfMods(def.mods ?? {}))*multiplier,
      ...(def.detail ? { description: def.detail } : {}),
    });
  }

  let panel: Record<string, number>;
  let explanation: ActorSnapshot['explanation'];
  if (heroMode && actor?.buffs?.stats) {
    panel = applyBonuses(actor.buffs.stats, bundles);
    if (detail) explanation = {
      stats: {
        ...actor.buffs.stats,
        bundles: [...actor.buffs.stats.bundles, ...bundles],
        selfMods: { ...baseSelf },
      },
      sources: modSources,
    };
  } else if (!heroMode) {
    panel = { ...basePanel };
    for (const bundle of bundles) addPetAttributes(panel,actor?.petCombat?.base ?? basePanel,bundle.attributes);
    if (detail) explanation = {
      stats: {
        ...({ raw: basePanel, totals: basePanel } as StatsResult),
        bundles: [{ name: '奇波面板', attributes: basePanel, white: true }, ...bundles],
        selfMods: {},
      },
      sources: modSources,
    };
  } else {
    panel = { ...basePanel };
    for (const bundle of bundles) addPetAttributes(panel,basePanel,bundle.attributes);
  }
  return { panel, mods, stagger, validUntil, bonuses:bundles, buffs: snapshots, ...(explanation ? { explanation } : {}) };
}

function energySnapshot(state: SimState): Record<number, RotationEnergySnapshot> {
  const out: Record<number, RotationEnergySnapshot> = {};
  for (const [index, energy] of state.energy) {
    out[index] = {
      hero: Math.round(energy.hero * 1000) / 1000,
      heroMax: energy.heroMax,
      pet: Math.round(energy.pet * 1000) / 1000,
      petMax: energy.petMax,
    };
  }
  return out;
}

function echoStatus(state: SimState, actor: RotationActorBuild, skill: string, timeMs: number) {
  const max = echoCharges(skill, actor.grade ?? 0);
  const pending = (state.echoDue.get(actor.index) ?? []).filter(t => t > timeMs);
  return { available: max - pending.length, max, readyAt: pending.length < max ? 0 : Math.min(...pending) };
}

function triggerReady(state: SimState, actor: number, name: string, seconds: number, time: number) {
  const key = `${actor}:${name}`;
  if (time < (state.triggerDue.get(key) ?? 0)) return false;
  state.triggerDue.set(key, time + seconds * 1000);
  return true;
}

function changeEcho(state: SimState, actor: RotationActorBuild, time: number, trigger: keyof typeof echoChanges) {
  const { change, lockout, shared }: EchoChangeRule = echoChanges[trigger];
  if (lockout && !triggerReady(state, actor.index, trigger, lockout, time)) return;
  // 夏儿的回能与减秒共用同一个十秒判定，旧轴回退到命中时也沿用该判定。
  if (trigger === 'spear') restore(state.energy.get(actor.index)!, 3);
  if (change === 'refresh') {
    // 与毕业搭配计时轴一致，按刷新全部充能估算。末音星携同时恢复，不自动触发切换。
    state.echoDue.delete(actor.index);
    state.readyAt.delete(`${actor.index}:10900121`);
    return;
  }
  for (const [owner, due] of state.echoDue) {
    if (!shared && owner !== actor.index) continue;
    for (let i = 0; i < due.length; i++) if (due[i] > time) due[i] = Math.max(time, due[i] - change * 1000);
  }
}

function skillStatesSnapshot(state: SimState, actors: RotationActorBuild[], timeMs: number): RotationSkillStateSnapshot[] {
  return actors.map(actor => {
    const remaining = (skillId: string | undefined) => skillId
      ? Math.max(0, Math.round(((state.readyAt.get(`${actor.index}:${skillId}`) ?? 0) - timeMs) * 1000) / 1000)
      : 0;
    const starSkillId = actor.skills?.starSkillId;
    const star = starSkillId && echoStatus(state, actor, starSkillId, timeMs);
    const ultSkillId = actor.skills?.ultSkillId;
    const petSkillId = actor.skills?.petSkillId;
    return {
      actor: actor.index,
      starRemainingMs: star ? Math.max(0, Math.round((star.readyAt - timeMs) * 1000) / 1000) : 0,
      ...(star && star.max > 1 ? { starCharges: star.available, starMaxCharges: star.max } : {}),
      ultRemainingMs: remaining(ultSkillId),
      petRemainingMs: remaining(petSkillId),
      ...(starSkillId ? { starSkillId } : {}),
      ...(ultSkillId ? { ultSkillId } : {}),
      ...(petSkillId ? { petSkillId } : {}),
    };
  });
}

export function rotationEnemySnapshot(enemy: EnemyState, wave: number, timeMs: number): RotationEnemySnapshot {
  const brokenRemainingMs = enemy.broken ? Math.max(0, enemy.brokenUntil - timeMs) : 0;
  return {
    wave,
    id: enemy.id,
    name: enemy.name,
    hp: Math.round(enemy.hp),
    maxHp: Math.round(enemy.maxHp),
    toughness: enemy.canBreak ? Math.round(enemy.toughness) : 0,
    toughnessMax: enemy.canBreak ? Math.round(enemy.toughnessMax) : 0,
    broken: enemy.broken && enemy.brokenUntil > timeMs,
    brokenRemainingMs,
    ...(brokenRemainingMs>0 && brokenRemainingMs<=(enemy.recovery?.endMs??0)?{breakEnding:true}:{}),
    ...(immediateJoint(enemy,timeMs)?{preBreak:true}:enemy.alive && enemy.jointUntil > timeMs && !enemy.broken ? { jointRemainingMs: enemy.jointUntil - timeMs } : {}),
    ...(enemy.alive&&enemy.bindUntil&&enemy.bindUntil>timeMs?{bindRemainingMs:enemy.bindUntil-timeMs}:{}),
    ...(enemy.alive&&enemy.shockUntil&&enemy.shockUntil>timeMs?{shockRemainingMs:enemy.shockUntil-timeMs}:{}),
    ...(enemy.alive&&enemy.freezeUntil&&enemy.freezeUntil>timeMs?{freezeRemainingMs:enemy.freezeUntil-timeMs}:{}),
    enraged: enemy.enraged && (enemy.rageUntil === undefined || enemy.rageUntil > timeMs),
    ...(enemy.rageStart !== undefined && enemy.rageStart === enemy.rageUntil ? { rageTriggered: true } : {}),
    ...(enemy.rageUntil !== undefined && enemy.rageUntil > timeMs
      ? { rageRemainingMs: enemy.rageUntil - timeMs, rageReduction: enemy.rageReduction, rageCustom:enemy.rageCustom } : {}),
    barIndex: enemy.barIndex,
    barCount: enemy.hpBars.length,
    enrageStageId: enemy.enrageStageId,
    enrageName: enemy.enrageName,
    enrageDescription: enemy.enrageDescription,
    alive: enemy.alive,
  };
}

function snapshotAll(state: SimState, timeMs: number): RotationEnemySnapshot[] {
  return state.waves.flatMap((wave, waveIndex) => wave.map(enemy => rotationEnemySnapshot(enemy, waveIndex, waveIndex>state.waveIndex?0:timeMs)));
}

// WeaknessPointChange：同一属性内合并，来源、目标通用、目标元素、等级逐步单精度相乘。
function hitToughness(weak:number, panel:ActorSnapshot['panel'], stagger:ActorSnapshot['stagger'],
  element:DamageComponent['element'], enemy:EnemyState, level:number, baseBonus=0) {
  const power=panel['230']??0;
  if (!(weak>0 && power>0)) return 0;
  const f=Math.fround;
  // 属性 222 默认 10000。模式 2 先乘基础值，模式 1 的固定效率最后加入。
  const source=Math.max(0,f(1+baseBonus)+f((panel['222']??0)/10000+(stagger.source??0)/100));
  const target=Math.max(0,1+(stagger['*']??0)/100)*(enemy.rage?.breakRate??10000)/10000;
  const elemental=Math.max(0,1+(stagger[primaryElement(element)]??0)/100);
  let value=f(f(f(weak)/10000)*f(power));
  value=f(value*f(source));
  value=f(value*f(target));
  value=f(value*f(elemental));
  return roundHalfUp(f(value*f(levelPressure(enemy.level-level,true))));
}

interface WeaknessChange {
  broken: boolean;
  before: number;
  after: number;
  instant: boolean;
  applied: boolean;
}

function breakWindow(enemy:EnemyState) {
  return (enemy.breakDurationMs??ROTATION_BREAK_MS)+(enemy.recovery?.endMs??0);
}

// 从最近一次实际损失的值积分，避免克隆、后台事件和显示采样次数改变结果。
function recoveredToughness(enemy:EnemyState,at:number) {
  const r=enemy.recovery;
  if(!r?.rateBp || r.delayMs<=0 || at<=enemy.recoveryAt+r.delayMs || enemy.recoveryFrom>=enemy.toughnessMax)return enemy.toughness;
  const seconds=Math.fround((at-enemy.recoveryAt-r.delayMs)/1000);
  const gain=Math.fround(Math.fround(Math.fround(r.rateBp/10000)*seconds)*enemy.toughnessMax);
  return Math.min(enemy.toughnessMax,Math.fround(enemy.recoveryFrom+gain));
}

// 本地节点与预破提示用初始化时缓存的上限；强制击破另查实时阈值。
function jointThreshold(enemy:EnemyState,bp:number) {
  return Math.fround(Math.fround(bp/10000)*enemy.initialMax);
}

function immediateJoint(enemy:EnemyState,at:number) {
  if(!enemy.alive||!enemy.canBreak||enemy.broken||enemy.breakBlocked||enemy.rage && (enemy.rageUntil??Infinity)>at)return false;
  if(enemy.forceAt!==undefined && at>=enemy.forceAt)return true;
  const current=recoveredToughness(enemy,at);
  return current>0 && (current<=jointThreshold(enemy,enemy.preBreakBp)||!!enemy.forceBreak && current===enemy.toughness);
}

// WeaknessPointChange 先判断目标强制状态，再判断元素。提示、预破阈值和动态成长互相独立。
function preBreakThreshold(enemy:EnemyState) {
  return Math.fround(Math.fround(enemy.preBreakBp/10000)*enemy.toughnessMax);
}

function applyWeaknessChange(enemy: EnemyState, amount: number, time: number, timerMs: number, oneBreak = false): WeaknessChange {
  const before = enemy.toughness;
  const forced=oneBreak && !!enemy.forceBreak;
  const instant=forced && ((!enemy.breakBlocked && !enemy.rage) || before<preBreakThreshold(enemy));
  if (instant) enemy.toughness=0;
  else if (forced || !enemy.lockBreakWeakPoint) {
    // 强制写零绕开下限。普通写入保留小数，也不把已低于下限的架势补回去。
    const floor=enemy.rage?Math.fround(Math.fround(enemy.rage.breakFloor/10000)*enemy.toughnessMax):0;
    enemy.toughness=Math.max(Math.min(before,floor),Math.fround(before-amount));
    if(enemy.forceBreak && enemy.toughness>preBreakThreshold(enemy)) enemy.forceBreak=false;
  }
  const applied=enemy.toughness!==before;
  if(applied) {
    enemy.recoveryAt=time;
    enemy.recoveryFrom=enemy.toughness;
  }
  if (enemy.toughness === 0 && before > 0) {
    enemy.jointUntil = 0;
    enemy.broken = true;
    enemy.brokenUntil = time + breakWindow(enemy);
    if(enemy.growthBp?.length) {
      enemy.breakCount=Math.min(enemy.breakCount+1,enemy.growthBp.length);
      const rate=Math.fround(enemy.growthBp[enemy.breakCount-1]/10000);
      enemy.toughnessMax=Math.fround(enemy.initialMax*Math.fround(1+rate));
    }
    return {broken:true,before,after:0,instant,applied};
  }
  if(enemy.toughness<=jointThreshold(enemy,enemy.preBreakBp))enemy.jointUntil=0;
  else if (timerMs > 0 && !enemy.rage && !enemy.breakBlocked && enemy.joint?.points.some(point => {
    const threshold = jointThreshold(enemy,point);
    return before > threshold && enemy.toughness <= threshold;
  })) enemy.jointUntil = time + timerMs;
  return {broken:false,before,after:enemy.toughness,instant,applied};
}

function expireEnemies(state: SimState, timeMs: number): void {
  for (const enemy of state.waves[state.waveIndex]??[]) {
    if (enemy.rageUntil !== undefined && enemy.rageUntil <= timeMs) {
      enemy.enraged = false;
      enemy.rageReduction = undefined;
      enemy.rage=undefined;
      enemy.rageCustom=undefined;
    }
    if(!enemy.alive || !enemy.canBreak)continue;
    if(enemy.forceAt!==undefined && timeMs>=enemy.forceAt) {
      if(!enemy.broken) {
        const point=Math.fround(preBreakThreshold(enemy)-1);
        enemy.toughness=enemy.recoveryFrom=Math.min(enemy.toughnessMax,point>0?point:1);
        enemy.forceBreak=true;
        enemy.jointUntil=0;
        enemy.recoveryAt=enemy.forceAt;
      }
      enemy.forceAt=undefined;
    }
    if (enemy.broken && enemy.brokenUntil <= timeMs) {
      if (enemy.debuffs.delete('pursuit')) state.buffRevision++;
      enemy.broken = false;
      enemy.brokenUntil = 0;
      enemy.toughness = enemy.toughnessMax;
      enemy.recoveryFrom=enemy.toughness;
      if(enemy.toughness>preBreakThreshold(enemy)) enemy.forceBreak=false;
    } else if(enemy.broken && enemy.recovery) {
      const duration=enemy.breakDurationMs??ROTATION_BREAK_MS;
      const elapsed=timeMs-enemy.brokenUntil+duration+enemy.recovery.endMs;
      enemy.toughness=Math.fround(enemy.toughnessMax*Math.fround(Math.max(0,Math.min(1,elapsed/duration))));
    } else if(!enemy.broken && enemy.recovery) {
      const recovered=recoveredToughness(enemy,timeMs);
      if(recovered>enemy.toughness && recovered>preBreakThreshold(enemy))enemy.forceBreak=false;
      enemy.toughness=recovered;
    }
  }
}

function waveAlive(state: SimState, index: number): EnemyState[] {
  return state.waves[index]?.filter(enemy => enemy.alive) ?? [];
}

function damageTarget(enemy:EnemyState, element:string, advantageBonus?:number):TargetProfile {
  return { level:enemy.level,defense:enemy.defense,elementResistance:enemy.elementResistance,
    resistance:enemy.rage && !enemy.rageCustom ? enemy.rage.resistance : enemy.resistance+(enemy.rageReduction??0)*100,suppression:true,
    advantage:elementAdvantage(primaryElement(element),enemy.elements),advantageBonus,receivedRestraintBp:enemy.receivedRestraintBp,
    broken:enemy.broken && enemy.canBreak,canBreak:enemy.canBreak,baseBreakDamage:enemy.baseBreakDamage,enemyCategory:enemy.category,enemyElements:enemy.elements };
}

function advanceWave(state: SimState, waves: RotationWave[], timeMs: number, effects: RotationSimulateInput['effects'], maxMs: number): boolean {
  if (waveAlive(state, state.waveIndex).length > 0) return false;
  let next = state.waveIndex + 1;
  while (next < state.waves.length && waveAlive(state, next).length === 0) next++;
  if (next >= state.waves.length) {
    state.killed = true;
    state.killTimeMs = timeMs;
    return true;
  }
  if (timeMs > 0) {
    const arrival=timeMs+Math.max(0,waves[state.waveIndex]?.gapMs??0);
    state.time=Math.min(maxMs,arrival);
    // 截止时仍在换波空档：下一波尚未入场，截止毫秒也没有可选目标。
    if(arrival>maxMs){
      state.awaitingWave=true;
      state.cycles.clear();
      state.dots.length=0;
      return false;
    }
  }
  if(state.custom?.scoped.size) {
    const old=state.waves[state.waveIndex].map(e=>e.instance);
    state.custom.battle.forgetEnemies(old);
    for(const branch of state.custom.branches)branch.state.forgetEnemies(old);
  }
  state.waveIndex = next;
  for (const enemy of state.waves[next]) {
    enemy.recoveryAt=state.time;
    if(enemy.forceAt!==undefined)enemy.forceAt+=state.time;
    if (enemy.broken) enemy.brokenUntil+=state.time;
    syncEnemyBars(enemy, state.time, effects);
  }
  return false;
}

export function emptyRotationState(): Omit<RotationSimulation, 'rows' | 'finalEnemies'> {
  return { totalDamage: 0, killTimeMs: 0, actions: 0, killed: false, valid: false, waves: 0 };
}

/**
 * 连续排轴执行器：每次 step 执行一次施放动作（可包含按顺序排列的第一击、后续段与派生段）。
 * 不把段列表当作整体循环；每个伤害段再按命中次数逐击结算架势与回能。
 */
export class RotationRunner {
  readonly input: RotationSimulateInput;
  readonly maxMs: number;
  readonly collectRows: boolean;
  readonly strict: boolean;
  readonly actorMap: Map<number, RotationActorBuild>;
  private readonly oneBreak: ReadonlySet<number>;
  private readonly state: SimState;
  private started: boolean;

  constructor(input: RotationSimulateInput, state?: SimState, started = false, oneBreak?:ReadonlySet<number>) {
    this.input = input;
    this.maxMs = input.maxMs ?? ROTATION_TIME_LIMIT_MS;
    this.collectRows = input.collectRows ?? true;
    this.strict = input.strict ?? false;
    this.actorMap = new Map(input.actors.map(actor => [actor.index, actor]));
    this.oneBreak = oneBreak ?? new Set(input.data.oneBreak ?? []);
    if (state) {
      this.state = state;
      this.started = started;
    } else {
      const abyss = new Map(input.actors.map((actor, i) => [actor.index, abyssSetup(input.effects, actor.index, i === 0,actor.profession)]));
      this.state = {
        custom:compileCustomEffects(input.effects,input.actors),
        abyss, abyssIds: new Set(input.effects.flatMap(e => e.kind === 'abyss' && e.presetId ? [e.presetId] : [])),
        time: 0, waveIndex: 0, waves: cloneWaves(input.waves, input.data), prevActor: input.actors.find(a => a.index === 0)?.index,
        readyAt: new Map(), echoDue: new Map(), triggerDue: new Map(), follows: new Map(), cycles: new Map(), energy: initialEnergy(input.actors), symphoria: new Map(),
        battles: initialBattles(input.actors), buffs: initialBuffs(input.actors), buffRevision: 0,
        marks: {}, totalDamage: 0, pets:new Map(), critical:new Map(), dots:[],
        rows: [], actions: 0, valid: true, killed: false, killTimeMs: 0,
      };
      for (const { statics } of abyss.values()) for (const def of statics) applyTimedBuff(this.state, def, 0);
      this.started = false;
    }
  }

  clone(): RotationRunner {
    return new RotationRunner(this.input, cloneState(this.state), this.started,this.oneBreak);
  }

  private ensureStarted(): void {
    if (this.started) return;
    this.started = true;
    if (this.state.prevActor !== undefined) this.enterField(this.state.prevActor);
    // 清空开场已全灭的波次不消耗时间。
    for (const enemy of this.state.waves[0] ?? []) syncEnemyBars(enemy, 0, this.input.effects);
    advanceWave(this.state, this.input.waves, 0, this.input.effects, this.maxMs);
  }

  private enterField(actor:number) {
    const state=this.state;
    state.prevActor=actor;
    // 奇波出入场没有单独的行为轨道，按搭档交接时点重新起算在场时间。
    if (this.actorMap.get(actor)?.petCombat) {
      const history:PetHistory=state.pets.get(actor)??{casts:0,last:0,contacts:0};
      history.entered=state.time;
      state.pets.set(actor,history);
    }
    state.battles.get(actor)?.dispatch({kind:'fieldEnter',actor:'main'});
    customEvent(state,actor,{kind:'fieldEnter'});
    runTriggersForActor(state,this.actorMap,actor,state.time,{on:'enter'});
  }

  /** 分享轴已明确记录的行前事件。敌方生命和架势仍由本页逐击决定。 */
  private beforeRow(facts:RotationSegment['beforeAction'],active=this.state.prevActor,time=this.state.time) {
    if (!facts) return;
    const state=this.state;
    if(facts.hp) {
      for(const {heroId,index} of this.input.actors) {
        if (!heroId || facts.hp[heroId]===undefined) continue;
        const hp=facts.hp[heroId];
        dispatchBattleEvent(state,index,{kind:hp>=80?'highHp':'notHighHp'});
        if(hp<20&&(state.hpFacts?.[heroId]??100)>=20) dispatchBattleEvent(state,index,{kind:'lowHp'});
      }
      state.hpFacts={...state.hpFacts,...facts.hp};
    }
    if(active===undefined) return;
    if(facts.shieldLost) {
      const lost=new Set([active]);
      // 技能盾属于全队；离场时已授予的固定攻击有独立的 24 秒时限。
      for(const [owner,form] of state.follows) if((form.shield??0)>time) lost.add(owner);
      for(const owner of lost) {
        const form=state.follows.get(owner);
        if(form?.shield) state.follows.set(owner,{...form,shield:0});
        dispatchBattleEvent(state,owner,{kind:'shieldLost'});
      }
    }
    if(facts.hurt) dispatchBattleEvent(state,active,{kind:'hurt'});
    if(facts.dodge) dispatchBattleEvent(state,active,{kind:'dodge'});
  }

  get done(): boolean {
    return this.state.killed || !this.state.valid;
  }

  get killed(): boolean {
    return this.state.killed;
  }

  get valid(): boolean {
    return this.state.valid;
  }

  get invalidReason(): string | undefined {
    return this.state.invalidReason;
  }

  get timeMs(): number {
    return this.state.recovery?.end??this.state.time;
  }

  /** 搜索下界只取已走到的窗口，不能用尚未选择的完整后摇剪掉较快的后继。 */
  get earliestMs() { return this.state.time; }

  get currentActor() { return this.state.prevActor; }

  hasFastHeavy(actor:number) { return !!this.state.follows.get(actor)?.fastHeavy; }
  starReset(actor:number) { return this.state.pets.get(actor)?.last??0; }
  petCooldowns(actor:number){return this.state.pets.get(actor)?.procCooldowns??[];}
  hasBoxing(actor:number) { return !!this.state.follows.get(actor)?.enhancedEcho; }
  waterChargeUntil(actor:number) {return this.state.follows.get(actor)?.waterCharge??0;}

  /** 独立于技能冷却的触发时钟。继承连击与枫糖本人共用爆炸冷却。 */
  triggerBoundary(actor:number,name:'abby'|'overload'|'spear'|'shield'|'1901150'|'mapleBurst'|'starGift') {
    if(name==='starGift'){
      const {giftReadyAt,carryAt}=this.state;
      return carryAt!==undefined && giftReadyAt!==undefined && giftReadyAt<=carryAt+3000 ? giftReadyAt : undefined;
    }
    if(name==='mapleBurst'){
      const owner=this.input.actors.find(m=>m.heroId==='199008'&&(m.index===actor||(m.grade??0)>=1));
      if(!owner)return;
      actor=owner.index;
      const due=this.state.triggerDue.get(`${actor}:${name}`);
      if(due && actor!==this.currentActor && (this.state.follows.get(actor)?.combo??0)<=due)return;
      return due;
    }
    return this.state.triggerDue.get(`${actor}:${name}`);
  }

  canPickup(action: RotationSegment) {
    const pickup=action.component.pickup;
    return !!pickup && !!this.state.follows.get(action.actor)?.seeds?.[pickup.item]
      .some(lot=>lot.count>0 && lot.endMs>this.timeMs+action.delayMs);
  }

  get totalDamage(): number {
    return this.state.totalDamage;
  }

  get killTimeMs(): number {
    return this.state.killed ? this.state.killTimeMs : this.timeMs;
  }

  get actions(): number {
    return this.state.actions;
  }

  get pendingAttacks(): boolean {
    return this.state.cycles.size > 0 || this.state.dots.length>0;
  }

  /** 取当前即将被替换的实例。命中与替换同一毫秒时，先结算旧实例。 */
  replacementTimes(action:RotationSegment,ready:number,limit:number) {
    const times=new Set<number>();
    const d=action.parts?.[0]?.component??action.component;
    const duration=action.chainMs??action.durationMs;
    const cycle=this.state.cycles.get(action.actor);
    const timing=this.input.data.skills[action.skillId];
    const native=timing && Math.abs(timing.seconds*1000-duration)<0.01;
    const retain=(at:number,offset:number)=>{
      const start=at-offset;
      if(start>ready && at<=limit && start<limit)times.add(start);
    };
    if(d.spiritMoves&&cycle?.kind==='勇气之灵'){
      const offset=native?Math.round(spiritTiming.frame*1000/timing.fps):duration;
      for(let i=cycle.round;i<cycle.attacks.length;i++)retain(cycle.attacks[i].time,offset);
    }else if(d.mapleField&&cycle?.kind==='法阵周期'){
      const offset=native?frameMs(131):duration;
      for(let i=0;i<10-cycle.round;i++)retain(cycle.next+i*1000,offset);
    }else if(d.key==='10800212:0'&&d.summonCast){
      const active=[...this.state.cycles.values()].filter(c=>c.kind==='智慧之灵'&&c.action.actor===action.actor);
      const old=active[0];
      if(active.length>=2&&old.kind==='智慧之灵')for(let i=old.round;i<old.attacks.length;i++)retain(old.attacks[i].time,500);
    }
    return times;
  }

  get hasStackedDamage() {
    return this.state.dots.some(d=>d.stacks);
  }

  /** 只剩快照伤害时，先用所有剩余跳数的伤害上界排除无法击杀的分支。召唤物仍须逐击模拟。 */
  canFinishWithPendingAttacks(): boolean {
    const {cycles,dots}=this.state;
    if (cycles.size) return true;
    if (!dots.length) return false;
    let remaining=this.remainingHp();
    for (const dot of dots) {
      const ticks=Math.min(dot.ticks-dot.tick,1+Math.floor((this.maxMs-dot.next)/dot.interval));
      if (ticks>0) remaining-=dot.stacks?Math.ceil(dot.fullExpected*ticks/dot.ticks)
        :roundExpectation(accruedDamage(dot,dot.tick+ticks))-roundExpectation(accruedDamage(dot));
      if (remaining<=0) return true;
    }
    return false;
  }

  remainingHp(): number {
    let sum = 0;
    for (const wave of this.state.waves) for (const enemy of wave) if (enemy.alive) sum += Math.max(0, enemy.hp);
    return sum;
  }

  summary(): RotationRunnerSummary {
    return {
      timeMs: this.timeMs,
      totalDamage: this.state.totalDamage,
      remainingHp: this.remainingHp(),
      killed: this.state.killed,
      killTimeMs: this.killTimeMs,
      actions: this.state.actions,
      valid: this.state.valid,
      invalidReason: this.state.invalidReason,
    };
  }

  private snapshots(timeMs: number): RotationEnemySnapshot[] {
    return snapshotAll(this.state, timeMs);
  }

  private recoverUntil(from: number, to: number, active = this.state.prevActor) {
    const pools = this.state.energy;
    if (to<=from) return;
    // 一段连续在场期内只有最后一次续期影响下次快照。法阵的伤害跳数、手填等待和生成事件独立。
    if(active!==undefined && this.state.cycles.size)for(const cycle of this.state.cycles.values()) {
      if(cycle.kind!=='法阵周期'||cycle.fieldStart===undefined)continue;
      const t=cycle.fieldStart+Math.min(mapleArea.lastMs,Math.floor((to-cycle.fieldStart)/mapleArea.intervalMs)*mapleArea.intervalMs);
      if(t>from)scanMaple(this.state,cycle.action.actor,active,t);
    }
    const ticks=healingPulses(pools,from,to);
    for (const {time,owner,skill,petCast,shield} of ticks) {
      advanceBattles(this.state,time);
      if(petCast!==undefined){
        // 获盾事件归在场受益者；施治归奇波，不能触发搭档的「携带者进行治疗」。
        if(shield){
          if(active!==undefined)dispatchBattleEvent(this.state,active,{kind:'shield',skill,action:'奇波特技',cast:petCast,target:'main'});
        } else customEvent(this.state,owner,{kind:'heal',skill,action:'奇波特技',cast:petCast,target:'main'},'pet');
      } else dispatchBattleEvent(this.state,owner,{kind:'heal',skill,action:skill==='10800222'?'星携技':'星决技',target:'main'});
    }
    const seconds=Math.min(5,Math.floor(to/1000))-Math.min(5,Math.floor(from/1000));
    if (seconds>0) for (const actor of this.input.actors) {
      if (actor.buffs?.program?.triggers.some(t=>t.on.kind==='second')) {
        const battle=this.state.battles.get(actor.index)!;
        for (let i=0;i<seconds;i++) battle.dispatch({kind:'second',actor:'main'});
      }
    }
    applyGains(pools, pulseGains(this.input.actors, pools, active, from, to));
    for (const actor of this.input.actors) if (actor.petResources?.per20Seconds) restorePet(pools.get(actor.index)!, petPulse(actor,from,to));
  }

  private periodicExtra(extra:PetPart,part:RotationSegment,enemy:EnemyState,snap:ActorSnapshot,history:PetHistory,end:number,vacant:number,gate?:ProcGate){
    const state=this.state,partSkillId=part.skillId,{component,outcomes,periodic,layerResults}=extra;
    if(!periodic)return;
    const ticks=component.hits;
    if(periodic.keepExisting){
      if(!vacant)return;
      for(const o of outcomes)o.probability*=vacant;
      if(component.name==='诅咒')enemy.curses=[...enemy.curses?.filter(w=>w.until>end)??[],
        {until:end+ticks*periodic.intervalMs,mass:outcomes.reduce((n,o)=>n+o.probability,0)}];
    }else if(!gate&&periodic.layerId!==500602035&&!inflictsBleed(partSkillId)){
      const chance=outcomes.reduce((sum,o)=>sum+o.probability,0);
      history.trials=[...history.trials?.filter(t=>t.at+t.duration>end)??[],
        {at:end,targets:[enemy.instance],chance,bleed:periodic.layerId===14003,duration:ticks*periodic.intervalMs}];
    }
    const stacks=periodicStacks(periodic.limit,ticks,outcomes,periodic.layerId,layerResults,end+ticks*periodic.intervalMs);
    const fullExpected=outcomes.reduce((sum,o)=>sum+o.probability*o.result.expected,0);
    const dot:TimedDamage={instance:enemy.instance,part:{...part,component},next:end+periodic.intervalMs,
      interval:periodic.intervalMs,tick:0,ticks,fullExpected,settled:0,refreshedAt:0};
    if (this.collectRows) {
      const branches=stacks.outcomes;
      dot.buffs=snap.buffs;
      dot.calculation={wave:state.waveIndex,enemyName:enemy.name,expected:0,actual:0,panel:snap.panel,result:branches[0].result,
        rageReduction:component.type==='true'?undefined:enemy.rageReduction,rageCustom:enemy.rageCustom,...(branches.length>1||branches[0].probability!==1?{outcomes:branches}:{})};
    }
    if(periodic.keepExisting){
      if(vacant===1)enemy.periodicAccrued.delete(component.name);
      dot.stacks=stacks;
      state.dots.push(dot);
    }else this.queueAilment(dot,stacks,enemy,gate);
  }

  private commitTrial(history:PetHistory,trial:ReturnType<typeof gateRoll>,applied:string[],end:number){
    const state=this.state,interval=trial.gate.due-end;
    // 这次只命中其他目标时，旧目标的层数和到期时间不动，但同来源仍共享成功冷却。
    const lockOther=(d:TimedDamage)=>{
      const old=d.stacks;
      if(!old?.layerId||!gateAffects(trial.gate,old.layerId)||applied.includes(d.instance))return d;
      const {kept}=mergeLayers(old,{...old,outcomes:[]},end,trial.gate);
      return {...d,stacks:{...old,outcomes:kept}};
    };
    for(let i=0;i<state.dots.length;i++)state.dots[i]=lockOther(state.dots[i]);
    for(const e of waveAlive(state,state.waveIndex))if(e.lingering.length)e.lingering=e.lingering.map(lockOther);
    history.procCooldowns=trial.pending;
    history.trials=[...history.trials?.filter(t=>t.at+t.duration+interval>end)??[],
      {at:end,targets:applied,chance:trial.gate.chance,bleed:false,duration:30000,gate:trial.gate}];
  }

  /** 技能事件 6 不检查 14 标签的两项。保留来源与原目标，快照取本分支实际停止时间。 */
  private jointStop(stop:JointStop,active?:number){
    const state=this.state,{action:part,next:at,start,target}=stop;
    const config=this.actorMap.get(part.actor)!.petCombat!,history=state.pets.get(part.actor)!;
    const enemy=state.waves[state.waveIndex]?.find(e=>e.alive&&e.instance===target);
    if(enemy&&config.traits.some(t=>t.id==='5101604')){
      const trial=gateRoll(part.actor,at,5000,nebulaChance,history.procCooldowns);
      const snap=evaluateActorSnapshot(state,this.actorMap,part.actor,part,at,false,enemy,active,undefined,this.collectRows);
      const roll=techniqueRoll(config,history,start,stop.marks,true,at);
      roll.direct.set(target,stop.hits);
      const bonus=state.abyssIds.has('1101001')||state.abyssIds.has('1101101')?0.15:undefined;
      const extras=roll.extras(target,snap.panel,el=>damageTarget(enemy,el,bonus),snap.mods,part.heroLevel,0,undefined,'traits',at);
      for(const extra of extras)this.periodicExtra(extra,part,enemy,snap,history,at,1,trial.gate);
      if(extras.length)this.commitTrial(history,trial,[target],at);
    }
    if(config.factors.some(f=>f.id==='533824'))history.luckyUntil=[...history.luckyUntil?.filter(t=>t>at)??[],at+10000];
  }

  private queueAilment(dot:TimedDamage, stacks:PeriodicStacks,enemy:EnemyState,gate?:ProcGate) {
    const queue=this.state.dots;
    if(stacks.layerId){
      // 同一目标、同一元素按原生 Combine 续期，沿用首次施加的间隔和快照。
      // 各到期时间分开保存；同一时钟的等价分支归并，避免多次施放后指数增长。
      const at=dot.next-dot.interval;
      const expired=enemy.lingering.filter(d=>d.stacks!.until!>at);
      queue.push(...expired.filter(d=>d.stacks!.layerId===stacks.layerId));
      enemy.lingering=expired.filter(d=>d.stacks!.layerId!==stacks.layerId);
      let active=false;
      const vacant=vacantLayers(at,stacks.layerId,gate,this.state.pets);
      const add=(base:TimedDamage,source:PeriodicStacks,outcomes:PeriodicStacks['outcomes'],until:number)=>{
        if(!outcomes.length)return;
        const ticks=base.tick+1+Math.floor((until-base.next)/base.interval);
        const fullExpected=outcomes.reduce((sum,o)=>sum+o.probability*o.result.expected,0)*ticks;
        const calculation=base.calculation&&{...base.calculation,result:outcomes[0].result,
          outcomes:outcomes.length===1&&outcomes[0].probability===1?undefined:outcomes};
        return {...base,ticks,fullExpected,refreshedAt:base.tick,settled:0,calculation,stacks:{...source,until,outcomes}};
      };
      for(let i=queue.length-1;i>=0;i--){
        const prior=queue[i],old=prior.stacks;
        if(!old||old.layerId!==stacks.layerId||prior.instance!==dot.instance||old.until!<=dot.next-dot.interval)continue;
        const {kept,merged}=mergeLayers(old,stacks,at,gate,vacant.occupy);
        // 每个首次快照只排一个定时器。未续期的历史保留各自到期点，成功的历史按层合并。
        const renewed=add(prior,old,[...kept,...merged],merged.length?stacks.until!:old.until!);
        if(renewed&&renewed.tick>=renewed.ticks){
          enemy.lingering=[...enemy.lingering,renewed];queue.splice(i,1);active=true;continue;
        }
        if(renewed){queue[i]=renewed;active=true;}
        else queue.splice(i,1);
      }
      if(!active)enemy.periodicAccrued.delete(stacks.layerId);
      const fresh=add(dot,stacks,vacant.fresh(stacks.outcomes),stacks.until!);
      if(fresh)queue.push(fresh);
      return;
    }
    let replacing=false;
    for(let i=queue.length-1;i>=0;i--) {
      const prior=queue[i];
      if (!prior.stacks || prior.instance!==dot.instance || prior.part.component.name!==dot.part.component.name) continue;
      replacing=true;
      prior.stacks=reserveNewStacks(prior.stacks,stacks);
      const left=remainingOutcomes(prior.stacks);
      if (!left.length) {queue.splice(i,1);continue;}
      prior.settled=accruedDamage(prior);
      prior.refreshedAt=prior.tick;
      prior.fullExpected=left.reduce((sum,o)=>sum+o.probability*(o.result.expected*prior.ticks),0);
      if (prior.calculation) prior.calculation={...prior.calculation,result:left[0].result,outcomes:left};
    }
    if(!replacing)enemy.periodicAccrued.delete(dot.part.component.name);
    dot.stacks=stacks;
    queue.push(dot);
  }

  private applyTick(dot:TimedDamage, enemy:EnemyState, active?:number) {
    const state=this.state, time=dot.next, part=dot.part, component=part.component;
    this.recoverUntil(state.time,time,active);
    advanceBattles(state,time);
    expireEnemies(state,time);
    state.time=time;
    dot.next+=dot.interval;
    // 分支期望按累计差取整，不能把每跳不足一点的概率伤害全舍去。
    const before=roundExpectation(accruedDamage(dot));
    dot.tick++;
    let expected=roundExpectation(accruedDamage(dot))-before;
    const layerId=dot.stacks?.layerId??(dot.stacks&&component.name);
    if(layerId){
      const stacks=dot.stacks!;
      if(stacks.layerId&&stacks.outcomes.some(o=>o.until!<time)){
        const live=stacks.outcomes.filter(o=>o.until!>=time);
        dot.stacks={...stacks,outcomes:live};
        dot.fullExpected=live.reduce((sum,o)=>sum+o.probability*o.result.expected,0)*dot.ticks;
        if(dot.calculation)dot.calculation={...dot.calculation,result:live[0].result,outcomes:live};
      }
      // 同一元素的各个可能起点、到期时间互斥，必须共用累计余数，避免小概率分支逐个舍零。
      const accrued=(enemy.periodicAccrued.get(layerId)??0);
      const next=accrued+dot.fullExpected/dot.ticks;
      expected=roundExpectation(next)-roundExpectation(accrued);
      enemy.periodicAccrued.set(layerId,next);
    }
    const damage=Math.min(expected,enemy.hp);
    enemy.hp-=damage;
    state.totalDamage+=damage;
    enemy.alive=enemy.hp>0;
    if (enemy.alive) syncEnemyBars(enemy,time,this.input.effects);
    else {
      dispatchBattleEvent(state,part.actor,{kind:'kill',skill:part.skillId,enemies:[enemy.instance]},part.source==='pet'?'pet':'main');
      if (part.source==='pet') runTriggersForActor(state,this.actorMap,part.actor,time,{on:'petKill'});
    }
    if (this.collectRows && dot.calculation) {
      const base=dot.calculation;
      const calc:RotationRowCalculation={wave:base.wave,enemyName:base.enemyName,result:base.result,panel:base.panel,snapshotMs:time-dot.tick*dot.interval,
        outcomes:base.outcomes,rageReduction:base.rageReduction,rageCustom:base.rageCustom,actual:damage,expected,buffs:dot.buffs,
        get explanation(){return base.explanation;}};
      const snapshot=evaluateActorSnapshot(state,this.actorMap,part.actor,part,time,part.source==='hero',enemy,active);
      state.rows.push({index:state.rows.length,segmentId:part.id,actor:part.actor,actorName:this.actorMap.get(part.actor)!.name,
        skillId:part.skillId,skillTitle:part.skillTitle,componentName:component.name,category:component.category,
        derived:component.category==='奇波附伤'?'奇波附伤':'火印记灼烧',type:component.type,element:component.element,
        startMs:time,endMs:time,timeMs:time,durationMs:0,chainMs:0,delayMs:0,targetCount:1,hit:dot.tick,hitTotal:dot.ticks,
        damage,calculations:[calc],enemies:this.snapshots(time),buffs:snapshot.buffs,marks:{...state.marks},marksBefore:{...state.marks},
        skillStates:skillStatesSnapshot(state,this.input.actors,time),energy:energySnapshot(state)});
    }
    advanceWave(state,this.input.waves,time,this.input.effects,this.maxMs);
    this.recoverUntil(time,state.time,active);
  }

  /** 周期不占施放次数、切人或冷却。每次只取到期的一轮，与手动轴和搜索共用逐击结算。 */
  private flushAttacks(until: number, active = this.state.prevActor) {
    const state = this.state;
    while (this.pendingAttacks && !state.killed && state.valid) {
      this.input.signal?.throwIfAborted();
      const next = state.cycles.size ? [...state.cycles.values()].reduce((a,b) => a.next <= b.next ? a : b) : undefined;
      const dot=state.dots.length ? state.dots.reduce((a,b)=>a.next<=b.next?a:b) : undefined;
      if (dot && (!next || dot.next<=next.next)) {
        if (dot.next>Math.min(until,this.maxMs)) break;
        const enemy=state.waves[state.waveIndex]?.find(e=>e.instance===dot.instance && e.alive);
        if (enemy && dot.next>=state.time) this.applyTick(dot,enemy,active);
        if(state.awaitingWave)return;
        // 非整秒刷新时，末跳和到期之间仍可合层；保留到期前的快照但不再派发一跳。
        if (enemy?.alive&&dot.tick>=dot.ticks&&dot.stacks?.layerId&&dot.stacks.until!>state.time){
          enemy.lingering=[...enemy.lingering.filter(d=>d.stacks!.until!>state.time),dot];
        }
        if (!enemy?.alive || dot.tick>=dot.ticks || dot.next<state.time) state.dots.splice(state.dots.indexOf(dot),1);
        continue;
      }
      if (!next) break;
      const at = next.next;
      if (at > Math.min(until,this.maxMs)) break;
      if(next.kind==='奇波合击结束'){
        state.cycles.delete(next.key);
        // 换波空档跳过了原目标，但幸运属于发起者，仍从播放器停止时计时。
        if(at<state.time){this.jointStop(next,active);continue;}
        this.recoverUntil(state.time,at,active);
        advanceBattles(state,at);
        expireEnemies(state,at);
        state.time=at;
        this.jointStop(next,active);
        continue;
      }
      if(next.kind==='连击爆炸'){
        const live=waveAlive(state,state.waveIndex).some(e=>next.targets.includes(e.instance));
        if(!live||++next.round===next.frames.length)state.cycles.delete(next.key);
        else next.next=next.start+Math.round(next.frames[next.round]*1000/60);
        if(!live||at<state.time)continue;
        this.recoverUntil(state.time,at,active);
        state.time=at;
        this.runStep(next.action,{startMs:at,tick:next.kind,active,burst:next});
        continue;
      }
      if (next.kind==='奇波周期') {
        const live=waveAlive(state,state.waveIndex).some(e=>next.targets.includes(e.instance));
        if (!live || advancePetCycle(next)) state.cycles.delete(next.key);
        if (!live || at<state.time) continue;
        this.recoverUntil(state.time,at,active);
        state.time=at;
        this.runStep(next.action,{startMs:at,tick:next.kind,active,petCycle:next});
        continue;
      }
      if (next.kind==='勇气之灵' || next.kind==='智慧之灵' || next.kind==='木棺追踪') {
        const attack=next.attacks[next.round++];
        const spirit=next.kind==='勇气之灵';
        if (next.round===next.attacks.length) state.cycles.delete(spirit?next.action.actor:next.key);
        else next.next=next.attacks[next.round].time;
        if ((spirit && attack.hit===1) || (next.kind==='智慧之灵' && attack.hit%8===1)) next.wave=at<state.time ? undefined : state.waveIndex;
        if (at<state.time || next.wave!==state.waveIndex) continue;
        this.recoverUntil(state.time,at,active);
        state.time=at;
        this.runStep(attack.part,{startMs:at,tick:next.kind==='木棺追踪'?'木棺周期':next.kind,active,summonHit:attack});
        continue;
      }
      if (next.kind==='闪电球') {
        const {action,wave,key,start,count}=next;
        const rounds=action.component.hits;
        if (++next.round===rounds || wave!==state.waveIndex) state.cycles.delete(key);
        else next.next=start+Math.round(2000*(next.round+1)/rounds);
        if (wave!==state.waveIndex || at<state.time) continue;
        this.recoverUntil(state.time,at,active);
        state.time=at;
        this.runStep({...action,component:{...action.component,hits:count}}, {startMs:at,tick:next.kind,active,discharge:next});
        continue;
      }
      const field=next.kind==='法阵周期';
      next.next += field ? 1000 : summonBehavior.coffinIntervalMs;
      const origin = next.action;
      if(field && at>=state.time)this.recoverUntil(state.time,at,active);
      if (++next.round === (field ? 10 : 6)) state.cycles.delete(origin.actor);
      // 换波间隔内没有攻击目标，不把错过的攻击顺延给新一波。
      if (at < state.time) continue;
      const parts = next.groups[next.stage-1].map(component => {
        const produce: Record<string,number> = {};
        if (component.key === '10101412:4' && ++next.shocks % 2 === 0) produce.冰 = 1;
        return { ...origin, component, componentKey: component.key, skillId:field?'19900813':'10101412', skillTitle:next.kind, kind:field?'星决技':'召唤物',
          durationMs:0, chainMs:0, delayMs:0, cooldownMs:0, hitCooldownMs:undefined, energyCost:0, consume:{}, produce,
          heals:false, requirePayment:false, parts:undefined };
      });
      if (!field && next.timed && parts.length) {
        // 每三秒选一次形态；已发出的这一轮不随升级改变，换波不转移。第三型魂影缺少分裂时点，仍按子动作结束计。
        const attacks:SpiritAttack[]=[];
        for (const part of parts) {
          const d=part.component,timing=this.input.data.skills[d.nativeSkillId!];
          const duration=timing?Math.round(timing.seconds*1000):0;
          const times=(timing && (volleyTimes(d,timing,duration)??d.hitFrames?.map(frame=>Math.round(frame*1000/timing.fps))))??Array<number>(d.hits).fill(duration);
          for (const [index,offset] of times.entries()) attacks.push({time:at+offset,hit:index+1,total:d.hits,
            part:{...part,component:{...d,hits:1},produce:index?{}:part.produce}});
        }
        attacks.sort((a,b)=>a.time-b.time);
        const key=Symbol();
        state.cycles.set(key,{kind:'木棺追踪',key,next:attacks[0].time,round:0,wave:state.waveIndex,attacks});
        continue;
      }
      if(!field)this.recoverUntil(state.time,at,active);
      state.time = at;
      if (parts.length) this.runStep({ ...parts[0],parts }, { startMs:at,tick:next.kind,active });
    }
  }

  /** 本体清波后停止出招，后台攻击仍按各自的选敌规则走完剩余后摇。 */
  private finishWaveRecovery(end:number,actor:number) {
    const state=this.state,until=Math.min(end,this.maxMs);
    if(state.killed||!state.valid||state.time>=until)return;
    this.flushAttacks(until,actor);
    if(state.killed||!state.valid||state.time>=until)return;
    this.recoverUntil(state.time,until,actor);
    state.time=until;
  }

  private jointTarget(at = this.state.time): EnemyState | undefined {
    return this.state.waves[this.state.waveIndex]?.find(enemy => enemy.alive && enemy.canBreak
      && !enemy.broken && (enemy.jointUntil > at || immediateJoint(enemy,at)));
  }

  canJointStrike(actor: number): boolean {
    const pet = this.actorMap.get(actor)?.jointPet;
    return !!pet && !!this.jointTarget(this.timeMs) && (this.state.readyAt.get(`${actor}:${pet.part.skillId}`) ?? 0) <= this.timeMs;
  }

  /** 预测同一角色的最早起手，避免显式等待与自动等冷却产生完全相同的分支。 */
  nextStart(action:RotationSegment) {
    const actor=this.actorMap.get(action.actor);
    if (!actor || isCounter(actionKindOf(action)) || separateFollow(action.component)) return this.timeMs;
    if (action.source==='pet') return Math.max(this.timeMs,this.state.readyAt.get(`${action.actor}:${action.skillId}`)??0);
    const due=action.skillId===actor.skills?.starSkillId || actionKindOf(action)==='星鸣技'
      ? echoStatus(this.state,actor,action.skillId,this.timeMs).readyAt
      : this.state.readyAt.get(`${action.actor}:${action.skillId}`)??0;
    return Math.max(this.timeMs,due);
  }

  /** 仅用于筛选值得保留的资源前缀，仍须由 step 验证前置、冷却、切人和实付。 */
  canFund(action:RotationSegment) {
    const energy=this.state.energy.get(action.actor);
    const available=(action.energyPool??action.source)==='pet'?energy?.pet:energy?.hero;
    return (available??0)+1e-9>=(action.energyCost??0) && this.enoughMarks(action,this.state.marks);
  }

  /** 只比较同一个动作的费用缺口；归一化后一次产印不会被能量的量纲淹没。 */
  fundingGap(action:RotationSegment,marks:readonly [string,number][]) {
    const energy=this.state.energy.get(action.actor);
    const available=(action.energyPool??action.source)==='pet'?energy?.pet:energy?.hero;
    const cost=action.energyCost??0;
    let gap=cost?Math.max(0,cost-(available??0)-1e-9)/cost:0;
    for(const [element,count] of marks)gap+=Math.max(0,count-(this.state.marks[element]??0))/count;
    return gap;
  }

  /** 只预览确定性周期收入。施放时仍逐事件检查资源、换波和前置。 */
  energyWait(action:RotationSegment,limit:number,from=this.state.time,available?:number) {
    const cost=action.energyCost??0;
    if (!cost || action.actor!==this.currentActor) return;
    const actor=this.actorMap.get(action.actor)!,pools=this.state.energy,energy=pools.get(action.actor);
    const pet=(action.energyPool??action.source)==='pet';
    if (!energy || cost>(pet?energy.petMax:energy.heroMax)) return;
    const missing=cost-(available??(pet?energy.pet:energy.hero));
    if (missing<=1e-9) return;
    const now=this.timeMs;
    if (pet) {
      const amount=actor.petResources?.per20Seconds;
      if (!amount) return;
      const delay=(triggerCount(from,20000)+Math.ceil((missing-1e-9)/amount)-1)*20000+1-now;
      return delay>action.delayMs && now+delay<limit ? Math.ceil(delay) : undefined;
    }
    const enough=(delay:number)=>(pulseGains(this.input.actors,pools,action.actor,from,now+delay)?.[action.actor]??0)+1e-9>=missing;
    let low=action.delayMs,high=Math.floor(limit-now);
    if (high<=low || !enough(high) || enough(low)) return;
    while (high-low>1) {
      const mid=Math.floor((low+high)/2);
      if (enough(mid)) high=mid;
      else low=mid;
    }
    return high;
  }

  /** 后台清波时正在施放的动作不会转移。记录新波真正可操作的时刻，供同一主控所有候选共用。 */
  waveStarts(limit:number) {
    const starts:number[]=[];
    if(!this.pendingAttacks||this.state.waveIndex+1>=this.state.waves.length)return starts;
    const probe=this.clone(),state=probe.state;
    while(probe.pendingAttacks&&!probe.done&&state.waveIndex+1<state.waves.length){
      const at=probe.nextPendingTime(),wave=state.waveIndex;
      if(at>=limit||at>this.maxMs)break;
      probe.flushAttacks(at);
      if(!probe.done&&wave!==state.waveIndex&&state.time<limit)starts.push(state.time);
    }
    return starts;
  }

  private nextPendingTime(){
    let at=Infinity;
    for(const cycle of this.state.cycles.values())at=Math.min(at,cycle.next);
    for(const dot of this.state.dots)at=Math.min(at,dot.next);
    return at;
  }

  /** 后台攻击可能在下一次主动施放前打开合击。克隆推进，直到开放、击杀或时限。 */
  jointWait(actor:number,limit:number) {
    const pet=this.actorMap.get(actor)?.jointPet;
    if (!pet || actor!==this.currentActor || this.canJointStrike(actor)) return;
    const multi=this.pendingAttacks&&this.state.waveIndex+1<this.state.waves.length;
    if (!multi&&!this.state.waves[this.state.waveIndex]?.some(e=>e.alive && (e.joint||e.preBreakBp||e.forceBreak||e.forceAt!==undefined))) return;
    const ready=this.state.readyAt.get(`${actor}:${pet.part.skillId}`)??0;
    if (ready>=limit) return;
    if(!multi&&!this.state.cycles.size && !this.state.waves[this.state.waveIndex].some(e=>e.alive&&(e.forceAt!==undefined||e.rageUntil!==undefined)) && !this.jointTarget(Math.max(ready,this.timeMs)))return;
    const probe=this.clone();
    let at=Math.max(ready,this.timeMs);
    while (at<limit) {
      probe.flushAttacks(at,actor);
      if (probe.done) return;
      if(probe.state.time>at){at=probe.state.time;continue;}
      if (probe.jointTarget(at)) return Math.ceil(at-this.timeMs);
      let next=probe.nextPendingTime();
      for(const enemy of probe.state.waves[probe.state.waveIndex])if(enemy.alive){
        if(enemy.forceAt!==undefined&&enemy.forceAt>at)next=Math.min(next,enemy.forceAt);
        if(enemy.rageUntil!==undefined&&enemy.rageUntil>at)next=Math.min(next,enemy.rageUntil);
      }
      if (!(next>at)) return;
      at=next;
    }
  }

  /** 候选时点供搜索尝试；能否真正触发仍由逐击执行器判定。 */
  effectBoundaries(limit=this.maxMs) {
    this.ensureStarted();
    const ends=new Set<number>();
    const custom=this.state.custom;
    const leader=this.currentActor;
    if(leader!==undefined){
      const battle=this.state.battles.get(leader);
      for(const trigger of this.actorMap.get(leader)?.buffs?.program?.triggers??[]){
        if(trigger.on.kind==='second'){
          // 点滴积累按入战整秒，而非切入或上一次攻击时刻起算。
          for(let at=(Math.floor(this.timeMs/1000)+1)*1000;at<=Math.min(limit,5000);at+=1000)ends.add(at);
        }else if(trigger.limit?.cooldown && trigger.on.kind!=='fieldEnter'){
          const last=battle?.lastTrigger(trigger.id);
          if(last===undefined)continue;
          const at=Math.round(endsAt(last,trigger.limit.cooldown)*1000);
          if(at>this.timeMs&&at<=limit)ends.add(at);
        }
      }
    }
    // 已在运行的后台治疗可能正好为下一击开启增益。这里只读时钟，不消费触发次数。
    if(custom?.listens.has('heal')||custom?.listens.has('shield')){
      for(const tick of healingPulses(this.state.energy,this.timeMs,limit))if(custom.listens.has(tick.shield?'shield':'heal'))ends.add(tick.time);
    }
    for(const entry of this.state.buffs.values())if(entry.beginsAt!==undefined&&entry.beginsAt>this.timeMs&&entry.beginsAt<=limit&&
      (entry.def.recipient===undefined||entry.def.recipient===leader))ends.add(entry.beginsAt);
    const live=waveAlive(this.state,this.state.waveIndex);
    for (const enemy of live) {
      if (enemy.alive && enemy.rageUntil && enemy.rageUntil>this.timeMs) ends.add(enemy.rageUntil);
      for(const entry of enemy.debuffs.values())if(entry.beginsAt!==undefined&&entry.beginsAt>this.timeMs&&entry.beginsAt<=limit)ends.add(entry.beginsAt);
      if (enemy.alive&&enemy.broken&&enemy.brokenUntil>this.timeMs&&custom&&
        (custom.listens.has('restored')||[...custom.regular,...custom.critical].some(e=>e.condition==='intact'||e.condition==='broken'&&e.value<0)))ends.add(enemy.brokenUntil);
    }
    if(custom)for(const e of [...custom.regular,...custom.critical]) {
      if(!e.trigger?.cooldownMs&&e.trigger?.event!=='second'&&!(e.value<0&&e.durationMs))continue;
      const states=e.trigger?.event==='critical'?custom.branches.map(b=>b.state):[custom.battle];
      const targets=custom.scoped.has(e.id)?live.map(t=>t.instance):[undefined];
      for(const battle of states)for(const target of targets) {
        const last=battle.lastTrigger(e.id,e.trigger?.cooldownPerEnemy?target:undefined),cooldown=e.trigger?.cooldownMs??0;
        const ready=last===undefined?0:Math.round(last*1000)+cooldown;
        if(e.trigger?.event==='second') {
          const first=Math.max(Math.floor(this.timeMs/1000)+1,Math.ceil(ready/1000))*1000;
          const period=Math.max(1,Math.ceil(cooldown/1000))*1000;
          const gain=Math.max(1,e.trigger.perEvent??1);
          // 有时限的层数在等待期间可能掉光，按完整重叠次数覆盖重新叠满；短于触发间隔时无法叠加。
          const missing=e.stacks-(e.durationMs?0:battle.stacks(e.id,target));
          const count=e.durationMs && e.durationMs<=period?1:Math.ceil(missing/gain);
          for(let i=0,at=first;i<count&&at<=limit;i++,at+=period) {
            ends.add(at);
            if(e.value<0&&e.durationMs&&e.durationMs<period)ends.add(at+e.durationMs);
          }
        } else if(ready>this.timeMs)ends.add(ready);
        if(e.value<0&&e.durationMs) {
          for(const end of battle.expirations(e.id,target)) {
            const expiry=Math.round(end*1000);
            if(expiry>this.timeMs && expiry<=limit)ends.add(expiry);
          }
        }
      }
    }
    return [...ends];
  }

  /** 同一主控的候选共享换人、星携与后台攻击。未选定的衔接窗仍由每个后继单独结算。 */
  previewActor(action:RotationSegment) {
    this.ensureStarted();
    if (action.actor===this.currentActor && !this.state.recovery) return {runner:this,immediate:this};
    const probe=this.clone();
    probe.settleRecovery();
    const switching=action.actor!==this.currentActor;
    const preview={window:false};
    if (!probe.done && probe.timeMs<probe.maxMs) probe.switchActor(action,preview);
    // 入场星携可被特定动作提前衔接，直接起手时不能沿用已走完整个后摇的状态。
    const reusable=switching&&!preview.window&&!probe.done&&probe.currentActor===action.actor&&probe.timeMs<probe.maxMs;
    return {runner:probe,immediate:reusable?probe:this};
  }

  beforeWait(action:RotationSegment) { return this.previewActor(action).runner; }

  /** 同一分支、同一主控只预演一次后台攻击。只记录实际增加的库存与能量，
   * 独立的周期回复仍用 energyWait 求边界，不能把召唤动作开始当作命中。 */
  incomeEvents(limit:number) {
    const events:{delay:number;marks:Record<string,number>;hero:number;pet:number}[]=[];
    const actor=this.currentActor;
    if (actor===undefined || !this.state.cycles.size) return events;
    const probe=this.clone(),state=probe.state,pool=state.energy.get(actor)!;
    while (state.cycles.size && !probe.done) {
      const at=Math.min(...[...state.cycles.values()].map(c=>c.next));
      if (!(at<limit && at<=this.maxMs)) break;
      const {hero,pet}=pool,marks=state.marks;
      probe.flushAttacks(at,actor);
      if (probe.done || state.time>=limit) break;
      if (pool.hero>hero || pool.pet>pet || Object.keys(state.marks).some(k=>state.marks[k]>(marks[k]??0))) {
        // 清波命中与间隔内的回复已经结算。不能把这笔收入提前到换波前或再算一次周期。
        events.push({delay:Math.ceil(Math.max(at,state.time)-this.timeMs),marks:state.marks,hero:pool.hero,pet:pool.pet});
      }
    }
    return events;
  }

  /** 按施放内的先后顺序模拟手填收支，后段产出不能补前段缺口。最终支付由 runStep 校验。 */
  private enoughMarks(action:RotationSegment,marks:Record<string,number>) {
    for (const part of action.parts??[action]) {
      if (Object.entries(part.consume).some(([element,n])=>n>(marks[element]??0))) return false;
      if (Object.keys(part.consume).length || Object.keys(part.produce).length) marks=transact(marks,part.consume,part.produce,MARK_CAP).after;
    }
    return true;
  }

  incomeWait(action:RotationSegment,limit:number,events:()=>ReturnType<RotationRunner['incomeEvents']>) {
    const pool=this.state.energy.get(action.actor);
    if (!pool || !this.state.cycles.size) return;
    const kind=action.energyPool??action.source;
    const cost=action.energyCost??0;
    const needsEnergy=cost>(kind==='pet'?pool.pet:pool.hero)+1e-9;
    const needsMarks=!this.enoughMarks(action,this.state.marks);
    if (!needsEnergy && !needsMarks) return;
    let earliest=limit-this.timeMs;
    for (const event of events()) {
      if (event.delay>=earliest) break;
      if (needsMarks && !this.enoughMarks(action,event.marks)) continue;
      const energy=kind==='pet'?event.pet:event.hero;
      if (cost<=energy+1e-9) return event.delay;
      // 攻击先回一部分，余量可能在下一次独立治疗或奇波的二十秒边界到账。
      const delay=this.energyWait(action,this.timeMs+earliest,this.timeMs+event.delay,energy);
      if (delay) earliest=delay;
    }
    if (this.timeMs+earliest<limit) return earliest;
  }

  private recordSkipped(
    segment: RotationSegment,
    actor: RotationActorBuild | undefined,
    timeMs: number,
    reason: string,
    marks = this.state.marks,
    carry?: 'enter' | 'leave',
  ): void {
    if (!this.collectRows) return;
    const state = this.state;
    state.rows.push({
      index: state.rows.length, segmentId: segment.id, actor: segment.actor,
      actorName: actor?.name ?? "空闲", skillId: segment.skillId, skillTitle: segment.skillTitle,
      componentName: segment.component.name, element: segment.component.element,
      type: segment.component.type, category: segment.component.category,
      startMs: timeMs, endMs: timeMs, timeMs, durationMs: segment.durationMs, chainMs: 0,
      delayMs: segment.delayMs, targetCount: 0, damage: 0, skipped: reason,
      enemies: this.snapshots(timeMs), buffs: evaluateActorSnapshot(state,this.actorMap,segment.actor,segment,timeMs,segment.source!=='pet',waveAlive(state,state.waveIndex)[0],state.prevActor).buffs,
      marks: { ...marks }, marksBefore: { ...marks }, ...(carry ? { carry } : {}),
      skillStates: skillStatesSnapshot(state, this.input.actors, timeMs),
      energy: energySnapshot(state),
    });
  }

  /** 分支共享的是未选定的后摇。看到后继才提交周期、回能与过期事件，不回拨战斗时钟。 */
  private settleRecovery(next?:RotationSegment) {
    const state=this.state, recovery=state.recovery;
    if (!recovery) return;
    state.recovery=undefined;
    const {actor,start,end,windows,row}=recovery;
    let until=end;
    let bridge;
    if (next && actor===next.actor && !next.delayMs) {
      const ready=this.nextStart(next),owner=this.actorMap.get(actor)!;
      for (const w of windows) {
        let at=Math.max(start+w.start,ready);
        if (at>=start+w.end || at>=until || !matchesBridge(w,next)) continue;
        const limit=Math.min(until,start+w.end);
        const short=(state.energy.get(actor)?.[(next.energyPool??next.source)==='pet'?'pet':'hero']??0)+1e-9<(next.energyCost??0);
        const markShort=state.cycles.size && !this.enoughMarks(next,state.marks);
        if (short || markShort) {
          const income=this.incomeWait(next,limit,()=>this.incomeEvents(limit));
          const passive=short && !markShort ? this.energyWait(next,limit) : undefined;
          const wait=Math.min(income??Infinity,passive??Infinity);
          if (state.time+wait>=limit) {
            if (short) continue;
          } else at=Math.max(at,state.time+wait);
        }
        if (missingFollow(state.follows.get(actor)??{},owner,next.parts?.[0]?.component??next.component,at,w.target)) continue;
        until=at;
        bridge=w;
      }
    }
    // 首个可取消窗口未必被选中。只有真正衔接才把本分支待派发的结束事件提前。
    const stop=recovery.stop&&state.cycles.get(recovery.stop);
    if(stop?.kind==='奇波合击结束')stop.next=Math.min(stop.next,until);
    const to=Math.min(until,this.maxMs);
    if (this.pendingAttacks) this.flushAttacks(to,actor);
    if (state.killed || !state.valid) return;
    if (until<end && this.collectRows) for (let i=row;i<state.rows.length;i++) {
      const hit=state.rows[i];
      if (hit.actor===actor && hit.startMs===start && hit.chainMs===end-start) state.rows[i]={...hit,chainMs:until-start};
    }
    if (state.time<to) {
      this.recoverUntil(state.time,to,actor);
      advanceBattles(state,to);
      expireEnemies(state,to);
      state.time=to;
    }
    if (next && until>this.maxMs) {
      state.valid=false;
      state.invalidReason=timeLimitReason(this.maxMs);
    }
    return bridge;
  }

  step(action: RotationSegment): RotationStepOutcome {
    this.ensureStarted();
    const state = this.state;
    this.input.signal?.throwIfAborted();
    if (!state.valid || state.killed) return { ok: false, stopped: true };
    const bridge=this.settleRecovery(action);
    if (state.killed) return {ok:true};
    if (!state.valid) return {ok:false,stopped:true};
    if (state.time >= this.maxMs) {
      state.valid = false;
      state.invalidReason = timeLimitReason(this.maxMs);
      return { ok: false, stopped: true };
    }

    // 地上的种子由当前主控拾取，治疗和天赋仍归米砂。只推进用户填的等待时间。
    if (action.component.pickup) return this.pickup(action);
    if (action.skillId==='10800213' && (action.parts?.[0]??action).component.summon) {
      const reason='勇气之灵由星决召唤后自动攻击，不能单独施放';
      if (this.strict) {
        state.valid=false;
        state.invalidReason=reason;
        return {ok:false,stopped:true};
      }
      this.recordSkipped(action,this.actorMap.get(action.actor),state.time,reason);
      return {ok:false,skipped:reason};
    }
    return this.switchActor(action) ?? this.runStep(action, {bridge});
  }

  private switchActor(action:RotationSegment,preview?:{window:boolean}):RotationStepOutcome|undefined {
    const state=this.state;
    // 角色切换：离场角色的离场星携先触发，随后入场角色的入场星携触发（已冷却中则跳过）。
    const prev = state.prevActor;
    const incoming = action.actor;
    const switching = action.source !== "idle" && prev !== undefined && prev >= 0 && incoming >= 0
      && prev !== incoming && this.actorMap.has(prev) && this.actorMap.has(incoming);
    if (!switching) return;

    const outgoing = this.actorMap.get(prev)!;
    const target = this.actorMap.get(incoming)!;
    // 用户手动排入的星携技本身已代表这次入场，不再重复自动触发同一个技能。
    const targetIsOwnCarry = action.kind === "星携技" && action.source === "hero";
    // 切换和离场动作期间仍是原主控；进入下一人的行前等待或冷却等待后，按新人结算周期回复。
    const switchingUntil=Math.min(state.time+ROTATION_SWITCH_MS,this.maxMs);
    this.flushAttacks(switchingUntil);
    if (state.killed) return {ok:true};
    this.recoverUntil(state.time,switchingUntil);
    state.time=Math.max(state.time,switchingUntil);
    for (const phase of ['leave','enter'] as const) {
      if (state.time>=this.maxMs) {
        state.valid=false;
        state.invalidReason=timeLimitReason(this.maxMs);
        return {ok:false,stopped:true};
      }
      advanceBattles(state,state.time);
      expireEnemies(state,state.time);
      if (phase==='enter') {
        const prior=state.follows.get(incoming);
        if(prior) state.follows.set(incoming,interruptFollow(prior));
        this.enterField(incoming);
        if (targetIsOwnCarry) break;
      }
      for (const item of (phase==='leave'?outgoing:target).carries ?? []) {
        if (item.phase!==phase || (state.readyAt.get(`${item.segment.actor}:${item.segment.skillId}`)??0)>state.time) continue;
        const outcome=this.runStep(item.segment,{startMs:state.time,lenient:true,carryTrigger:phase,incoming});
        if(preview&&phase==='enter'&&state.recovery)preview.window=true;
        this.settleRecovery(phase==='enter' && !preview ? action : undefined);
        if (state.killed) return {ok:true};
        if (!state.valid || outcome.stopped) return outcome;
      }
    }
  }

  private pickup(action: RotationSegment): RotationStepOutcome {
    const state=this.state, actor=this.actorMap.get(action.actor);
    const source=action.parts?.[0]??action;
    if (!actor || actor.heroId!=='107002' || action.source!=='hero') {
      state.valid=false;
      state.invalidReason='队伍中缺少种子来源';
      return {ok:false,stopped:true};
    }
    const until=state.time+Math.max(0,action.delayMs);
    this.flushAttacks(until);
    if (state.killed) return {ok:true};
    if (until>this.maxMs) {
      state.time=this.maxMs;
      state.valid=false;
      state.invalidReason=timeLimitReason(this.maxMs);
      return {ok:false,stopped:true};
    }
    const time=Math.max(until,state.time);
    this.recoverUntil(state.time,time);
    advanceBattles(state,time);
    expireEnemies(state,time);
    state.time=time;
    this.beforeRow(source.beforeAction);
    const forms={...state.follows.get(actor.index)};
    const row:HeroAction={parent:0,time:time/1000,row:action};
    createFormRule(actor.heroId,actor.grade??0,[action],undefined,forms)!.before(row,state.marks);
    if (!row.seed) {
      const reason=row.blocked??'没有可拾取的种子';
      if (this.strict) {
        state.valid=false;
        state.invalidReason=reason;
        return {ok:false,stopped:true};
      }
      this.recordSkipped({...source,durationMs:0},actor,time,reason);
      return {ok:false,skipped:reason};
    }
    state.follows.set(actor.index,forms);
    const seed=row.seed;
    for (let i=0;i<seed.picked;i++) {
      dispatchBattleEvent(state,actor.index,{kind:'pickup',target:seed.item,skill:action.skillId});
      if (seed.heals) dispatchBattleEvent(state,actor.index,{kind:'heal',target:'main',skill:action.skillId});
    }
    if (seed.energy) for (const pool of state.energy.values()) restore(pool,seed.energy);
    if (this.collectRows) {
      const snapshot=evaluateActorSnapshot(state,this.actorMap,actor.index,action,time,true,waveAlive(state,state.waveIndex)[0],state.prevActor);
      state.rows.push({index:state.rows.length,segmentId:source.id,actor:actor.index,actorName:actor.name,
        skillId:action.skillId,skillTitle:action.skillTitle,componentName:`拾取${seed.picked}颗${seed.item}`,
        element:'无',type:'normal',category:'拾取',startMs:time,endMs:time,timeMs:time,durationMs:0,chainMs:0,
        delayMs:action.delayMs,targetCount:0,damage:0,enemies:this.snapshots(time),buffs:snapshot.buffs,
        marks:{...state.marks},marksBefore:{...state.marks},skillStates:skillStatesSnapshot(state,this.input.actors,time),energy:energySnapshot(state)});
    }
    return {ok:true};
  }

  private runStep(action: RotationSegment, options: StepOptions): RotationStepOutcome {
    const state = this.state;
    this.input.signal?.throwIfAborted();
    const strict = this.strict && !options.lenient;
    const carry = options.carryTrigger;
    const tick = options.tick;

    if (action.source === "idle") {
      const start = state.time;
      const wait = Math.max(0, action.delayMs);
      const end = start + wait;
      this.flushAttacks(end);
      if (state.killed || state.time > end) return { ok:true };
      if (end > this.maxMs) {
        state.time = this.maxMs;
        state.valid = false;
        state.invalidReason = timeLimitReason(this.maxMs);
        return { ok: false, stopped: true };
      }
      this.recoverUntil(state.time, end);
      advanceBattles(state, end);
      expireEnemies(state, end);
      state.time = end;
      this.beforeRow(action.beforeAction);
      if (this.collectRows) {
        const owner = state.prevActor ?? this.input.actors[0]?.index ?? 0;
        const snapshot = evaluateActorSnapshot(state, this.actorMap, owner, action, end, true, waveAlive(state,state.waveIndex)[0]);
        state.rows.push({
          index: state.rows.length, segmentId: action.id, actor: -1, actorName: "空闲",
          skillId: action.skillId, skillTitle: action.skillTitle, componentName: action.component.name,
          element: action.component.element, type: action.component.type, category: action.component.category,
          startMs: start, endMs: end, timeMs: end, durationMs: wait, chainMs: wait, delayMs: wait, targetCount: 0,
          damage: 0, enemies: this.snapshots(end), buffs: snapshot.buffs,
          marks: { ...state.marks }, marksBefore: { ...state.marks },
          skillStates: skillStatesSnapshot(state, this.input.actors, end),
          energy: energySnapshot(state),
        });
      }
      state.actions++;
      advanceWave(state, this.input.waves, end, this.input.effects, this.maxMs);
      return { ok: true };
    }

    const actor = this.actorMap.get(action.actor);
    if (!actor) {
      state.valid = false;
      state.invalidReason = `角色 ${action.actor} 不在队伍中`;
      return { ok: false, stopped: true };
    }
    const heroParts = action.parts?.length ? action.parts : [action];
    const actionKind = actionKindOf(action);
    const joint = actionKind === '星结合击';
    const jointPet = joint ? actor.jointPet : undefined;
    let parts = jointPet ? [...heroParts, { ...jointPet.part, id: heroParts[0].id }] : heroParts;
    const firstPart = heroParts[0].component;
    const follow = action.source === 'hero' && separateFollow(firstPart);
    const independent=follow || isCounter(actionKind);
    const isEcho = !tick && !independent && action.source === 'hero' && (action.skillId === actor.skills?.starSkillId || actionKind === '星鸣技');
    const key = `${action.actor}:${action.skillId}`;
    const readyTime = independent ? 0 : isEcho ? echoStatus(state, actor, action.skillId, state.time).readyAt : state.readyAt.get(key) ?? 0;
    let start = options.startMs ?? Math.max(state.time + Math.max(0, action.delayMs), readyTime);
    if (!tick && this.pendingAttacks) {
      this.flushAttacks(start);
      if (state.killed) return {ok:true};
      start = Math.max(start,state.time);
    }
    const firstFacts=heroParts[0].beforeAction??action.beforeAction;
    if (!tick && firstFacts && start<=this.maxMs) {
      this.recoverUntil(state.time,start);
      state.time=start;
      advanceBattles(state,start);
      this.beforeRow(firstFacts,actor.index);
    }
    // 只在执行分支上更新派生条件，未施放的候选不能消费许可或改写兄弟分支。
    const previous=state.follows.get(actor.index);
    const forms = state.prevActor !== actor.index || action.source==='pet' ? interruptFollow(previous) : {...previous};
    const lightHeavy=actor.heroId==='112002' && (actor.grade??0)>=2 && forms.previous?.kind==='星鸣技' && (firstPart.block??firstPart.key)==='11200201:2';
    const reason = tick ? undefined : firstPart.category==='闪电球' ? '闪电球需要对应的蓄力或精准防御反击箭命中'
      : firstPart.nativeElementId===199008038 || firstPart.key==='19900813:1' ? '法阵由星决自动生成'
      : action.skillId === '10101412' && firstPart.summon && !firstPart.summonCast
      ? '木棺周期由召唤动作自动结算' : action.prerequisiteMissing ? `需先执行前置段：${action.prerequisiteMissing}`
      : action.source === 'hero' ? missingFollow(forms, actor, firstPart, start,options.bridge?.target) : undefined;
    if (reason) {
      if (strict) {
        state.valid = false;
        state.invalidReason = `${action.skillTitle} ${reason}`;
        return { ok: false, stopped: true };
      }
      this.recordSkipped(parts[0], actor, state.time, reason, state.marks, carry);
      state.actions++;
      return { ok: false, skipped: reason };
    }

    // 先按施放顺序预算印记，严格模式缺印时整个施放不启动且不改动状态。
    const planned: PlannedPart[] = [];
    const pet = action.source==='pet' && action.skillId===actor.petCombat?.skill ? actor.petCombat : undefined;
    const history:PetHistory = state.pets.get(actor.index) ?? {casts:0,last:0,contacts:0};
    const hoof=actor.petCombat?.traits.some(t=>t.id==='5101218');
    if (pet && !tick) parts = prepareTechnique(pet,history,start,parts,pet.traits.some(t=>fateTraits.includes(t.id)) && hasFate(state,actor.index,start));
    const spirit=!tick && actor.heroId==='108002' && action.skillId==='10800213' && firstPart.spiritMoves;
    const wisdom=isEcho && firstPart.key==='10800212:0' && firstPart.summonCast && firstPart.nativeHits;
    if (wisdom) parts=[{...parts[0],component:{...firstPart,castOnly:true,hits:0,nativeHits:undefined,summon:false}}];
    if (spirit) parts=parts.filter(p=>!isSummonHit(p.component));
    else if (action.skillId==='10800213') {
      // 编辑器与搜索都把可选支付列在技能末尾。星决本体先付费，勇气之灵降临随后产冰。
      const summon = parts.filter(p=>isSummonHit(p.component));
      if (summon.length) parts=[...parts.filter(p=>!isSummonHit(p.component)),...summon];
    }
    const castMarks=state.marks;
    const paidMarks = new Set<string>();
    const paidElements = new Set<string>();
    const petExtras: RotationSegment[] = [];
    let petCrit = 0;
    let tempMarks = { ...state.marks };
    const priorWind = state.symphoria.get(action.actor);
    let echoAwarded = false;
    const boxing=!tick && action.source==='hero' && actor.heroId==='101007' && actionKind==='星鸣技' && forms.enhancedEcho;
    const timedBoxing=boxing && firstPart.nativeSkillId==='10100712' && this.input.data.skills['10100712']?.players?.[1];
    if(timedBoxing)parts=enhancedBoxing(parts);
    const water=!tick && actor.heroId==='108002' && firstPart.block==='10800201:3' && start<(forms.waterCharge??0) && this.input.data.skills['10800242'];
    const waterBranch=water?42:options.bridge?.target==='10800210'?options.bridge.index??0:0;
    const waterClock=firstPart.nativeSkillId==='10800210'&&this.input.data.skills['10800210'];
    const waterRoute=waterClock&&action.durationMs===waterTiming(firstPart,waterClock)?.duration&&(action.chainMs??action.durationMs)===action.durationMs
      ?waterTiming(firstPart,water||waterClock,waterBranch):undefined;
    const petClock=pet && !tick ? this.input.data.skills[pet.skill] : undefined;
    const player=petClock && action.durationMs===playerDuration(petClock,0) && (action.chainMs??action.durationMs)===action.durationMs
      ? petPlayer(action.skillId,parts) : undefined;
    const fullClock=!tick&&firstPart.nativeElementId===108003126&&firstPart.nativeSkillId==='10800342'&&this.input.data.skills['10800342'];
    const arrow=fullClock&&action.durationMs===electricTiming(firstPart,fullClock)?.duration&&(action.chainMs??action.durationMs)===action.durationMs
      ?electricTiming(firstPart,fullClock,forms.fastHeavy):undefined;
    const slide=!tick&&firstPart.nativeElementId===101010004&&this.input.data.skills['10101010'];
    const right=!!slide&&action.durationMs===playerDuration(slide,0)&&options.bridge?.target==='10101010'&&options.bridge.index===1;
    const directEarth=options.bridge?.target==='19900343'&&options.bridge.index===1&&firstPart.nativeElementId===199003148&&
      action.durationMs===frameMs(306)&&(action.chainMs??action.durationMs)===action.durationMs;
    const branchMs=player!==undefined && player>=0 ? playerDuration(petClock!,player) : right?playerDuration(slide,1):directEarth?frameMs(231):arrow?.duration??waterRoute?.duration;
    const actionMs = water ? playerDuration(water,0) : timedBoxing ? playerDuration(this.input.data.skills['10100712'],1) : branchMs??Math.max(0, action.durationMs, jointPet?.part.durationMs ?? 0);
    const chainMs = joint || water || timedBoxing || branchMs!==undefined || action.chainMs === undefined || !Number.isFinite(action.chainMs)
      ? actionMs : Math.max(0, Math.min(actionMs, action.chainMs));
    let end = start + chainMs;
    const hero=action.source==='hero' && !tick && !joint ? actor.heroId : undefined;
    const grade=actor.grade??0;
    const will=hero && state.will && state.will.until>start && ['精准防御','完美招架'].includes(actionKind) ? state.will : undefined;
    const released=arrow?.release??0;
    const charged=hero==='108003' && firstPart.nativeElementId===108003126 && (forms.charged??0)>start+frameMs(released);
    // 手填的放电行只提供等待、目标数及伤害组。倍率与跳数一律取对应箭矢的同级配置。
    const electric=hero==='108003' ? firstPart.discharge : undefined;
    const writtenBall=electric && parts.find(p=>p.component.key===electric.key);
    if (electric) parts=parts.filter(p=>p.component.category!=='闪电球');
    const fire=hero==='101003' && forms.secondFire && firstPart.nativeElementId===101003105;
    const protectedEcho=hero==='108005' && action.skillId==='10800512' && !!parts.find(p=>p.component.nativeElementId===108005129);
    const radiant=hero==='109001' && actionKind==='普攻' && !parts.some((p,i)=>i&&(p.delayMs||p.beforeAction)) ? basicClock(parts) : undefined;
    if (hero==='109001' && actionKind==='普攻') {
      // 雷印只在第五段到账，第四段的可选超限必须排在它之前。
      const fifth=parts.filter(p=>p.component.nativeSkillId==='10900105');
      parts=[...parts.filter(p=>!fifth.includes(p)),...fifth];
    }
    const summon = !tick && actor.heroId === '101014' && heroParts.find(p => p.component.coffinCycles);
    const field=hero==='199008' && actionKind==='星决技' ? firstPart.mapleField : undefined;
    const fieldPart=field && parts.find(p=>p.component.key===field.key);
    if (fieldPart) parts=parts.filter(p=>p!==fieldPart);
    const existing = state.cycles.get(actor.index);
    const coffinPreview=summon && coffinSchedule(parts.map(part=>({part})),this.input.data.skills,chainMs);
    const checkAt=coffinPreview?start+coffinPreview.spawn:end;
    const present = existing?.kind==='木棺周期' && checkAt < existing.next + (5 - existing.round)*summonBehavior.coffinIntervalMs;
    if (summon && present && action.skillId === '10101413') {
      parts = parts.filter(p => p.component.block !== '10101413:1');
    }
    let plannedEnd = end;
    let shieldUntil=forms.shield??0;
    let windUntil = priorWind?.windEnd ?? 0;
    let bloomCount = priorWind?.wind && priorWind.windEnd > end ? priorWind.bloom : 0;
    let bloomReady = false;
    const responseOwner = [...heroParts].reverse().find(part => part.component.lumiResponse);
    let responded = false;
    let executable = 0;
    const sequence = parts.flatMap(part => {
      const linked = part.component.mandatoryMark;
      if (linked && !parts.some(p => p.component.key === linked.key)) {
        return [part, { ...part, component: linked, consume: {}, produce: {}, delayMs: 0 }];
      }
      const response = part.component.lumiResponse;
      if (response && part === responseOwner && !parts.some(p => p.component.key === response.key)) {
        return [part, { ...part, component: response, consume: {}, produce: {}, delayMs: 0 }];
      }
      return [part];
    });
    const derivedJump=options.bridge?.target==='10400111'&&firstPart.nativeElementId===104001141;
    const form=hero && ['101010','103002','104001'].includes(hero) ? createFormRule(hero,grade,sequence,undefined,
      hero==='104001'?{...forms,derivedJump}:forms) : undefined;
    const contactBond=hero==='101010'&&(firstPart.block==='10101001:2'||actionKind==='极限反击');
    for (const [parent,original] of sequence.entries()) {
      let part = original;
      // 炽腾下点按按第 0 帧松手估算，早于第 17 帧清除。两套五击同帧，不能改共享动作模板。
      if (part.component.block==='10800101:1' && start<(forms.ignite??0))
        part={...part,component:{...part.component,hitPlayer:3}};
      if(firstPart.nativeElementId===108001206&&chainMs===frameMs(214)&&parent<2)
        part={...part,component:{...part.component,hitPlayer:2,hitFrames:parent?[33]:[39,43,47]}};
      if (part.component.reference || part.component.inactiveVariant) {
        planned.push({ part, marksBefore: tempMarks, marksAfter: tempMarks, skipped: '参考行或未生效的形态不参与结算' });
        continue;
      }
      if (part.beforeAction?.shieldLost) shieldUntil=0;
      if (original !== sequence[0]) plannedEnd += Math.max(0, original.delayMs);
      if (windUntil && plannedEnd >= windUntil) {
        windUntil = bloomCount = 0;
        bloomReady = false;
      }
      let derived: string | undefined = tick;
      const d=part.component;
      // 补弹在重击结束时到账；派生、弹药和连段资格在强化普攻起手时检查。
      const burst=hero==='103002' && (d.nativeElementId===103002139 || d.nativeElementId===103002140);
      const row:HeroAction={parent,time:(burst||hero==='101010'&&(actionKind==='普攻'||actionKind==='重击'||contactBond) ? plannedEnd-chainMs : plannedEnd)/1000,row:part,bondOnContact:contactBond};
      if(!parent&&waterRoute&&(waterBranch===3||waterBranch===4)){
        quickWater(row);
        if(row.row!==part)part={...part,...row.row};
      }
      if (form) {
        form.before(row,tempMarks);
        if (row.blocked) {
          planned.push({part,marksBefore:tempMarks,marksAfter:tempMarks,skipped:row.blocked});
          continue;
        }
        if (row.row!==part) part={...part,...row.row};
      }
      const produce=(el:string,count=1)=>{
        if (!part.produce[el]) part={...part,produce:{...part.produce,[el]:count}};
      };
      if (!parent) {
        if (charged) produce('雷');
        if (fire) produce('火');
        if (boxing) {
          const written=parts.reduce((sum,p)=>sum+(p.produce.地??0),0);
          if (written<2) part={...part,produce:{...part.produce,地:(part.produce.地??0)+2-written}};
        }
        if (will && !parts.some(p=>p.produce.风)) produce('风',2);
        if (hero==='108001' && grade>=2 && actionKind==='星鸣技') produce('风');
        if (hero==='199003' && grade>=2 && actionKind==='星携技') produce('地',2);
      }
      if (hero==='101007' && grade>=6 && d.nativeElementId===101007120) produce('地');
      // 109001049 与普四消费包均用 102100 检查同一层晶石。保留玩家明确录入的收支。
      if (hero==='109001' && d.nativeElementId===109001117 && (forms.radiance??0)>(radiant?.receipt!==undefined?start+radiant.receipt:plannedEnd)) produce('雷');
      if (hero==='109002' && d.nativeElementId===109002344 && !parts.some(p=>p.component.basicStage===6&&p.produce.水)) produce('水');
      if (protectedEcho && part.produce.地) {
        const gains={...part.produce};
        delete gains.地;
        part={...part,produce:gains};
      }
      if (summon && part === summon && action.skillId === '10101412') {
        const count = (actor.grade ?? 0) >= 4 ? 2 : 1;
        const written = parts.reduce((sum,p) => sum + (p.produce.冰 ?? 0),0);
        if (written < count) part = { ...part,produce:{...part.produce,冰:(part.produce.冰 ?? 0)+count-written} };
      }
      if (part.component.nativeSkillId === '48005602' || part.component.nativeSkillId === '48005603') {
        if (responded || !planned.some(p => !p.skipped && p.part.component.lumiResponse?.key === part.component.key)) {
          planned.push({ part, marksBefore: tempMarks, marksAfter: tempMarks, skipped: '需先命中对应的重击或星鸣，每次只响应一次' });
          continue;
        }
        responded = true;
        derived = '露米响应';
        part = { ...part, consume: {}, produce: {} };
      }
      const mandatory = part.component.mandatoryMark;
      if (mandatory && part.consume[mandatory.element]) {
        const consume = { ...part.consume };
        delete consume[mandatory.element];
        part = { ...part, consume };
      }
      const { mark, markParent, petSpend } = part.component;
      if (markParent) {
        if (!paidMarks.has(markParent)) planned.push({ part, marksBefore: tempMarks, marksAfter: tempMarks, skipped: '本次没有支付对应印记' });
        continue; // 实付后统一生成，避免手填附伤重复计入。
      }
      if (mark) {
        const [element, requested] = Object.entries(markCost(part.component, part.consume))[0];
        const count = mark.partial ? Math.min(requested, tempMarks[element] ?? 0) : requested;
        const at=radiant?.paidAt??(firstPart.nativeSkillId && paymentFrames[firstPart.nativeSkillId] && !part.delayMs && !part.beforeAction
          ? contactSchedule(planned,this.input.data.skills,chainMs)?.paidAt : undefined);
        const paymentAt=at!==undefined ? start+at : plannedEnd;
        const ready=mark.skillId==='10800512' ? shieldUntil>paymentAt
          : hero==='109001' && mark.skillId!=='10900113' ? actionKind==='追击'||(forms.radiance??0)>paymentAt : true;
        const previous = mark.skillId === '10700101' ? bloomReady : ready && planned.some(p => !p.skipped && p.part.skillId === mark.skillId &&
          (p.part.component.directCost || p.part.component.mandatoryMark?.key === part.component.key || opensDerivedPayment(p.part.component,part.component)));
        if (!previous || !count || (tempMarks[element] ?? 0) < count || paidElements.has(element)
          || (mark.choice && paidElements.size > 0)) {
          const reason=!ready ? mark.skillId==='10800512' ? '需要卡塔露技能护盾' : '需要璀璨效果' : previous ? '印记不足或本次已经支付' : '需先命中对应技能本体';
          planned.push({ part, marksBefore: tempMarks, marksAfter: tempMarks, skipped:reason });
          continue;
        }
        const component = markAttack(part.component, element, count);
        if (mark.skillId === '10700101') bloomReady = false;
        paidMarks.add(component.key);
        part = { ...part, component, consume: { [element]: count }, produce: mark.refund && count >= mark.refund.threshold
          ? { [mark.refund.element]: mark.refund.count } : {} };
      }
      if (petSpend && part.source === 'pet') {
        const control=petSpend.kind==='shock'||petSpend.kind==='bind';
        const pay = !part.keepPetMarks && (!control||!!part.consume[petSpend.element]) && (tempMarks[petSpend.element] ?? 0) >= petSpend.count;
        const consume={...part.consume};
        if(pay)consume[petSpend.element]=petSpend.count;
        else delete consume[petSpend.element];
        part = { ...part, consume };
        if (pay) {
          paidMarks.add(part.component.key);
          petCrit = petSpend.criticalBonus ?? 0;
          if (petSpend.kind === 'overload') for (const component of petMarkDamage({ skill: part.skillId, ...petSpend })) {
            petExtras.push({ ...part, component, consume: {}, produce: {}, delayMs: 0 });
          }
        }
      }
      const cost = Object.entries(part.consume ?? {}).filter(([, value]) => value > 0);
      const short = cost.find(([element, amount]) => (tempMarks[element] ?? 0) < amount);
      if (short) {
        const reason = `缺少${short[0]}印记 ${tempMarks[short[0]] ?? 0}/${short[1]}`;
        if (strict) {
          state.valid = false;
          state.invalidReason = `${part.skillTitle} ${reason}`;
          return { ok: false, stopped: true };
        }
        planned.push({ part, marksBefore: tempMarks, marksAfter: tempMarks, skipped: reason });
        continue;
      }
      if (isSymphoriaHero(actor.heroId) && part.source === 'hero' && !part.component.castOnly) {
        if (windUntil > plannedEnd && part.component.bloom && isSymphoriaHeavyHit(part.component.nativeElementId)) {
          bloomCount += part.component.hits;
          if (bloomCount >= 4) bloomReady = true;
        }
        if (!echoAwarded && (actor.grade ?? 0) >= 1 && part.component.nativeSkillId === '10700142' && !joint) {
          echoAwarded = true;
          if (!parts.some(p => p.produce.风)) part = { ...part, produce: { ...part.produce, 风: 1 } };
        }
      }
      const wood = actor.heroId === '107001' && (actor.grade ?? 0) >= 4 && action.skillId === '10700113' && part.consume.风 > 0 && !paidElements.has('风');
      if (wood) part = { ...part, produce: { ...part.produce, 木: Math.max(1, part.produce.木 ?? 0) } };
      const receipt=transact(tempMarks, part.consume, part.produce, MARK_CAP);
      const {after,paid}=receipt;
      form?.after?.(row,receipt);
      if (mark || part.component.directCost) for (const el of Object.keys(paid)) paidElements.add(el);
      planned.push({ part, marksBefore: tempMarks, marksAfter: after, derived,signal:row.signal });
      const append=(component:DamageComponent,name:string,markedOnly=false)=>planned.push({
        part:{...part,component,componentKey:component.key,consume:{},produce:{},delayMs:0},derived:name,marksBefore:after,marksAfter:after,markedOnly,
      });
      for (const extra of d.followHits??[]) append(extra,'投枪连击');
      if (d.firework) append(d.firework,'焰火引爆',true);
      if (d.automaticBasic && !parts.some(p=>p.component.nativeSkillId==='10100702')) {
        for (const extra of d.automaticBasic) append(extra,'普攻自动追击');
      }
      if (mark) for (const component of markExtras(mark.skillId, part.component.element, part.consume[part.component.element])) {
        planned.push({ part: { ...part, component, consume: {}, produce: {}, delayMs: 0 }, parentOnly:true,
          burn:component.element==='火', marksBefore: after, marksAfter: after });
      }
      tempMarks = after;
      if (wood) {
        const consume = { 木: 1 };
        tempMarks = transact(after, consume, {}, MARK_CAP).after;
        planned.push({ part: { ...part, component: extraWood(part.component), consume, produce: {}, delayMs: 0 },
          marksBefore: after, marksAfter: tempMarks, derived: '光隙透影' });
      }
      executable++;
    }
    for (const part of petExtras) planned.push({ part, parentOnly:true, burn:part.component.element==='火' && part.component.hits===burnTicks,
      marksBefore: tempMarks, marksAfter: tempMarks });
    if (summon && !present && summon.component.coffinWave) {
      const wave = summon.component.coffinWave;
      planned.push({part:{...summon,component:wave,componentKey:wave.key,delayMs:0,consume:{},produce:{}},
        marksBefore:tempMarks,marksAfter:tempMarks,derived:'木棺冲击'});
    }
    if (strict && action.requirePayment && (!paidMarks.size || planned.some(p => p.skipped && p.part.component.mark))) {
      state.valid = false;
      state.invalidReason = action.source==='pet' ? '印记不足，无法支付奇波特技费用' : '印记不足，无法触发超限';
      return { ok: false, stopped: true };
    }
    if (!executable) {
      for (const item of planned) {
        if (item.skipped) this.recordSkipped(item.part, actor, state.time, item.skipped, item.marksBefore, carry);
      }
      state.actions++;
      const reason = planned.find(item => item.skipped)?.skipped;
      if (strict) {
        state.valid = false;
        state.invalidReason = reason ?? '没有可执行的技能段';
        return { ok: false, stopped: true };
      }
      return { ok: false, skipped: reason };
    }

    const energy = state.energy.get(action.actor);
    const energySoul = action.source === 'hero' ? actor.buffs?.energySoul : undefined;
    const waiting = pulseGains(this.input.actors, state.energy, state.prevActor, state.time, start);
    const pool = action.energyPool ?? (action.source === 'pet' ? 'pet' : 'hero');
    const need = Math.max(0, action.energyCost ?? 0);
    if (need > 0 && energy) {
      const current = pool === 'pet' ? Math.min(energy.petMax, energy.pet + petPulse(actor,state.time,start))
        : Math.min(energy.heroMax, energy.hero + (waiting?.[action.actor] ?? 0));
      if (current + 1e-9 < need) {
        const label = pool === 'pet' ? '奇波特技能量' : '星决能量';
        const reason = `${label}不足 ${Math.round(current * 10) / 10}/${Math.round(need * 10) / 10}`;
        if (strict) {
          state.valid = false;
          state.invalidReason = `${action.skillTitle} ${reason}`;
          return { ok: false, stopped: true };
        }
        this.recordSkipped(parts[0], actor, state.time, reason, state.marks, carry);
        state.actions++;
        return { ok: false, skipped: reason };
      }
    }

    const jointTarget = joint ? this.jointTarget(start) : undefined;
    if (joint) {
      const reason = !jointPet ? '未携带可合击的奇波'
        : !jointTarget ? '当前没有星结合击机会'
        : (state.readyAt.get(`${action.actor}:${jointPet.part.skillId}`) ?? 0) > start ? '奇波合击冷却中' : '';
      if (reason) {
        if (strict) {
          state.valid = false;
          state.invalidReason = reason;
          return { ok: false, stopped: true };
        }
        this.recordSkipped(parts[0], actor, state.time, reason);
        return { ok: false, skipped: reason };
      }
    }
    let recoveryEnd=end;
    const rowStart=state.rows.length;
    const coffin=coffinPreview ? coffinSchedule(planned,this.input.data.skills,chainMs) : undefined;
    const split=hero && actionKind==='星决技' ? splitUltimate(action.skillId,planned,this.input.data.skills[action.skillId],chainMs) : undefined;
    const bond=split?.owner==='10101013';
    const ignite=split?.owner==='10800113';
    const schedule=wisdom ? {owner:action.skillId,player:0,charge:0,tail:1,last:0,paidAt:undefined,events:[{index:0,hit:0,at:500}]}
      : joint ? jointSchedule(planned,this.input.data.skills,chainMs)
      : waterRoute ? waterSchedule(planned,this.input.data.skills,chainMs,waterBranch)
      : split || coffin || (!tick && !summon && (!electric||arrow||firstPart.nativeSkillId==='10800341') && (!form || form.useContactFrames || actionKind==='普攻'||hero==='101010'&&['10101010','10101012','10101025'].includes(firstPart.nativeSkillId??''))
      ? contactSchedule(planned,this.input.data.skills,chainMs,firstPart.nativeElementId===104001141?derivedJump:right||directEarth||forms.fastHeavy) : undefined);
    // 除命中授予外，业火扣除、监听与普五加速都在独立注入帧。只推演实际选中的鬼手。
    const fireEvents:{at:number;phase:'spend'|'gain'|'arm'|'fast';item:PlannedPart}[]=[];
    if(hero==='104001'&&schedule){
      for(const [index,item] of planned.entries()){
        if(item.skipped)continue;
        const d=item.part.component,fire=item.signal;
        if(d.nativeElementId===104001470&&schedule.owner==='10400105')fireEvents.push({at:schedule.charge,phase:'fast',item});
        if(fire?.kind!=='hellfire')continue;
        if(fire.armRefill)fireEvents.push({at:frameMs(105),phase:'arm',item});
        if(fire.beforeContact)fireEvents.push({at:frameMs(3),phase:'gain',item});
        if(fire.spent&&d.ghostHand){
          const first=schedule.events.find(e=>e.index===index&&!e.hit);
          if(first&&d.hitFrames){
            const offset=Math.round(first.at*.06)-d.hitFrames[0];
            const frame=handSpendFrame[d.ghostHand][d.ghostHand==='third'?d.hitPlayer??0:0];
            fireEvents.push({at:frameMs(offset+frame),phase:'spend',item});
          }
        }
      }
      fireEvents.sort((a,b)=>a.at-b.at);
    }
    const native=wisdom ? action.skillId : firstPart.launchHit?.skill??coffin?.owner??firstPart.nativeSkillId??action.skillId;
    const timing=this.input.data.skills[native];
    const shield=hero==='108005'&&skillShield(firstPart,true);
    const clock=hero&&schedule&&timing?.fps===60?skillClock(schedule.owner,schedule.player):undefined;
    const timedIgnite=hero==='108001'&&clock?.effect!==undefined;
    const fullRelease=clock&&schedule?.owner==='10800342';
    const timedMarks=fullRelease&&!charged?undefined:clock?.marks;
    const directGain=timedMarks&&planned[0].part.produce[timedMarks[0]]===timedMarks.length-1&&
      !planned.some(p=>p.part.consume[timedMarks[0]])&&(!planned[0].skipped)&&
      (native!=='19900321'||grade>=2)?timedMarks:undefined;
    if(directGain){
      const produce={...planned[0].part.produce};
      delete produce[directGain[0]];
      planned[0].part={...planned[0].part,produce};
    }
    const handover=hero==='108005'&&actionKind==='星携技';
    const mapleUlt=!!field&&schedule?.owner==='19900813';
    const mapleFirst=schedule?.owner==='19900812'&&!schedule.player&&firstPart.key==='19900812:cast';
    const mapleSecond=schedule?.owner==='19900812'&&schedule.player===1&&firstPart.castGroup==='19900812:follow';
    const mapleGrant=schedule?.owner==='19900810'?41:schedule?.owner==='19900849'?19:undefined;
    const mapleClock=mapleFirst||mapleSecond||mapleUlt||mapleGrant!==undefined;
    const activeCombo=hero==='199008' && (forms.combo??0)>(mapleFirst?start+17:end);
    const mapleGain=mapleUlt&&planned[0].part.produce.木===1&&planned[0].part.produce.光===2&&
      !planned.some(p=>p.part.consume.木||p.part.consume.光)&&!planned[1].part.produce.光;
    if(mapleGain){
      const produce={...planned[0].part.produce};
      delete produce.木;delete produce.光;
      planned[0].part={...planned[0].part,produce};
      planned[1].part={...planned[1].part,produce:{...planned[1].part.produce,光:2}};
    }
    const deposits=schedule&&(schedule.player===0||mapleSecond)&&hero?contactDeposits(schedule.owner,planned,schedule.events):undefined;
    // 状态注入与直接攻击是两个独立事件。普六只授予勇毅，不延长技能强化。
    const grantFrame=schedule?.owner==='10900213'?220:schedule?.owner==='10900125'?31:
      schedule?.owner==='10900205'&&'baseFrame' in schedule?Number(schedule.baseFrame):undefined;
    const openingEcho=schedule&&(schedule.owner==='10900113'||schedule.owner==='19900343'||schedule.owner==='10900241'&&schedule.player>0)
      ?echoTrigger(hero??'',grade,firstPart,actionKind,true,false,false):undefined;
    const petFrames=schedule && pet ? petEventFrames[native] : undefined;
    // 旧编辑行仍把可选费用、产印写在首行。只有确实存在对应攻击的轴才按轨道挪动。
    const petPayment=pet && schedule?.paidAt && petExtras.length
      ?native==='50005801'?schedule.events[3]:schedule.events.find(e=>e.at===schedule.paidAt):undefined;
    const petCost=petPayment && planned[0].part.consume;
    if(petCost)planned[0].part={...planned[0].part,consume:{}};
    // 两个独立注入点不预付第二枚；玩家在其他行手填的收支原样保留。
    const splitMark=timedBoxing && schedule?.player===1 && planned[0].part.produce.地===2 && schedule.events.some(e=>e.at===517) ? '地'
      : schedule?.owner==='11100112' && planned[0].part.produce.风===2 && schedule.events.some(e=>e.at===1217) ? '风' : undefined;
    if(splitMark)planned[0].part={...planned[0].part,produce:{...planned[0].part.produce,[splitMark]:1}};
    const gain=firstPart.petGain;
    // 增益和产印即使同属一次施放也可能不同帧。仅从默认产印拆出原始节点，手填收支仍随原行。
    const burstGain=petFrames?.bursts && gain;
    const lateMark=petFrames?.mark && schedule && (burstGain || Math.round(petFrames.mark*1000/timing.fps)>schedule.events[0].at) ? petFrames.mark : undefined;
    const receiptFrame=lateMark??({50012901:33,50013101:28,50059903:114,50060003:126,50060103:15} as Record<string,number>)[native];
    const receipt=pet && schedule && receiptFrame && gain && Object.entries(gain).every(([el,n])=>planned[0].part.produce[el]===n) &&
      !planned.slice(1).some(p=>Object.values(p.part.consume).some(Boolean) || Object.values(p.part.produce).some(Boolean)) &&
      Math.round(receiptFrame*1000/timing.fps)<=schedule.events[schedule.events.length-1].at ? gain : undefined;
    if(receipt) {
      const produce={...planned[0].part.produce};
      for(const el of Object.keys(receipt)) delete produce[el];
      planned[0].part={...planned[0].part,produce};
    }
    const earlyMark=fire && schedule?.owner==='10100341' && !Object.values(planned[0].part.consume).some(Boolean) && Object.keys(planned[0].part.produce).length===1
      ? Math.round(2*1000/60) : coffin?.cast??(splitMark==='风' && !Object.values(planned[0].part.consume).some(Boolean) ? 0 : petFrames?.mark && !lateMark ? Math.round(petFrames.mark*1000/timing.fps) : undefined);
    const support=pet&&schedule&&firstPart.castOnly?supportFrames[native]:undefined;
    const song=support&&pet?this.input.data.petTechniques?.[native]?.[pet.level-1]?.recovery?.[0]:undefined;
    const effectFrame=support?supportBuffFrame[native]:petFrames?.buff;
    const petBuffAt=effectFrame ? start+Math.round(effectFrame*1000/timing.fps) : undefined;
    // 星鸣的地印是独立的自身注入，晚于付款；不写进预检库存，也不重复派发本组首击的手填收支。
    const earthHit=protectedEcho && schedule?.paidAt!==undefined && schedule.events.find(e=>
      e.at===Math.round(earthFrame*1000/timing.fps) && planned[e.index].part.component.nativeElementId===108005100);
    if (protectedEcho && !earthHit) {
      const last=[...planned].reverse().find(p=>!p.skipped && (p.part.component.mark || p.part.component.nativeElementId===108005129));
      if (last) last.part={...last.part,produce:{...last.part.produce,地:1}};
    }
    const nativeClock=!tick && !joint && timing && Math.abs(timing.seconds*1000-chainMs)<0.01;
    const buff=nativeClock && buffFrames[native];
    const buffAt=buff ? start+Math.round(buff[0]*1000/timing.fps) : undefined;
    const summonAt=spirit && schedule && nativeClock ? start+Math.round(spiritTiming.frame*1000/timing.fps) : undefined;
    // 起手支付与冷却仍在 start；施放触发按首个判定时点估计，后摇单独保留。
    if (schedule) end=Math.min(start+(split?.cast??earlyMark??schedule.events[0].at),petBuffAt??Infinity,
      fireEvents.length?start+fireEvents[0].at:Infinity,
      clock?start+frameMs(released+clock.cast):Infinity,
      schedule.owner==='19900343'?start+schedule.charge:openingEcho||mapleClock||schedule.owner==='10900212'||schedule.owner==='10100812'||schedule.owner==='50076601'?start:Infinity,
      receipt ? start+Math.round(receiptFrame*1000/timing.fps) : Infinity,
      native==='50013101'?start+333:Infinity,native==='50025501'?start+450:Infinity,
      petFrames?.self ? start+Math.round(petFrames.self*1000/timing.fps) : Infinity);
    if (end > this.maxMs) {
      if (!tick) this.flushAttacks(this.maxMs);
      if (state.killed) return {ok:true};
      state.time = this.maxMs;
      state.valid = false;
      state.invalidReason = timeLimitReason(this.maxMs);
      return { ok: false, stopped: true };
    }
    if (jointTarget && jointPet) {
      jointTarget.jointUntil = 0;
      state.readyAt.set(`${action.actor}:${jointPet.part.skillId}`, start + jointPet.part.cooldownMs);
    }
    this.recoverUntil(state.time,start);
    if(jointPet&&!tick)runTriggersForActor(state,this.actorMap,actor.index,start,{on:'petJointStart',skillId:jointPet.part.skillId});
    if(pet&&!tick){
      // 元素事件 5 发生在起手。旧周期可能在本次第一击前命中，不能等到第一击再登记。
      state.pets.set(actor.index,history);
      if(pet.traits.some(t=>t.id==='5101642'))history.insightUntil=[...(history.insightUntil??[]).filter(t=>t>start),start+16000];
      if(pet.skill==='50093201'||pet.skill==='50093301')for(const buff of techniqueWindows(actor.index,pet,action.panel))applyTimedBuff(state,buff,start);
      runTriggersForActor(state,this.actorMap,actor.index,start,{on:'petStart',skillId:pet.skill});
    }
    if (need > 0 && energy) {
      if (pool === 'pet') energy.pet = Math.max(0, energy.pet - need);
      else energy.hero = Math.max(0, energy.hero - need);
    }

    // 扣费与占用冷却格都在起手，动作中的周期行也应看到。首次命中时只改这一格的到期时刻。
    const actorGrade = actor.grade ?? 0;
    const due = isEcho ? (state.echoDue.get(actor.index) ?? []).filter(t => t > start) : undefined;
    const slot = due?.length ?? 0;
    if (due) state.echoDue.set(actor.index, due);
    const setCooldown = (duration: number) => {
      if (independent || tick) return;
      if (due) due[slot] = start + echoCooldown(action.skillId, actorGrade, actor.panel, duration).adjusted;
      else if (duration > 0) state.readyAt.set(key, start + duration);
      else state.readyAt.delete(key);
    };
    setCooldown(action.cooldownMs);
    if (openingEcho&&schedule?.owner!=='19900343') changeEcho(state,actor,start,openingEcho);
    const fromStart=nativeClock && ((native==='10800312' && actionKind==='星鸣技') || (native==='10800222' && actionKind==='星携技'));
    if (fromStart && energy) startPulse(energy,action.skillId,actionKind,start,true);

    const castWave=state.waveIndex;
    // 技能停止不要求敌人存活。清波取消后续攻击框，仍按完整时长估算本人和队伍的结束事件。
    // 手填尾行被中断时不再追加其等待；绝不把目标类效果转给下一波。
    const finishTechnique=(at:number)=>{
      if(action.source!=='pet'||tick||at>this.maxMs||state.killed||!state.valid)return;
      // 旧手填轴可能只有资源规则。保留特技停止回能，不让其他技能冒用已知特技。
      if(actor.petCombat&&!pet)return;
      if(energy&&actor.petResources?.afterCast)energy.petBoostUntil=at+16000;
      if(!pet)return;
      if(pet.factors.some(f=>f.id==='533824'))history.luckyUntil=[...(history.luckyUntil??[]).filter(t=>t>at),at+10000];
      runTriggersForActor(state,this.actorMap,actor.index,at,{on:'petEnd',skillId:pet.skill});
      history.casts++;
      const reset=schedule && petFrames?.reset?.[schedule.player];
      history.last=reset ? start+Math.round(reset*1000/timing.fps) : start;
    };
    const finishAfterWave=()=>{
      this.finishWaveRecovery(recoveryEnd,action.actor);
      if(!state.awaitingWave)finishTechnique(recoveryEnd);
    };
    if (summonAt!==undefined && spirit) {
      // 两个条件分组在同一帧生成同一单位。先推进旧召唤，再替换，星决付款在降临之前。
      state.time=start;
      this.flushAttacks(summonAt,action.actor);
      if (state.killed) return {ok:true};
      const cycle=state.waveIndex===castWave && !state.awaitingWave && spiritCycle(heroParts[0],spirit,heroParts,summonAt,this.input.data.skills);
      if (cycle) state.cycles.set(actor.index,cycle);
    }
    if (buffAt!==undefined && native==='10900143' && buffAt<=end) {
      state.time=Math.max(state.time,start);
      this.flushAttacks(buffAt,action.actor);
      if (state.killed) return {ok:true};
      if(state.waveIndex===castWave && !state.awaitingWave){
        this.recoverUntil(state.time,buffAt,action.actor);
        state.time=buffAt;
        advanceBattles(state,state.time);
        dispatchBattleEvent(state,actor.index,{kind:'radiance',skill:action.skillId,action:actionKind,cast:state.actions+1});
      }
    }
    if (!tick && (this.pendingAttacks||state.waveIndex!==castWave||state.awaitingWave)) {
      state.time = Math.max(state.time,start);
      this.flushAttacks(end,action.actor);
      if (state.killed) return {ok:true};
      // 起手前可以等到下一波；起手后的判定、延迟行和附伤只属于起手波次。
      if (state.waveIndex!==castWave||state.awaitingWave) {
        state.actions++;
        state.prevActor=action.actor;
        finishAfterWave();
        return {ok:true};
      }
      if (state.time > end) end = state.time;
    }
    this.recoverUntil(Math.max(start,state.time), end, action.actor);
    // 米蒂第0帧已启动；艾妮丝首次治疗随实际注入事件派发。
    if (!tick && energy && action.source === 'hero' && !follow && !fromStart && !bond) startPulse(energy, action.skillId, actionKind, end);
    advanceBattles(state, end);
    expireEnemies(state, end);
    const actCast = options.summonHit?.cast ?? options.petCycle?.cast ?? state.actions + 1;
    const summonWisdom=()=>{
      if(!wisdom)return;
      const prior=[...state.cycles.values()].filter(c=>c.kind==='智慧之灵' && c.action.actor===actor.index);
      if (prior.length>=2 && prior[0].kind==='智慧之灵') state.cycles.delete(prior[0].key);
      const cycle=wisdomCycle(heroParts[0],end,actCast,wisdom);
      if (cycle.kind==='智慧之灵') state.cycles.set(cycle.key,cycle);
    };
    if (boxing) forms.enhancedEcho=false;
    if (hero==='101007' && actionKind==='星携技' && native==='10100721') forms.enhancedEcho=true;
    // 221 帧授权，按起手检查，四秒边界不含终点。
    if(hero==='108002' && grade>=4 && native==='10800213' && nativeClock) forms.waterCharge=start+Math.round(221*1000/60)+4000;
    if(water)forms.waterCharge=undefined;
    if (fire) forms.secondFire=false;
    if (charged&&!fullRelease) forms.charged=0;
    if(hero==='108003'&&grade>=4&&actionKind==='星决技')forms.fastHeavy=true;
    if(hero==='104001'&&firstPart.nativeSkillId==='10400110')forms.fastHeavy=false;
    if (hero==='107002' && grade>=2) {
      // 星决第102帧切换到播放器1；两套重击均在第1帧清除该切换。拾取不消耗。
      if (firstPart.nativeSkillId==='10700213') forms.fastHeavy=true;
      if (firstPart.nativeSkillId==='10700210') forms.fastHeavy=false;
    }
    if (actionKind === '星携技') state.carryAt = end;
    if (action.source === 'pet') forms.previous = undefined;
    if (!tick) state.follows.set(actor.index, forms);
    const updateCoffin=()=>{
      const current = state.cycles.get(actor.index);
      if (current?.kind==='木棺周期' && current.stage < 3 && (summon || actionKind === '星携技' || parts.some(p => p.component.nativeSkillId === '10101404'))) {
        current.stage = Math.min(3,current.stage + (actionKind === '星决技' ? 2 : 1));
        dispatchBattleEvent(state,actor.index,{ kind:'coffinUpgrade',skill:action.skillId,cast:actCast });
      } else if (!current && summon && summon.component.coffinCycles) {
        state.cycles.set(actor.index,{kind:'木棺周期',action:summon,groups:summon.component.coffinCycles,timed:!!coffin,round:0,next:end+summonBehavior.coffinIntervalMs,
          stage:actionKind === '星决技' || (actor.grade ?? 0) >= 4 ? 2 : 1,shocks:summon.component.coffinWave ? 1 : 0});
        dispatchBattleEvent(state,actor.index,{ kind:'coffinSummon',skill:action.skillId,cast:actCast });
      }
    };
    const upgradeAt=schedule?.owner==='10101404'&&'baseFrame' in schedule?start+Math.round((Number(schedule.baseFrame)+28)*1000/60):undefined;
    if (!tick && !coffin && upgradeAt===undefined && actor.heroId==='101014' && action.source==='hero') updateCoffin();
    let partyEnergy = !tick && action.source === 'pet' && state.abyssIds.has('1010007') ? 5 : 0;
    if (actionKind === '重击' && state.abyssIds.has('1020004') && state.carryAt !== undefined
      && start - state.carryAt <= 3000 && start >= (state.giftReadyAt ?? 0)) {
      partyEnergy += 10;
      state.giftReadyAt = start + 30000;
    }
    if (partyEnergy) for (const pool of state.energy.values()) pool.hero = Math.min(pool.heroMax, pool.hero + partyEnergy);
    let hitSeq = options.summonHit?.hit??1;
    const snapshotCache = new Map<string, ActorSnapshot>();
    let cachedPanel=action.panel,cachedMods=action.selfMods;
    const snapshotFor = (kind: string, enemy: EnemyState, segment = action, harmony?:string): ActorSnapshot => {
      if(state.custom?.branches.length)return evaluateActorSnapshot(state,this.actorMap,action.actor,segment,end,segment.source!=='pet',enemy,
        options.active??state.prevActor,harmony,this.collectRows);
      // 同一施放可含不同面板或个人加成的段。相同命中标签和时点不足以证明输入相同。
      if(segment.panel!==cachedPanel||segment.selfMods!==cachedMods){
        snapshotCache.clear();
        cachedPanel=segment.panel;
        cachedMods=segment.selfMods;
      }
      const rev = [...state.battles.values()].map(battle => battle.revision).join(',');
      // 战斗程序在层数改变和到期时递增 revision。展示行还需要精确的剩余时长，仍按每个时点取快照。
      const key = `${enemy.instance}|${enemy.broken}|${enemy.enraged}|${action.actor}|${segment.source}|${kind}|${harmony??''}|${this.collectRows?end:0}|${state.buffRevision}|${rev}|${state.custom?.battle.revision??0}`;
      let snapshot = snapshotCache.get(key);
      if (!snapshot || !this.collectRows && end>=snapshot.validUntil) {
        snapshot = evaluateActorSnapshot(state, this.actorMap, action.actor, segment, end, segment.source !== 'pet', enemy,options.active??state.prevActor,harmony,this.collectRows);
        snapshotCache.set(key, snapshot);
      }
      return snapshot;
    };

    // 施放事件先于本次命中：队友/自身「施放后」增益会作用于后续伤害，并开始计时。
    const carryTarget = carry ?? parts.find(part => part.component.carryPhase)?.component.carryPhase;
    const selectTargets = (part: RotationSegment) => jointTarget ? [jointTarget] : options.burst
      ? waveAlive(state,state.waveIndex).filter(e=>options.burst!.targets.includes(e.instance)) : options.petCycle
      ? waveAlive(state,state.waveIndex).filter(e=>options.petCycle!.targets.includes(e.instance))
      : waveAlive(state, state.waveIndex).slice(0, Math.max(1, part.targets));
    const castTargets = selectTargets(parts[0]);
    const instances = (targets: readonly EnemyState[]) => targets.map(enemy => enemy.instance);
    const signal=(kind:Event['kind'],targets=castTargets)=>dispatchBattleEvent(state,actor.index,{kind,skill:action.skillId,action:actionKind,cast:actCast,enemies:instances(targets)});
    if (will) {
      dispatchBattleEvent(state,will.owner,{kind:'will',skill:'10200161',cast:actCast,enemies:instances(castTargets)});
      state.will=undefined;
    }
    const grantWill=()=>{state.will={owner:actor.index,until:grade>=1?Infinity:end+24000};};
    const willFrame=schedule?.owner==='10200113'&&!schedule.player?243:clock?.will;
    if (hero==='102001' && ['星鸣技','星决技'].includes(actionKind)&&willFrame===undefined)grantWill();
    if (shield) {
      forms.shield=grade>=1?Infinity:end+24000;
      dispatchBattleEvent(state,actor.index,{kind:'shield',action:'卡塔露护盾',skill:action.skillId,cast:actCast,target:'main'});
      if(clock?.effect===undefined)changeEcho(state,actor,end,'shield');
    }
    if (handover && (forms.shield??0)>end) {
      const defense=actor.buffs?.stats.formulaBase?.[3]??actor.buffs?.stats.totals[3]??actor.panel[3];
      if (defense) applyTimedBuff(state,{id:`shield:${actor.index}`,owner:actor.index,scope:'leader',name:'卡塔露 · 护盾交接',
        attributes:{2001:defenseAmount(defense,grade>=6?4000:2000)},durationMs:24000},end);
    }
    if (boxing) signal('enhancedEcho');
    if(openingEcho&&schedule?.owner==='19900343')changeEcho(state,actor,end,openingEcho);
    if (hero==='199001' && firstPart.block==='19900101:2' || hero==='199003' && firstPart.block==='19900301:charge:3') signal('fullCharge');
    if (hero && (actionKind==='追击'||isChase(firstPart))) signal('chase');
    const courage=(skill:boolean)=>{
      forms.courage=end+8000;
      if(skill)forms.skillUntil=forms.courage;
      signal('courage');
    };
    if (hero==='109002' && (actionKind==='星鸣技'||actionKind==='星决技'&&grantFrame===undefined)) courage(true);
    if(hero==='101008'&&actionKind==='星决技'&&schedule?.owner!=='10100813')forms.balanceUntil=end+15000;
    const mapleField=()=>{
      if(!field)return;
      scanMaple(state,actor.index,actor.index,end);
      state.cycles.set(actor.index,{kind:'法阵周期',fieldStart:end,action:fieldPart??heroParts[0],groups:[[{...field,hits:1}]],
        round:0,next:end+1000+(fieldPart?.delayMs??0),stage:1,shocks:0});
      signal('mapleField');
    };
    const mapleAttack=()=>{
      if (grade>=2) {
        const attack=actor.buffs?.stats.formulaBase?.[1]??actor.buffs?.stats.totals[1]??actor.panel[1];
        if (attack) applyTimedBuff(state,{id:`maple:${actor.index}`,owner:actor.index,scope:'leader',name:'枫糖 · 喵喵连击',
          attributes:{2001:mapleAttackBonus(attack)},durationMs:24000,detail:'按枫糖常驻攻击力的8%提高当前主控攻击力。'},end);
      }
    };
    if (hero==='199008'&&!mapleUlt&&mapleGrant===undefined) {
      if (['星决技','重击','极限反击','完美招架'].includes(actionKind)) mapleAttack();
      if(field)mapleField();
      if(firstPart.key==='19900812:cast'&&!mapleFirst)signal('mapleAttack');
      if (firstPart.castGroup==='19900812:follow') signal('comboFollow');
      else if (activeCombo && !mapleFirst && ['星鸣技','星决技'].includes(actionKind)) signal('comboCast');
      else if (['星决技','重击','极限反击','完美招架'].includes(actionKind)) signal('combo');
    }
    if (!tick) dispatchBattleEvent(state, action.actor, {
      kind: 'cast', action: actionKind, skill: action.skillId, cast: actCast, inventory: { ...state.marks }, enemies: instances(castTargets),
      ...(carryTarget ? { target: carryTarget } : {}),
    },action.source==='pet'?'pet':'main',options.incoming);
    if (!tick) runTriggersForActor(state, this.actorMap, action.actor, end, { on: 'cast', action: actionKind, skillId: action.skillId }, castTargets);
    const grantIgnite=()=>{
      forms.ignite=end+15000;
      signal('ignite');
      if(energy)restore(energy,3);
    };
    const applySkillEffect=()=>{
      if(timedIgnite){grantIgnite();return;}
      if(shield){changeEcho(state,actor,end,'shield');return;}
      if(fullRelease)forms.charged=0;
      if(hero==='108003'&&(isEcho||actionKind==='星决技'))forms.charged=end+24000;
      signal('skillEffect');
    };
    const expirePermission=()=>{
      forms.fastHeavy=false;
      dispatchBattleEvent(state,actor.index,{kind:'skillEffect',skill:'10800301',cast:actCast,target:'许可'});
    };
    if(fullRelease)dispatchBattleEvent(state,actor.index,{kind:'chargeRelease',skill:action.skillId,action:actionKind,cast:actCast,target:'满蓄',enemies:instances(castTargets)});
    if(clock?.effect===undefined&&(boxing||hero==='108003'&&(isEcho||actionKind==='星决技')||hero==='107003'&&actionKind==='星决技'||
      actionKind==='星携技'&&(hero==='102001'||hero==='199003')))applySkillEffect();
    if (ignite) grantIgnite();
    if (split?.owner==='10300213' && forms.ruby) {
      const paid=planned.filter(p=>!p.skipped&&p.part.component.mark);
      if(paid.length) {
        // 303/304 帧检查实付层数；无限弹药起点按检查时刻估算。
        forms.ruby.unlimitedEnd=endsAt((start+Math.round((grade>=2?304:303)*1000/60))/1000,forms.ruby.unlimited);
        if(grade>=1)forms.ruby.seventhUntil=endsAt((start+Math.round((paid.some(p=>p.part.component.element==='火')?300:173)*1000/60))/1000,15);
      }
    }
    const healing = action.source === 'hero' && planned.some(item => !item.skipped && healingCast(action.skillId, actionKind, item.part.component));
    if (healing && energy && energySoul?.id === '1901150' && triggerReady(state, actor.index, energySoul.id, 6, end)) {
      restore(energy, energySoul.amount);
    }
    const immediate=clock?.heals ? 0 : immediateHeals(action.skillId,actionKind);
    if (!tick && immediate && periodic[action.skillId]?.immediate) {
      for (const pool of state.energy.values()) restore(pool,periodic[action.skillId].energy??0);
    }
    // 旧轴也可能携带整页的 heals。蝶生之种只由实际拾取派发，不能在普攻或重击时先治疗。
    const fallbackHeal=action.source==='hero' && action.heals && !periodic[action.skillId]?.heal && !['10700201','10700213','10700222','10800101','11200201','11200212'].includes(action.skillId);
    for (let i=0;i<(immediate || Number(!!fallbackHeal));i++) {
      dispatchBattleEvent(state, action.actor, {
        kind: 'heal', action: actionKind, skill: action.skillId, cast: actCast, target: 'main',
      });
    }
    if (!tick && action.source === 'pet') {
      if (petCrit) applyTimedBuff(state, { id:`petCrit:${actor.index}`, owner:actor.index, scope:'pet',
        name:'木印记 · 暴击伤害提高', attributes:{8:petCrit}, durationMs:16000 }, end);
      if (pet) {
        if(pet.skill!=='50093201'&&pet.skill!=='50093301'&&(!petFrames?.bursts || !petBuffAt))for (const buff of techniqueWindows(actor.index,pet,action.panel)) applyTimedBuff(state,buff,end);
      }
      dispatchBattleEvent(state, action.actor, { kind: 'petCast', skill: action.skillId, cast: actCast,enemies:instances(castTargets) });
      runTriggersForActor(state, this.actorMap, action.actor, end, { on: 'petCast', action: '奇波特技', skillId: action.skillId }, castTargets);
      if(support && energy && (petHealFrames[native]||petShieldFrames[native]!==undefined)) {
        const heals=petHealFrames[native]?.map(frameMs)??[];
        const shield=petShieldFrames[native]===undefined?undefined:frameMs(petShieldFrames[native]);
        energy.petPulse={skill:native,since:start,cast:actCast,heals,shield};
        // recoverUntil 只计开区间之后的节点；同帧首检先于本次支援行的快照。
        if(heals[0]===end-start)customEvent(state,actor.index,{kind:'heal',skill:native,action:'奇波特技',cast:actCast,target:'main'},'pet');
        if(shield===end-start)dispatchBattleEvent(state,actor.index,{kind:'shield',skill:native,action:'奇波特技',cast:actCast,target:'main'});
      }
      if (petBuffAt===undefined && petEventFrames[action.skillId]?.buff && action.skillId!=='50005601')
        runTriggersForActor(state,this.actorMap,actor.index,end,{on:'petEffect',skillId:action.skillId},castTargets);
    }

    const roll = pet && techniqueRoll(pet,history,start,castMarks,false,end);
    const onPetHit=pet?.traits.some(t=>t.id==='5101204'||t.id==='5101515'||schedule&&contactDots.has(t.id));
    let stopKey:symbol|undefined;
    const nebula=pet?.traits.some(t=>t.id==='5101604');
    const bleed=roll&&schedule?.player===0&&timing?.fps===60?bleedTiming[schedule.owner]:undefined;
    const bleedAt=bleed?start+frameMs(bleed.frame):undefined;
    let sym: SymphoriaState | undefined;
    if (isSymphoriaHero(actor.heroId)) {
      sym = state.symphoria.get(action.actor);
      if (!sym) { sym = createSymphoriaState(); state.symphoria.set(action.actor, sym); }
      if (sym.wind && end >= sym.windEnd) {
        sym.wind = false; sym.whispers = 0; sym.bloom = 0; sym.windEnd = 0;
      }
    }
    const advantageBonus = state.abyssIds.has('1101001') || state.abyssIds.has('1101101') ? 0.15 : undefined;
    let totalDealt = 0;
    let actionHit = false;
    const applyHitCooldown = () => {
      if (actionHit) return;
      actionHit = true;
      if (action.hitCooldownMs !== undefined && action.hitCooldownMs !== action.cooldownMs) setCooldown(action.hitCooldownMs);
    };
    const recovered = new Map<number, number>();
    const earthCost=hero==='199003' && action.skillId==='19900313' && schedule?.paidAt!==undefined ?
      planned.find(p=>!p.skipped && p.part.component.mark)?.part.consume.地??0:0;
    const contact = action.source === 'hero' && actor.heroId && energy ? contactRecovery(actor.heroId, energy) : undefined;
    const uncertain = contact ? new Set<string>() : undefined;
    const keen=state.abyssIds.has('1010005') && action.source==='hero';
    const stats:StatsResult|undefined=actor.buffs?.stats ?? (keen ? {raw:actor.panel,totals:actor.panel,whiteTotals:actor.panel,
      axisSources:[],bundles:[],equipment:[],sets:[],effects:[],affixLevels:{},selfMods:actor.selfMods} : undefined);
    const criticalSources=stats?.axisSources?.filter(s=>criticalRules[s.id])??[];
    const lastDirect = schedule ? planned[schedule.last]
      : [...planned].reverse().find(p=>!p.skipped && !p.part.component.secondary && !p.part.component.castOnly);
    let finalContact:PlannedPart|undefined;
    if(!tick&&state.custom?.listens.has('lastHit')) {
      const direct=({skipped,part}:PlannedPart)=>{
        const d=part.component;
        return !skipped&&!d.castOnly&&!d.mark&&!d.markParent&&!d.secondary&&!isSummonHit(d)&&
          !(part.source==='pet'&&techniqueTiming(part.skillId,d));
      };
      // 施放顺序和实际命中顺序可能不同；消费包、额外收割、周期登记不属于直接攻击。
      finalContact=schedule?[...schedule.events].reverse().map(e=>planned[e.index]).find(direct):[...planned].reverse().find(direct);
    }
    const ailments = (enemy:EnemyState)=>targetTags(state.pets.values(),enemy.instance,end,enemy.bleedUntil,enemy.shockUntil,curseMass(enemy.curses,end));
    let petContacts=0;
    let sixth=false;
    let parentTargets:EnemyState[]=[];
    const resonate=(skill:string|undefined,element:string,amount:number,targets:EnemyState[],fromPet=false)=>{
      if(!amount||!targets.length)return;
      if(element==='风'&&energy)(fromPet?restorePet:restore)(energy,windRecovery(amount));
      const freeze=element==='冰'?freezeDurationMs(skill,amount):0;
      if(freeze)for(const enemy of targets)if(enemy.alive)enemy.freezeUntil=end+freeze;
      const personal=personalResonance(element,amount);
      if(personal) {
        const scope=fromPet?'pet':'self';
        applyTimedBuff(state,{id:`resonance:${scope}:${actor.index}:${element}`,scope,owner:actor.index,name:personal.name,
          detail:personal.detail,attributes:{[personal.attr]:personal.bp},attributeKind:personal.kind,durationMs:15000,stackMode:'refresh'},end);
      }
      if(element==='地')for(const enemy of targets)if(enemy.alive)applyTimedBuff(state,{
        id:'earthResonance',owner:actor.index,name:earthResonance.name,scope:'enemy',maxStacks:earthResonance.max,stackMode:'independent',
        stagger:{percent:earthResonance.percent},durationMs:earthResonance.seconds*1000,
        detail:'按每枚使目标受到的架势伤害提高 0.2% 估算，最多保留五次付款，各持续 15 秒。'},end,enemy.debuffs,amount);
      const count=residuePayment(skill,element,amount)||waterPayment(skill,element,amount);
      if(count>0)for(const enemy of targets)if(enemy.alive)applyTimedBuff(state,resonanceBuff(actor.index,element),end,enemy.debuffs,count);
    };
    const seeds=hero==='107002' ? createFormRule(hero,grade,planned.map(item=>item.part),undefined,forms) : undefined;
    // 星鸣的默认风印由直接攻击框注入，不随较早的母弹到账。手填其他收支仍在原行。
    if (seeds && schedule?.owner==='10700212' && planned[0].part.produce.风===1 &&
      !planned[1].part.produce.风 && !planned[1].part.consume.风 && schedule.events.some(e=>e.index===1 && !e.hit && e.at===Math.round(windTiming.misa*1000/timing.fps))) {
      const [shot,contact]=planned;
      shot.part={...shot.part,produce:{...shot.part.produce,风:0}};
      contact.part={...contact.part,produce:{...contact.part.produce,风:1}};
    }
    const settleMarks=(item:PlannedPart,part:RotationSegment,partKind:string,targets:EnemyState[])=>{
      const skill=part.skillId||action.skillId;
      state.marks={...item.marksAfter};
      if (Object.keys(part.produce).length) state.lastMark=lastReceipt(state.lastMark,transact(item.marksBefore,part.consume,part.produce,MARK_CAP).gained);
      for (const [element,amount] of Object.entries(part.consume)) {
        if (amount<=0) continue;
        if (part.source==='hero' && pursuitActions(actor.heroId??'')?.includes(skill)) {
          for (const enemy of targets) if (enemy.alive && enemy.canBreak) applyTimedBuff(state,{
            id:'pursuit',name:'趁胜追击',scope:'enemy',owner:actor.index,maxStacks:6,mods:{breakNonOverload:10},
          },end,enemy.debuffs,amount);
        }
        dispatchBattleEvent(state,action.actor,{kind:'spend',element,count:amount,action:actionKind,skill,cast:actCast,inventory:state.marks,enemies:instances(targets)},part.source==='pet'?'pet':'main');
        runTriggersForActor(state,this.actorMap,action.actor,end,{on:'spend',action:actionKind,skillId:skill,element},targets);
        if(part.source==='hero'&&part.component.mark)resonate(part.component.mark.skillId,element,Math.min(amount,item.marksBefore[element]??0),targets);
      }
      for (const [element,amount] of Object.entries(part.produce)) {
        if (amount<=0) continue;
        const gained=(item.marksAfter[element]??0)-(item.marksBefore[element]??0)+(part.consume[element]??0);
        if (gained<=0) continue;
        for (const member of this.input.actors) if (member.petResources?.perMark) restorePet(state.energy.get(member.index)!,gained*member.petResources.perMark);
        // 后台召唤物产印记时，按实际在场者判断获得条件；奇波不代携带者触发个人回能。
        const recipient=options.active??action.actor;
        const gainSoul=this.actorMap.get(recipient)?.buffs?.energySoul;
        if (gainSoul?.id==='1901020' && part.source==='hero') restore(state.energy.get(recipient)!,gainSoul.amount);
        dispatchBattleEvent(state,recipient,{kind:'gain',element,count:gained,action:actionKind,skill,cast:actCast,inventory:state.marks,enemies:instances(targets)});
        runTriggersForActor(state,this.actorMap,action.actor,end,{on:'gain',action:actionKind,skillId:skill,element,amount:gained},targets);
      }
      dispatchBattleEvent(state,action.actor,{kind:'inventory',action:partKind,skill,cast:actCast,inventory:state.marks});
    };
    const beforeReceipt=earlyMark!==undefined?state.marks:undefined;
    if (beforeReceipt) {
      const item=planned[0];
      item.marksBefore=beforeReceipt;
      item.marksAfter=transact(beforeReceipt,item.part.consume,item.part.produce,MARK_CAP).after;
      settleMarks(item,item.part,actionKind,castTargets);
    }
    const applyFire=(item:PlannedPart,phase:'spend'|'gain'|'arm'|'fast')=>{
      if(phase==='fast'){forms.fastHeavy=true;return;}
      const fire=item.signal!;
      const count=settleFire(forms,phase,fire);
      if(phase==='spend'&&fire.spent)dispatchBattleEvent(state,action.actor,{kind:'hellfire',target:'spent',count:fire.spent,cast:actCast,skill:item.part.skillId});
      if(count)dispatchBattleEvent(state,action.actor,{kind:'hellfire',target:'gained',count,cast:actCast,skill:item.part.skillId});
    };
    const resolvePart=(item:PlannedPart,partIndex:number,onlyHit?:number):void=>{
      let part = item.part;
      // 手填等待会使逐帧编排回退到整行。逐枚超限仍须在每一击之后扣一枚、挂一份残响。
      const darkEach=part.component.mark?.perMark&&part.component.element==='暗'&&
        residuePayment(part.component.mark.skillId,'暗',part.consume.暗)===part.component.hits;
      if(darkEach&&onlyHit===undefined&&!item.skipped&&part.component.hits>1){
        for(let i=0;i<part.component.hits&&!state.killed;i++)resolvePart(item,partIndex,i);
        return;
      }
      if (sym?.wind && sym.windEnd<=end) {
        sym.wind=false; sym.whispers=0; sym.bloom=0; sym.windEnd=0;
      }
      const firstInPart=!onlyHit;
      if(hero==='101008'&&part.component.chargedVariant&&(state.marks.地>=2||state.marks.光>=2))part={...part,component:part.component.chargedVariant};
      if(hero==='109002'&&part.component.heldVariant&&(state.marks.水>=2||state.marks.光>=2)) {
        const d=part.component;
        part={...part,component:(forms.skillUntil??0)>end&&d.chargedVariant?d.chargedVariant:d.heldVariant!};
      }
      const deposit=deposits?.get(partIndex)?.get(onlyHit??0);
      if(deposit)part={...part,produce:{...firstInPart&&part.produce,[deposit]:1},consume:firstInPart?part.consume:{}};
      const payPet=petPayment && !petPayment.execute && petPayment.index===partIndex && petPayment.hit===onlyHit;
      const gainSecond=splitMark && !part.component.mark && end-start===Math.round((splitMark==='地'?31:73)*1000/60);
      const perMark=(darkEach||bond||schedule?.owner==='11200113'||schedule?.owner==='11200141'&&schedule.player===3) && part.component.mark && onlyHit!==undefined;
      if(perMark) part={...part,consume:{[part.component.element]:1}};
      if(payPet)part={...part,consume:{...part.consume,...petCost},produce:firstInPart?part.produce:{}};
      if(gainSecond)part={...part,produce:{...firstInPart&&part.produce,[splitMark]:1},consume:firstInPart?part.consume:{}};
      const gainEarth=earthHit && earthHit.index===partIndex && earthHit.hit===onlyHit;
      const grove=part.component.nativeElementId && part.component.nativeElementId===vineElement(schedule?.owner);
      const gainWood=grove && onlyHit===1 && part.produce.木;
      if (gainEarth) part={...part,consume:{},produce:{地:1}};
      else if (gainWood) part={...part,consume:{},produce:{木:gainWood}};
      else if (grove && firstInPart && part.produce.木) part={...part,produce:{...part.produce,木:0}};
      // 预检只授权本次施放可用的费用。按实时库存重新结算已获授权的收支，保留段间到账并逐次判断溢出。
      // 星临者在星鸣首击、星决末击或离场才复制，段间木棺可能改变最近到账属性。
      const d=part.component;
      if (firstInPart && !item.skipped && hero==='199001' && (d.nativeElementId===199001013 || d.nativeElementId===199001130 || d.key==='19900122:cast')
        && !Object.values(part.produce).some(Boolean)) {
        const copy=copiedMark(state.lastMark,state.marks);
        if (copy) part={...part,produce:{[copy]:1}};
        else state.lastMark=undefined;
      }
      item.marksBefore = state.marks;
      const settled=beforeReceipt && item===planned[0];
      item.marksAfter = settled || item.skipped || (!firstInPart && !deposit && !gainEarth && !gainWood && !gainSecond && !perMark && !payPet) ? state.marks : transact(state.marks, part.consume, part.produce, MARK_CAP).after;
      if (item.skipped) {
        this.recordSkipped(part, actor, end, item.skipped, item.marksBefore, carry);
        return;
      }
      const blooming=item.derived==='绽放';
      if (!blooming && sym && part.source === 'hero' && isSymphoriaBloomComponent(part.component)) {
        this.recordSkipped(part, actor, end, '需在风息期间用重击累计 4 层绽放后自动触发', item.marksBefore, carry);
        return;
      }
      const petStrike = joint && part.source === 'pet';
      const jointRoll = petStrike && actor.petCombat ? techniqueRoll(actor.petCombat,history,start,castMarks,true,end) : undefined;
      const partKind = blooming ? '绽放' : joint ? actionKind : part.component.mark || part.component.markParent ? '印记' : part.component.secondary ? part.component.category : actionKind;
      const partSkillId = part.skillId || action.skillId;
      if (pet && !tick) {
        const cycle=timedTechnique(part,end,instances(selectTargets(part)),actCast,this.input.data.skills[partSkillId]);
        if (cycle) {
          state.cycles.set(cycle.key,cycle);
          // 只延后命中。手填收支留在施放时，后续每轮不重新扣能、付印或派发施放事件。
          if (partIndex && !Object.keys(part.consume).length && !Object.keys(part.produce).length) return;
          part={...part,component:{...part.component,name:`${part.component.name}（施放）`,castOnly:true,hits:0,ratio:0}};
        }
      }
      const contacts = contactEvents(partSkillId, part.component, partKind);
      const stageSignal=item.signal;
      if(!schedule&&stageSignal?.kind==='hellfire'&&firstInPart){
        if(stageSignal.spent)applyFire(item,'spend');
        if(stageSignal.beforeContact)applyFire(item,'gain');
      }
      if (firstInPart && stageSignal?.afterHit===0 && !bond) signal(stageSignal.kind);
      if (firstInPart && contacts?.enhancedBasic) signal('enhancedBasic');
      if (hero==='109002' && (part.component.basicStage===6||part.component.nativeElementId===109002326) && !sixth && grantFrame===undefined) { courage(false); sixth=true; }
      const hits = part.component.castOnly ? 0 : Math.max(1, part.component.hits);
      const wingStart=hero==='111001' && (actionKind==='追击'||grade>=1&&(actionKind==='星鸣技'||actionKind==='星决技'));
      const igniteCast = firstInPart && !blooming && !tick && !mapleUlt && mapleGrant===undefined && part.source === 'hero' && !isSummonHit(part.component)
        && rememberAction(forms, actor, part, actionKind, mapleFirst?start+17:wingStart||schedule?.owner==='10100812'?start:buffAt??end, item === planned[0]&&!timedIgnite&&!ignite);
      if (igniteCast) signal('ignite');
      const hitCount = item.burn ? 1 : Math.max(1, hits);
      const combo=!blooming && (tick==='法阵周期' || hero && !part.component.secondary) && hits && part.component.type==='normal' && !isSummonHit(part.component)
        ? this.input.actors.find(member=>member.heroId==='199008' && (member.index===actor.index || (member.grade??0)>=1)
          && (state.follows.get(member.index)?.combo??0)>end) : undefined;
      const inherited=combo && combo.index!==actor.index;
      const comboHit:DamageComponent|undefined=combo && (inherited ? {key:'19900801:inherited',name:'枫糖 · 喵喵连击',label:'继承连击',
        type:'true',basis:'ATK',category:'附加伤害',ratio:3,hits:1,element:'无',secondary:true,canCrit:false,sourceText:'按主控本体命中追加真伤估算。'} : part.component.combo?.hit);
      const baseHit = { ...part.component, hits: 1 };
      if(baseHit.nativeElementId===112001261 || baseHit.nativeElementId===112001265) {
        const paid=planned.find(p=>!p.skipped&&p.part.component.mark)?.part.component.hits??0;
        baseHit.nativeElementId=paid>=(baseHit.nativeElementId===112001261?1:2)?112001261:112001265;
      } else if(paidElements.size && baseHit.nativeElementId && paidVariants[baseHit.nativeElementId]) {
        baseHit.nativeElementId=paidVariants[baseHit.nativeElementId];
      }
      for (let hitIndex = onlyHit ?? 0; hitIndex < (onlyHit===undefined ? hitCount : onlyHit+1); hitIndex++) {
        const native=part.component.nativeHits?.[hitIndex];
        const single=native ? {...baseHit,nativeElementId:native[1],ratio:native[2],nativeHits:undefined,hitFrames:[native[0]]}
          : baseHit.finalElement && hitIndex+1===hitCount ? finalHit(baseHit) : lumiHit(baseHit,hitIndex,state.marks.风??0);
        if(native && part.source==='hero') {
          if(!hitIndex && baseHit.launchHit) {
            single.nativeSkillId=baseHit.launchHit.skill;
            single.formula=baseHit.launchHit.formula;
          }
          single.recovery=baseHit.hitRecovery?.[native[1]]??single.recovery;
          if(native[1]===112001180||native[1]===112001169)single.nativeSkillId='11200110';
          if(native[1]===107003125 && !hitIndex && paidElements.size)single.nativeElementId=107003423;
          if(native[1]===112001196 && hitIndex-11<(planned.find(p=>!p.skipped&&p.part.component.mark)?.part.component.hits??0))single.nativeElementId=112001270;
        }
        const weak=single.nativeElementId ? this.input.data.weakBreak[single.nativeElementId]??0 : 0;
        const recovery=single.recovery??(single.nativeElementId?this.input.data.recovery?.[single.nativeElementId]:undefined);
        let bloomReady=false;
        if (jointTarget && !jointTarget.alive) break;
        const selected = item.markedOnly || item.parentOnly
          ? parentTargets.filter(e=>e.alive) : selectTargets(part);
        const targets = item.markedOnly ? selected.filter(e=>(e.fireworkUntil??0)>end) : selected;
        if (!targets.length) break;
        if (!blooming && !part.component.secondary) parentTargets=targets;
        const scope=hitScope(single,partKind);
        const source = part.component===single&&part.kind===scope?part:{...part,component:single,kind:scope};
        const el=primaryElement(single.element);
        const harmony=state.abyssIds.has('2030003') && part.source==='hero' && partKind==='普攻' && single.category==='普攻' &&
          single.type==='normal' && !single.secondary && !isSummonHit(single) && (el==='风'||el==='火') && state.marks[el]>0 ? el : undefined;
        const snapshot = snapshotFor(scope, targets[0], source,harmony);
        // 一个命中事件只抽一次暴击触发，所有受击目标共享结果。每击结束后保存，允许木棺插入和搜索分叉。
        let branches:ReturnType<ReturnType<typeof criticalBranches>['split']>|undefined;
        const shared=state.custom?.branches.length?state.custom:undefined;
        const chances=shared?new Map<BattleHandle,number>():undefined;
        if (!shared && stats && (keen || criticalSources.length) && part.source==='hero' && !single.castOnly) {
          const bonus=keen ? options.active!==undefined && options.active!==actor.index ? {...abyssCritical,inactive:true} : abyssCritical : undefined;
          const distribution=criticalBranches(stats,criticalSources,false,state.critical.get(actor.index),bonus);
          distribution.advanceTime(end/1000);
          branches=distribution.split({component:single,probability:1,snapshot:{panel:snapshot.panel,mods:snapshot.mods,
            bonuses:snapshot.bonuses,modifiers:[],allElement:0,overloadDamage:0}});
          state.critical.set(actor.index,distribution.save());
        }
        let hitDamage = 0;
        let hitAny = false;
        const brokenTargets:string[]=[];
        const alreadyBroken:string[]=[];
        let killedAny = false;
        let hoofChance=0;
        const calculations: NonNullable<RotationRow['calculations']> = [];
        // 在派发本击事件前保存每个目标的分支；稍后结算真伤时仍检查原目标是否存活。
        type ParentRoll={panel:ActorSnapshot['panel'];mods:TeamMods;probability:number;labels:string[]};
        const comboTargets=comboHit ? new Map<EnemyState,{parent:ActorSnapshot;rolls?:ParentRoll[]}>() : undefined;
        for (const enemy of targets) {
          if (!enemy.alive) continue;
          if (single.castOnly) continue;
          hitAny = true;
          if (hero==='101003' && actionKind==='星鸣技' && single.nativeSkillId==='10100312') enemy.fireworkUntil=end+10000;
          const target = damageTarget(enemy,single.element,advantageBonus);
          if (target.broken) alreadyBroken.push(enemy.instance);
          const current = enemy === targets[0] ? snapshot : snapshotFor(scope, enemy, source,harmony);
          const rolls=comboTargets && (shared||branches) ? [] as ParentRoll[] : undefined;
          comboTargets?.set(enemy,{parent:current,rolls});
          const mods = current.mods;
          const petRoll=petStrike?jointRoll:roll;
          const tags=petRoll?.usesTags?ailments(enemy):undefined;
          const strike = petRoll?.strike(enemy.instance,single,current.panel,target,mods,part.heroLevel,tags,petContacts,true,end);
          // 同一击共享暴击概率和装备叠层，但按每个敌人自己的破架势条件重算面板。
          let panel = strike?.panel ?? current.panel;
          let explained = current;
          const outcomes = (shared && criticalPanels(shared,enemy.instance).flatMap(({branch,states,probability},index)=>{
            const snap=evaluateActorSnapshot(state,this.actorMap,action.actor,source,end,part.source!=='pet',enemy,
              options.active??state.prevActor,harmony,this.collectRows&&!index,branch);
            const labels=shared.critical.flatMap(effect=>{
              const stacks=branch.stacks(effect.id,shared.scoped.has(effect.id)?enemy.instance:undefined);
              return stacks&&receives(effect,action.actor,options.active??state.prevActor??action.actor,part.source!=='pet',enemy)?[`${effect.name} · ${stacks}层`]:[];
            });
            for(const {owner,bonus,id} of shared.gear)if(owner===action.actor&&part.source==='hero'&&branch.stacks(id))
              labels.push(`${bonus.source.label} · ${branch.stacks(id)}层`);
            rolls?.push({panel:snap.panel,mods:snap.mods,probability,labels});
            const rolled=petRoll?.strike(enemy.instance,single,snap.panel,target,snap.mods,part.heroLevel,tags,petContacts,false,end);
            if(!index) {panel=rolled?.panel??snap.panel;explained=snap;}
            const values=rolled?.outcomes??[{probability:1,labels:[],result:computeDamage(single,snap.panel,part.heroLevel,target,snap.mods)}];
            if(enemy===targets[0]) {
              const chance=values.reduce((sum,v)=>sum+v.probability*v.result.critRate,0);
              for(const member of states)chances!.set(member,chance);
            }
            return values.map(v=>({...v,labels:[...labels,...v.labels],probability:v.probability*probability}));
          })) ?? strike?.outcomes ?? branches?.map((branch,index)=>{
            const extra=branch.snapshot.bonuses.slice(snapshot.bonuses.length);
            const branchPanel=current===snapshot ? branch.snapshot.panel : extra.length ? applyBonuses(stats!,[...current.bonuses,...extra]) : current.panel;
            if (!index) panel=branchPanel;
            const labels=extra.map(b=>b.name);
            rolls?.push({panel:branchPanel,mods,probability:branch.probability,labels});
            return {probability:branch.probability,labels,result:computeDamage(single,branchPanel,part.heroLevel,target,mods)};
          });
          // 搜索只取同一公式的数值，避免每一击都拼接完整的算式。逐击取整、暴击及奇波分支不变。
          const result = outcomes?.[0].result ?? (this.collectRows ? computeDamage(single,panel,part.heroLevel,target,mods) : undefined);
          const scalar=result ? undefined : damageScalars(single,panel,part.heroLevel,target,mods);
          if (hoof && part.source==='pet' && !single.secondary && enemy===targets[0])
            hoofChance=outcomes?.reduce((n,o)=>n+o.probability*o.result.critRate,0)??result?.critRate??scalar!.critChance;
          const expected = outcomes ? outcomes.reduce((n,o)=>n+o.probability*o.result.expected,0) : result?.expected??scalar!.settled;
          const damage = Number.isFinite(expected) ? Math.max(0, roundExpectation(expected)) : 0;
          const actual = Math.min(damage, Math.max(0, Math.round(enemy.hp)));
          if (this.collectRows) {
            const detail = explained.explanation;
            if (!shared && strike && detail && strike.outcomes.length===1) {
              const attributes = Object.fromEntries(Object.entries(panel).map(([id,value])=>[id,value-(current.panel[id]??0)]).filter(([,n])=>n));
              const name = strike.outcomes[0].labels.join('、') || (petStrike?'奇波合击与因子':'奇波特技与因子');
              const sources=[...detail.sources];
              for (const kind of ['allElement','overloadDamage'] as const) {
                const value=(strike.mods[kind]??0)-(mods[kind]??0);
                if (value) sources.push({label:name,kind,value});
              }
              explained={...current,explanation:{sources,stats:{...detail.stats,bundles:[...detail.stats.bundles,{name,attributes,white:false}]}}};
            }
            calculations.push(withExplanation({
              wave: state.waveIndex, enemyName: enemy.name, expected: damage, actual, panel, result:result!,
              ...(targets.length>1 ? {buffs:current.buffs} : {}),
              ...(outcomes && (outcomes.length>1 || (shared||branches) && outcomes[0].labels.length) ? {outcomes} : {}),
              rageReduction: single.type === 'true' ? undefined : enemy.rageReduction,rageCustom:enemy.rageCustom,
            },this.input.attributes,explained.explanation));
          }
          if (item.burn) {
            const interval=markEffects.burn.interval;
            state.dots.push({instance:enemy.instance,part,next:end+interval,interval,tick:0,ticks:hits,fullExpected:damage*hits,settled:0,refreshedAt:0,
              calculation:calculations[calculations.length-1],buffs:this.collectRows?current.buffs:undefined});
            continue;
          }
          enemy.hp = Math.max(0, enemy.hp - damage);
          hitDamage += actual;
          if (enemy.hp <= 0) { enemy.alive = false; killedAny = true; }
          if (enemy.alive && enemy.canBreak && !enemy.broken && enemy.toughness > 0) {
            // 奇波开场特性和因子在 strike 中加入；资源结算使用含特性的期望面板，不取首个暴击分支。
            const breakPanel=strike?.panel??current.panel;
            // 同帧按消费包先检查地印、再替换首击估算。独立附伤不继承星决标签。
            const earthBoost=earthCost && end>=start+schedule!.paidAt! && end<start+schedule!.paidAt!+2000 && hitTags(single).includes(303) ? earthCost*0.2 : 0;
            const reduce=hitToughness(weak,breakPanel,current.stagger,single.element,enemy,part.heroLevel,earthBoost);
            const oneBreak=!!single.nativeElementId && this.oneBreak.has(single.nativeElementId);
            const outcome=applyWeaknessChange(enemy, reduce, end, joint ? 0 : this.input.data.joint?.timerMs ?? 0, oneBreak);
            if (this.collectRows && (joint||outcome.instant)) {
              const calc=calculations[calculations.length-1];
              calc.jointBreak=outcome.before-outcome.after;
              if(outcome.instant) calc.forcedBreak=true;
            }
            if (outcome.broken) brokenTargets.push(enemy.instance);
          }
          if (enemy.alive) syncEnemyBars(enemy,end,this.input.effects);
        }
        if (item.burn) continue;
        if (hitAny) {
          if(shared&&chances)triggerCritical(shared,{kind:'critical',owner:action.actor,controlled:(options.active??state.prevActor??action.actor)===action.actor,
            actor:part.source==='pet'?'pet':isSummonHit(single)?'summon':single.secondary?'secondary':'main',
            element:primaryElement(single.element),damageType:single.type,action:partKind==='特技'?'奇波特技':partKind,skill:single.category,inventory:state.marks,enemies:instances(targets),time:end/1000},chances);
          if (seeds) {
            const id=part.component.nativeElementId;
            if (schedule && (id===107002082 || id===107002253)) {
              const flower=id===107002082,frame=part.component.hitFrames?.[hitIndex];
              if (frame!==undefined && (flower?windTiming.flowers:windTiming.seeds).includes(frame))
                spawnSeeds(forms.seeds!,flower?'蝶生之种':'灵木之种',1,true,end);
            } else if (!hitIndex) {
              // 星决生成早于首击；两者之间没有可插入的拾取操作，按生成帧登记寿命。
              const at=schedule?.owner==='10700213' ? start+Math.round(windTiming.ultSpawn*1000/timing.fps) : end;
              seeds.before({parent:partIndex,time:at/1000,row:part},state.marks);
            }
          }
          applyHitCooldown();
          if (hitIndex===(jessieReleaseIndex(part.component,112001190)??0) && part.source === 'hero' && actor.heroId && !isSummonHit(part.component)) {
            const first = hitSeq === 1;
            const trigger = echoTrigger(actor.heroId, actorGrade, part.component, actionKind, first,
              false, !!part.consume[part.component.element]);
            if (trigger&&trigger!==openingEcho) changeEcho(state, actor, end, trigger);
          }
          totalDealt += hitDamage;
          const el = single.nativeElementId;
          // 同一施放按真实经过的间隔去重，不跨施放共享定时器。
          if (energy && !isSummonHit(part.component) && recovery &&
            (el === undefined || !recovery[2] || end >= (recovered.get(el) ?? 0))) {
            if (el !== undefined && recovery[2] > 0) recovered.set(el, end + recovery[2]);
            if (recovery[0] > 0) {
              const rolePanel = part.source === 'hero' ? snapshot.panel : actor.panel;
              restore(energy, hitRecoveryBp(recovery[0],rolePanel)/10000);
            }
            if (recovery[1] > 0) {
              const speed = (actor.petResources?.speed ?? 0) + ((energy.petBoostUntil ?? 0) > end ? actor.petResources?.afterCast ?? 0 : 0);
              restorePet(energy,recovery[1] / 10000 * (1 + speed / 100));
            }
          }
          const hitSkillId = part.skillId || action.skillId;
          if (contact && energy && part.source === 'hero' && !joint) {
            const ignitePaid = !hitIndex && single.mark?.skillId === '10800101' && part.consume.火 && forms.previous?.owner === '10800105';
            if (ignitePaid) {forms.ignite = end + 15000;signal('ignite',targets);}
            const ignite = ignitePaid || (igniteCast && !hitIndex);
            contact({ row: { component: single, before: state.marks, time: end / 1000, ...(ignite ? { signal: { kind: 'ignite' as const } } : {}) },
              hit: options.summonHit ? {index:options.summonHit.hit-1,total:options.summonHit.total} : { index: hitIndex, total: hits }, skill: hitSkillId, action: actionKind, grade: actorGrade,
              start: hitSeq === 1, cast: actCast, line: hitSeq, summon: isSummonHit(single), timed: true, uncertain: uncertain!,
              // 投枪的两项奖励均由 changeEcho 处理，毕业搭配的独立能量账本仍使用 contactRecovery。
              ready: (id, seconds) => id!=='summer' && triggerReady(state, actor.index, id, seconds, end),
              record: (_, __, amount) => restore(energy, amount),
              party: (_, __, amount) => { for (const member of state.energy.values()) restore(member, amount); },
            });
          }
          const hitElement = primaryElement(part.component.element);
          const thisHit = hitSeq++;
          if ((pet || petStrike) && !single.secondary) { history.contacts++; petContacts++; }
          if (hoofChance>0) {
            recordHoof(history,end,hoofChance);
            state.pets.set(actor.index,history);
            state.buffRevision++;
          }
          const enemies = instances(targets);
          const hitEvent = {
            kind: 'hit', action: partKind, skill: hitSkillId, cast: actCast, hit: thisHit, enemies,
            damageType: part.component.type, element: hitElement, inventory: { ...state.marks },
          } as const;
          // 自定义末击按施放最后一个直接伤害判定。天赋的专用终结组仍用各自的命中条件。
          if(item===finalContact&&hitIndex+1===hitCount)
            customEvent(state,action.actor,{...hitEvent,kind:'lastHit'},part.source==='pet'?'pet':'main');
          if (isSummonHit(single) || part.source==='pet' || single.secondary && !contacts?.finish) {
            const origin=part.source==='pet'?'pet':isSummonHit(single)?'summon':'secondary';
            state.battles.get(action.actor)?.dispatch({ ...hitEvent, actor:origin });
            customEvent(state,action.actor,hitEvent,origin);
            if(alreadyBroken.length)customEvent(state,action.actor,{...hitEvent,kind:'brokenHit',enemies:alreadyBroken},origin);
          }
          else {
            dispatchBattleEvent(state, action.actor, hitEvent);
            if (alreadyBroken.length) dispatchBattleEvent(state,action.actor,{...hitEvent,kind:'brokenHit',enemies:alreadyBroken});
            if (partKind==='重击' && single.type==='normal' && !single.secondary) {
              // 蓄电三箭共读命中时的库存，额外箭矢只有直击触发，不自行复制本体伤害。
              const arrows=charged && hitIndex===0 && single.nativeElementId===108003126 ? 3 : 1;
              for(let i=0;i<arrows;i++) dispatchBattleEvent(state,action.actor,{...hitEvent,kind:'heavyContact',hit:i?hitSeq++:thisHit});
            }
            if ((lightHeavy || heavyChain(hero??'')?.stage(firstPart)) && thisHit===1) dispatchBattleEvent(state,action.actor,{...hitEvent,kind:'derivedHeavy'});
            if (contacts?.fourthBasic) signal('fourthBasic',targets);
            if(hero==='104001'&&(single.basicStage===5||single.nativeElementId===104001168||single.nativeElementId===104001095&&hitIndex<2))forms.fastHeavy=true;
            if (contacts?.enhancedHeavy) signal('enhancedHeavy',targets);
            if (stageSignal?.afterHit===hitIndex+1) {
              signal(stageSignal.kind,targets);
              if (stageSignal.kind==='bond') {
                if(energy)startPulse(energy,'10101061','星决技',end);
                if(forms.bond)forms.bond.until=endsAt(end/1000,10);
              }
            }
            if(contactBond&&forms.bond&&!forms.bond.bonded){
              const link=forms.bond;
              link.charge=Math.min(100,link.charge+bondPerHit(grade,actionKind==='重击'));
              if(link.charge===100){
                link.bonded=true;link.until=endsAt(end/1000,10);
                signal('bond',targets);
                if(energy)startPulse(energy,'10101061','星决技',end);
                if(!planned.some(p=>p.part.produce.风)){
                  item.windHit=hitIndex+1;
                  part={...part,consume:hitIndex?{}:part.consume,produce:{...!hitIndex&&part.produce,风:2}};
                  item.marksBefore=state.marks;
                  item.marksAfter=transact(state.marks,part.consume,part.produce,MARK_CAP).after;
                }
              }
            }
            if (hitIndex+1===hitCount && hero==='108003' && single.nativeElementId===108003126) {
              signal(charged?'chargedArrow':'arrow',targets);
              if (charged && grade>=1 && energy) restore(energy,6);
            }
            if (thisHit===1 && hero==='109001' && grantFrame===undefined && buffAt===undefined && ['追击','极限反击'].includes(actionKind)) {forms.radiance=end+8000;signal('radiance',targets);}
            if (single.type==='normal' && healsAfterHit(part.component,hitIndex+1)) dispatchBattleEvent(state,action.actor,{...hitEvent,kind:'heal',target:'main'});
            if (contacts?.finish && hitIndex===(contacts.finishIndex??hitCount-1)&&!fullRelease) {
              const full=contacts.finish==='chargeRelease'&&single.nativeElementId===108003126;
              dispatchBattleEvent(state,action.actor,{...hitEvent,kind:contacts.finish,action:contacts.enhancedBasic?'强化普攻':partKind,...(full?{target:'满蓄'}:{})});
              if(full){
                expirePermission();
                if(charged)signal('skillEffect');
              }
            }
          }
          if (contacts?.thorns===hitIndex+1) dispatchBattleEvent(state, action.actor, { kind: 'thorns', target: 'hit', skill: partSkillId, cast: actCast, enemies });
          if (contacts?.shadow === 'each' || (contacts?.shadow === 'first' && thisHit === 1)) {
            state.battles.get(action.actor)?.dispatch({kind:'soulShadow',actor:'summon',skill:hitSkillId,cast:actCast,hit:thisHit,enemies});
            customEvent(state,action.actor,{...hitEvent,kind:'soulShadow'},'summon');
          }
          runTriggersForActor(state, this.actorMap, action.actor, end, {
            on: 'hit', source:part.source,action: partKind, skillId: hitSkillId, element: hitElement, damageType: part.component.type, petStage:part.component.petStage,
            directOnly: !blooming && !single.secondary && !isSummonHit(single),
            lastDirect:item===lastDirect && hitIndex+1===hitCount,firstGroupEnd:partIndex===0 && hitIndex+1===hitCount,firstContact:thisHit===1,
            firstRound:options.petCycle?.round===1,contact:petContacts,
            stageEnd: part.component.petStage !== undefined && hitIndex+1 === hitCount && planned[partIndex+1]?.part.component.petStage !== part.component.petStage,
          }, targets);
          if(!schedule && !tick && partSkillId==='50005601' && partIndex===0 && hitIndex+1===hitCount)
            runTriggersForActor(state,this.actorMap,actor.index,end,{on:'petEffect',skillId:partSkillId},targets);
          const origin=part.source==='pet'?'pet':isSummonHit(single)?'summon':'main';
          if (brokenTargets.length) {
            dispatchBattleEvent(state, action.actor, {
              kind: 'break', action: partKind, skill: hitSkillId, cast: actCast, hit: thisHit,
              element: hitElement, damageType: part.component.type,enemies:brokenTargets,
            },origin);
            dispatchBattleEvent(state, action.actor, { kind: 'broken', skill: hitSkillId, cast: actCast,enemies:brokenTargets });
          }
          if (killedAny) dispatchBattleEvent(state, action.actor, { kind: 'kill', skill: hitSkillId, cast: actCast, hit: thisHit },origin);
          if (killedAny && origin==='pet') runTriggersForActor(state,this.actorMap,actor.index,end,{on:'petKill'});
          if (electric && part.component.discharge===electric && hitIndex+1===hitCount) {
            // 正文只确定持续两秒。每轮均分时刻，三球同时放电，重复施放可并存；不带到下一波。
            const start=end+(writtenBall?.delayMs??0);
            const key=Symbol();
            state.cycles.set(key,{kind:'闪电球',key,start,wave:state.waveIndex,round:0,count:charged?3:1,
              next:start+Math.round(2000/electric.hits),action:{...(writtenBall??part),component:electric,componentKey:electric.key,
                kind:'闪电球',durationMs:0,chainMs:0,delayMs:0,cooldownMs:0,hitCooldownMs:undefined,energyCost:0,
                consume:{},produce:{},heals:false,requirePayment:false,parts:undefined}});
          }
          if (sym && part.source === 'hero') {
            if (!sym.wind && isSymphoriaWhisperHit(part.component.nativeElementId, actorGrade)) {
              sym.whispers += 1;
              if (sym.whispers >= 10) {
                sym.wind = true;
                sym.windEnd = end + SYMPHORIA_WIND_MS;
                sym.bloom = 0;
                // 只在真实第十击到账。单行多击和逐帧回放共用同一次结算，不能在预检时预发。
                if(!item.part.produce.风){
                  item.windHit=hitIndex+1;
                  part={...part,consume:hitIndex?{}:part.consume,produce:{...!hitIndex&&part.produce,风:1}};
                  if(hitIndex)item.marksBefore=state.marks;
                  item.marksAfter=transact(item.marksBefore,part.consume,part.produce,MARK_CAP).after;
                }
                dispatchBattleEvent(state, action.actor, { kind: 'wind', skill: action.skillId, cast: actCast });
                runTriggersForActor(state, this.actorMap, action.actor, end, { on: 'wind', skillId: action.skillId });
              }
            }
            if (sym.wind && isSymphoriaHeavyHit(part.component.nativeElementId)) {
              sym.bloom += 1;
              if (sym.bloom >= 4) {
                sym.bloom -= 4;
                bloomReady = true;
              }
            }
          }
        }
        const gainHit = deposit || gainEarth || gainWood || gainSecond || perMark || payPet ? hitIndex+1 : item.windHit ?? 1;
        if(stageSignal?.kind==='hellfire'){
          if(!hitIndex&&hitAny&&!stageSignal.beforeContact)applyFire(item,'gain');
          if(!schedule&&!hitIndex&&stageSignal.armRefill)applyFire(item,'arm');
        }else if(stageSignal&&stageSignal.afterHit===undefined&&hitIndex+1===hitCount)signal(stageSignal.kind,targets);
        if (!blooming && !settled && hitIndex+1===gainHit) settleMarks(item,part,partKind,targets);
        // 只有已授权实付的奇波才有该超限附伤，跟随附伤实际目标，不提前作用于同帧收割。
        if(item.parentOnly&&part.source==='pet'&&part.component.type==='overload'&&petExtras.includes(item.part))
          resonate(partSkillId,part.component.element,1,targets,true);
        const control=part.component.petSpend;
        if(!hitIndex&&part.source==='pet'&&control&&part.consume[control.element]===control.count){
          if(control.kind==='shock')targets[0].shockUntil=end+9500;
          if(control.kind==='bind')for(const target of targets)target.bindUntil=end+({50014701:1000,50014801:1500,50014901:3000} as Record<string,number>)[partSkillId];
        }
        if (this.collectRows && (hitAny || hitCount === 1)) {
          state.rows.push({
            index: state.rows.length, segmentId: part.id, actor: part.actor, actorName: actor.name,
            skillId: part.skillId, skillTitle: part.skillTitle, componentName: single===baseHit.heldVariant?single.name:part.component.name,
            derived: petStrike ? '奇波合击' : item.derived,
            element: part.component.element, type: part.component.type, category: part.component.category,
            startMs: blooming ? end : start, endMs: end, timeMs: end,
            durationMs: blooming ? 0 : joint || schedule || water ? actionMs : part.durationMs || action.durationMs, chainMs:blooming ? 0 : chainMs,
            delayMs: item === planned[0] ? action.delayMs : part.delayMs, targetCount: targets.length, damage: hitDamage,
            ...(options.burst?{hit:options.burst.round,hitTotal:options.burst.frames.length}:options.summonHit && options.summonHit.total>1 ? {hit:options.summonHit.hit,hitTotal:options.summonHit.total}
              : options.petCycle ? {hit:(options.petCycle.round-1)*hitCount+hitIndex+1,hitTotal:options.petCycle.rounds*hitCount}
              : options.discharge ? {hit:(options.discharge.round-1)*hitCount+hitIndex+1,hitTotal:options.discharge.action.component.hits*hitCount}
              : hitCount > 1 ? { hit: hitIndex + 1, hitTotal: hitCount } : {}),
            enemies: this.snapshots(end),
            buffs: snapshot.buffs,
            marks: { ...(hitIndex + 1 < gainHit ? item.marksBefore : item.marksAfter) },
            marksBefore: { ...(settled && !hitIndex ? beforeReceipt : hitIndex < gainHit ? item.marksBefore : item.marksAfter) }, ...(carry ? { carry } : {}),
            skillStates: skillStatesSnapshot(state, this.input.actors, end),
            energy: energySnapshot(state), calculations,
          });
        }
        if(hitAny&&!single.secondary){
          const hits=jointTarget&&jointRoll?.direct.get(jointTarget.instance);
          if(hits&&jointTarget&&actor.petCombat&&(actor.petCombat.traits.some(t=>t.id==='5101604')||actor.petCombat.factors.some(f=>f.id==='533824'))){
            state.pets.set(actor.index,history);
            const stop:JointStop={kind:'奇波合击结束',key:Symbol(),next:schedule?Math.max(end,start+part.durationMs):end,
              action:part,target:jointTarget.instance,hits,start,marks:castMarks};
            if(stop.next===end)this.jointStop(stop,actor.index);
            else state.cycles.set(stopKey=stop.key,stop);
          }
          if(onPetHit)resolvePetExtras(part,partKind,'contact');
          else if(jointRoll&&actor.petCombat?.traits.some(t=>t.id==='5101204'||contactDots.has(t.id))){
            // 仅奇波本人命中的一击。事件 2/25 没有特技标签条件，按共用伤害事件估算。
            state.pets.set(actor.index,history);
            resolvePetExtras(part,partKind,'contact',jointRoll);
          }
        }
        if (bloomReady && !blooming && part.component.bloom) {
          // 复用逐击流程，保留同次施放的回能间隔与触发次数，不能重新支付、叠重击或派生连击。
          const bloom=part.component.bloom;
          resolvePart({part:{...part,component:bloom,componentKey:bloom.key,kind:'绽放',skillId:'10700101',
            consume:{},produce:{},delayMs:0},derived:'绽放',marksBefore:state.marks,marksAfter:state.marks},partIndex);
        }
        if (combo && comboHit && comboTargets) {
          const extra=(component:DamageComponent,owner:RotationActorBuild,derived:string)=>{
            const single={...component,hits:1};
            const calculations:NonNullable<RotationRow['calculations']>=[];
            let damage=0, count=0;
            let buffs:RotationBuffSnapshot[]=[];
            for (const [enemy,{parent,rolls}] of comboTargets) {
              if (!enemy.alive) continue;
              const snap=owner.index===actor.index ? parent : evaluateActorSnapshot(state,this.actorMap,owner.index,
                {...part,actor:owner.index,panel:owner.panel,selfMods:owner.selfMods,kind:'附加伤害'},end,true,enemy,actor.index);
              const target=damageTarget(enemy,single.element,advantageBonus);
              const inheritedRolls=derived!=='连击爆炸'&&rolls?.length ? rolls : undefined;
              const outcomes=inheritedRolls?.map(({probability,labels,panel,mods})=>({probability,labels,
                result:computeDamage(single,panel,owner.level,target,mods)}));
              const panel=inheritedRolls?.[0].panel??snap.panel;
              const result=outcomes?.[0].result??computeDamage(single,panel,owner.level,target,snap.mods);
              const expected=Math.max(0,roundExpectation(outcomes?.reduce((sum,o)=>sum+o.result.expected*o.probability,0)??result.expected));
              const actual=Math.min(expected,enemy.hp);
              damage+=actual;
              enemy.hp-=actual;
              if (this.collectRows) {
                calculations.push(withExplanation({wave:state.waveIndex,enemyName:enemy.name,expected,actual,panel,result,outcomes},
                  this.input.attributes,snap.explanation));
                if (!count) buffs=snap.buffs;
              }
              count++;
              if (enemy.hp<=0) {
                enemy.alive=false;
                dispatchBattleEvent(state,owner.index,{kind:'kill',skill:'19900801',cast:actCast});
              } else {
                const weak=single.nativeElementId ? this.input.data.weakBreak[single.nativeElementId]??0 : 0;
                const oneBreak=!!single.nativeElementId && this.oneBreak.has(single.nativeElementId);
                if (enemy.toughness>0 && (weak>0 || oneBreak) && enemy.canBreak && !enemy.broken) {
                  const reduction=weak>0?hitToughness(weak,snap.panel,snap.stagger,single.element,enemy,owner.level):0;
                  if (applyWeaknessChange(enemy,reduction,end,this.input.data.joint?.timerMs??0,oneBreak).broken) {
                    dispatchBattleEvent(state,owner.index,{kind:'break',skill:'19900801',cast:actCast,enemies:[enemy.instance]});
                  }
                }
                syncEnemyBars(enemy,end,this.input.effects);
              }
            }
            if (!count) return false;
            totalDealt+=damage;
            if (this.collectRows) state.rows.push({index:state.rows.length,segmentId:part.id,actor:owner.index,actorName:owner.name,
              skillId:'19900801',skillTitle:'喵喵连击',componentName:single.name,derived,element:single.element,type:single.type,category:single.category,
              startMs:end,endMs:end,timeMs:end,durationMs:0,chainMs:0,delayMs:0,targetCount:count,damage,enemies:this.snapshots(end),buffs,
              marks:{...state.marks},marksBefore:{...state.marks},skillStates:skillStatesSnapshot(state,this.input.actors,end),energy:energySnapshot(state),calculations});
            return true;
          };
          const burst=state.follows.get(combo.index)?.comboBurst;
          if (extra(comboHit,actor,inherited?'继承连击':'喵喵连击') && burst && triggerReady(state,combo.index,'mapleBurst',10,end)) {
            const frames=contactFrames['19900842']?.[burst.nativeElementId!]?.frames;
            if(frames?.length===burst.hits&&this.input.data.skills['19900842']?.fps===60){
              const key=Symbol(),component={...burst,hits:1};
              const attack:RotationSegment={...part,actor:combo.index,panel:combo.panel,heroLevel:combo.level,selfMods:combo.selfMods,
                component,componentKey:component.key,kind:'附加伤害',skillTitle:'喵喵连击',skillId:'19900801',parts:undefined,delayMs:0,
                durationMs:0,chainMs:0,energyCost:0,cooldownMs:0,hitCooldownMs:undefined,consume:{},produce:{},requirePayment:false,heals:false,beforeAction:undefined};
              state.cycles.set(key,{kind:'连击爆炸',key,start:end,next:end+Math.round(frames[0]*1000/60),round:0,frames,
                targets:instances([...comboTargets.keys()].filter(e=>e.alive)),action:attack});
            }else for (let i=0;i<burst.hits;i++) if (!extra(burst,combo,'连击爆炸')) break;
          }
        }
      }
      // 雾气只在第一轮直接命中时施加一次中毒，额外伤害不会重复刷新三十跳。
      const mistStart=options.petCycle?.round===1 && partSkillId==='50060201' && part.component.petStage===0;
      if (roll && !petFrames?.execute && item===lastDirect && (onlyHit===undefined || onlyHit+1===hitCount) && (!options.petCycle || mistStart)) {
        if(!onPetHit&&!nebula)resolvePetExtras(part,partKind,bleed?'traits':'all');
        else if(!bleed&&petAilmentIds.has(partSkillId))resolvePetExtras(part,partKind,'application');
      }
    };
    const resolvePetExtras=(part:RotationSegment,partKind:string,phase:ExtraPhase='all',sourceRoll=roll)=>{
      if(sourceRoll) {
        const partSkillId=part.skillId;
        // 收割和暗印记由同一终结框注入，不能让先前命中过的其他敌人也承受收割。
        const harvest=petFrames?.execute;
        let paymentBefore:Record<string,number>|undefined;
        if(harvest && petCost && parentTargets.some(e=>e.alive)) {
          const cost={...part,consume:petCost,produce:{}};
          paymentBefore=state.marks;
          settleMarks({part:cost,marksBefore:paymentBefore,marksAfter:transact(paymentBefore,petCost,{},MARK_CAP).after},cost,partKind,parentTargets);
        }
        const interval=pet?.traits.some(t=>t.id==='5101604')?5000:
          phase==='contact'&&part.component.element==='木'&&actor.petCombat?.traits.some(t=>t.id==='5101515')?500:0;
        const chance=interval===5000?nebulaChance:randomAbove(8500);
        // 附伤只结算实际命中的目标，不转移给旁边的敌人，也不回流到命中、产印或回能。
        for (const enemy of waveAlive(state,state.waveIndex)) {
          if (!sourceRoll.direct.has(enemy.instance)||(phase==='application'||phase==='contact')&&!parentTargets.includes(enemy)) continue;
          const snap=snapshotFor(partKind,enemy,part);
          const mods=snap.mods;
          const lost=harvest && !parentTargets.includes(enemy)?0:enemy.maxHp-enemy.hp;
          const extras=sourceRoll.extras(enemy.instance,snap.panel,el=>damageTarget(enemy,el,advantageBonus),mods,part.heroLevel,lost,sourceRoll.usesTags?ailments(enemy):undefined,phase,end);
          if(!extras.length)continue;
          // 每个伤害事件只有一个受击对象。群攻按受击顺序估算，前一目标成功后，
          // 同一来源的后续目标只能在尚未进入冷却的分支抽取。技能停止则只派发一次。
          const trial=interval?gateRoll(actor.index,end,interval,chance,history.procCooldowns):undefined;
          // 五跳和结束段是同一次触发，二者都按本击之前尚未生效的概率建时钟。
          const vacant=1-curseMass(enemy.curses,end);
          for (const {component,damage,outcomes,periodic,layerResults} of extras) {
            if (!enemy.alive) break;
            if (periodic) {
              this.periodicExtra({component,damage,outcomes,periodic,layerResults},part,enemy,snap,history,end,vacant,trial?.gate);
              continue;
            }
            const actual=Math.min(damage,Math.max(0,Math.round(enemy.hp)));
            enemy.hp-=actual;
            enemy.alive=enemy.hp>0;
            totalDealt+=actual;
            if (enemy.alive) syncEnemyBars(enemy,end,this.input.effects);
            else {
              dispatchBattleEvent(state,action.actor,{kind:'kill',skill:partSkillId,cast:actCast,hit:hitSeq++},'pet');
              runTriggersForActor(state,this.actorMap,actor.index,end,{on:'petKill'});
            }
            if (this.collectRows) state.rows.push({
              index:state.rows.length,segmentId:part.id,actor:part.actor,actorName:actor.name,skillId:partSkillId,skillTitle:part.skillTitle,
              componentName:component.name,element:component.element,type:component.type,category:component.category,derived:'奇波附伤',
              startMs:harvest?start:end,endMs:end,timeMs:end,durationMs:0,chainMs:0,delayMs:0,targetCount:1,damage:actual,enemies:this.snapshots(end),
              buffs:snap.buffs,marks:{...state.marks},marksBefore:{...paymentBefore??state.marks},
              skillStates:skillStatesSnapshot(state,this.input.actors,end),energy:energySnapshot(state),
              calculations:[{wave:state.waveIndex,enemyName:enemy.name,expected:damage,actual,panel:snap.panel,result:outcomes[0].result,
                ...(outcomes.length>1 || outcomes[0].probability!==1 ? {outcomes} : {})}],
            });
            paymentBefore=undefined;
          }
          if ((phase==='all'||phase==='application')&&inflictsBleed(partSkillId))enemy.bleedUntil=end+30000;
          if(trial)this.commitTrial(history,trial,[enemy.instance],end);
          if(interval===5000)break;
        }
      }
    };
    const pendingFacts=!tick && heroParts.some((p,i)=>i>0&&p.beforeAction)
      ? new Map(heroParts.slice(1).filter(p=>p.beforeAction).map(p=>[p.id,p.beforeAction!])) : undefined;
    if (schedule) {
      const wave=state.waveIndex;
      let cutoff=false;
      const advanceContact=(at:number)=>{
        if (at<=end) return true;
        state.time=end;
        const until=Math.min(at,this.maxMs);
        if (this.pendingAttacks) this.flushAttacks(until,action.actor);
        if (state.killed || state.waveIndex!==wave || state.awaitingWave || !state.valid) return false;
        this.recoverUntil(state.time,until,action.actor);
        advanceBattles(state,until);
        expireEnemies(state,until);
        state.time=end=until;
        if (at>this.maxMs) {
          // 限时内已命中的前缀仍可回放。截断后不得继续执行尾部付款、附伤或到期后的产印。
          if((totalDealt>0 || wisdom || support || mapleFirst || schedule.owner==='50082001') && !carry) {cutoff=true;return false;}
          state.valid=false;
          state.invalidReason=timeLimitReason(this.maxMs);
          return false;
        }
        return true;
      };
      let pendingSpawn=coffin ? start+coffin.spawn : upgradeAt;
      let pendingGrant=grantFrame===undefined?undefined:start+Math.round(grantFrame*1000/60);
      let balanceAt=schedule.owner==='10100813'?start+Math.round(193*1000/60):undefined;
      // 264 帧为嵌套状态，271 帧直接注入；以可确认的直接注入为结缘起点。
      let pendingBond=bond ? start+Math.round(271*1000/60) : undefined;
      const applyBond=()=>{
        signal('bond');
        if (energy) startPulse(energy,'10101061','星决技',end);
        if (forms.bond) forms.bond.until=endsAt(end/1000,10);
        pendingBond=undefined;
      };
      let pendingBuff=petBuffAt;
      const mapleEvents=mapleUlt?[116,131,139,141]:mapleFirst?[1,54]:mapleSecond?[53]:mapleGrant?[mapleGrant]:[];
      const advanceMaple=(through:number)=>{
        while(mapleEvents.length&&mapleEvents[0]<=through){
          const frame=mapleEvents.shift()!;
          if(!advanceContact(start+Math.round(frame*1000/60)))return false;
          if(frame===1&&activeCombo)signal('comboCast');
          if(frame===54)signal('mapleAttack');
          if(frame===53)signal('mapleDamage');
          if(frame===116&&mapleGain){
            const part={...planned[0].part,consume:{},produce:{木:1}};
            settleMarks({part,marksBefore:state.marks,marksAfter:transact(state.marks,{},part.produce,MARK_CAP).after},part,actionKind,castTargets);
          }
          // 131 帧为发射；按法阵立即落地、满一秒后第一跳估算。
          if(frame===131)mapleField();
          if(frame===139||frame===mapleGrant){rememberAction(forms,actor,planned[0].part,actionKind,end,true);mapleAttack();signal('combo');}
          if(frame===141)signal('comboCast');
        }
        return true;
      };
      let pendingReceipt=receipt ? start+Math.round(receiptFrame*1000/timing.fps) : undefined;
      const applyPetEffect=()=>{
        runTriggersForActor(state,this.actorMap,actor.index,end,{on:'petEffect',skillId:action.skillId},castTargets);
        if(pet && petFrames?.bursts)for(const buff of techniqueWindows(actor.index,pet,action.panel,pet.skill==='50005504'))applyTimedBuff(state,buff,end);
        pendingBuff=undefined;
      };
      let effectAt=clock?.effect===undefined?undefined:start+frameMs(released+clock.effect);
      let permissionAt=fullRelease?start+frameMs(released+1):undefined;
      let willAt=willFrame===undefined?undefined:start+frameMs(willFrame);
      let gainIndex=1,healIndex=0;
      // 直接注入独立于命中；每枚产印按当时库存结算。中途换波、死亡或超时不预发后续效果。
      const advanceEffects=(through:number)=>{
        for(;;){
          const gainAt=directGain&&gainIndex<directGain.length?start+frameMs(released+Number(directGain[gainIndex])):Infinity;
          const healAt=clock?.heals && healIndex<clock.heals.length ? start+frameMs(clock.heals[healIndex]) : Infinity;
          const at=Math.min(gainAt,healAt,effectAt??Infinity,willAt??Infinity,permissionAt??Infinity);
          if(at>through)return true;
          if(!advanceContact(at))return false;
          if(at===healAt){
            dispatchBattleEvent(state,action.actor,{kind:'heal',action:actionKind,skill:action.skillId,cast:actCast,target:'main'});
            healIndex++;
          }
          if(at===gainAt&&directGain){
            const part={...planned[0].part,consume:{},produce:{[directGain[0]]:1}};
            settleMarks({part,marksBefore:state.marks,marksAfter:transact(state.marks,{},part.produce,MARK_CAP).after},part,actionKind,castTargets);
            gainIndex++;
          }
          if(at===permissionAt){expirePermission();permissionAt=undefined;}
          if(at===effectAt){applySkillEffect();effectAt=undefined;}
          if(at===willAt){grantWill();willAt=undefined;}
        }
      };
      for (const event of schedule.events) {
        while(fireEvents.length&&fireEvents[0].at<=event.at){
          const {at,item,phase}=fireEvents.shift()!;
          if(!advanceContact(start+at))break;
          applyFire(item,phase);
        }
        if(cutoff||state.killed||!state.valid||state.waveIndex!==wave||state.awaitingWave)break;
        if((clock||willAt!==undefined)&&!advanceEffects(start+event.at))break;
        if(mapleClock&&!advanceMaple(Math.round(event.at*.06)-1))break;
        if(balanceAt!==undefined&&balanceAt<=start+event.at){
          if(!advanceContact(balanceAt))break;
          forms.balanceUntil=end+15000;
          balanceAt=undefined;
        }
        if(pendingGrant!==undefined&&pendingGrant<=start+event.at){
          if(!advanceContact(pendingGrant))break;
          if(schedule.owner==='10900125'){forms.radiance=end+8000;signal('radiance');}
          else courage(schedule.owner==='10900213');
          pendingGrant=undefined;
        }
        if (pendingBond!==undefined && pendingBond<=start+event.at) {
          if (!advanceContact(pendingBond)) break;
          applyBond();
        }
        if(pendingBuff!==undefined && pendingReceipt!==undefined && pendingBuff<pendingReceipt && pendingBuff<=start+event.at) {
          if(!advanceContact(pendingBuff))break;
          applyPetEffect();
        }
        if (receipt && pendingReceipt!==undefined && pendingReceipt<=start+event.at) {
          if(!advanceContact(pendingReceipt)) break;
          const part={...planned[0].part,consume:{},produce:receipt};
          settleMarks({part,marksBefore:state.marks,marksAfter:transact(state.marks,{},receipt,MARK_CAP).after},part,actionKind,castTargets);
          pendingReceipt=undefined;
        }
        if (pendingSpawn!==undefined && pendingSpawn<=start+event.at) {
          if (!advanceContact(pendingSpawn)) break;
          updateCoffin();
          pendingSpawn=undefined;
        }
        if (pendingBuff!==undefined && pendingBuff<=start+event.at) {
          if (!advanceContact(pendingBuff)) break;
          applyPetEffect();
        }
        if (!advanceContact(start+event.at) || (jointTarget && !jointTarget.alive)) break;
        if(wisdom)summonWisdom();
        if(support){
          if(song?.energyPercent&&event.hit<song.ticks)restoreSong(this.input.actors,state.energy,song.energyPercent);
          const item=planned[event.index];
          if(!event.hit)resolvePart(item,event.index,0);
          else {
            const part={...item.part,consume:{},produce:{},component:{...item.part.component,name:`${action.skillTitle} · 演奏回能 ${event.hit+1}`}};
            resolvePart({...item,part,derived:'演奏回能'},event.index,0);
          }
        } else if (bond && planned[event.index].part.component.markParent) {
          const item=planned[event.index];
          const [component]=markExtras(action.skillId,'光',1);
          resolvePart({...item,part:{...item.part,component}},event.index,0);
        } else if('execute' in event && event.execute)resolvePetExtras(planned[event.index].part,actionKind);
        else resolvePart(planned[event.index],event.index,event.hit);
        if(bleedAt===end)resolvePetExtras(planned[event.index].part,actionKind,'application');
        if(mapleSecond&&waveAlive(state,wave).length&&!advanceMaple(Math.round(event.at*.06)))break;
        // 同一攻击框先命中，再按实付触发超限和附伤。其余直接判定继续沿原播放器推进。
        if (schedule.paidAt===event.at&&(!petPayment||petPayment===event)) {
          while (schedule.tail<planned.length && waveAlive(state,wave).length) {
            const index=schedule.tail++;
            resolvePart(planned[index],index);
          }
          if(petPayment===event)runTriggersForActor(state,this.actorMap,actor.index,end,{on:'petPaid',skillId:action.skillId});
        }
        if (!waveAlive(state,wave).length) break;
      }
      // 夜蝠独立的一帧判定晚于最后一次接触，沿用末击目标；不能跨时限或换波挂上。
      if(bleedAt!==undefined&&bleedAt>end&&bleedAt<=recoveryEnd&&lastDirect&&!cutoff&&!state.killed&&state.valid&&state.waveIndex===wave&&waveAlive(state,wave).length&&advanceContact(bleedAt))
        resolvePetExtras(lastDirect.part,actionKind,'application');
      if((willAt!==undefined||effectAt!==undefined)&&!cutoff&&!state.killed&&state.valid&&state.waveIndex===wave&&waveAlive(state,wave).length)advanceEffects(recoveryEnd);
      if(mapleClock&&!cutoff&&!state.killed&&state.valid&&state.waveIndex===wave&&waveAlive(state,wave).length)advanceMaple(Infinity);
      if(!mapleSecond&&firstPart.castGroup==='19900812:follow'&&!cutoff&&state.waveIndex===wave)signal('mapleDamage');
      if (pendingBond!==undefined && !cutoff && !state.killed && state.valid && state.waveIndex===wave && waveAlive(state,wave).length && advanceContact(pendingBond)) applyBond();
      // 击杀停在致命一击；换波空档与后摇重叠，剩余判定不转移到新一波。
      if (!cutoff && pendingSpawn!==undefined && !state.killed && state.valid && state.waveIndex===wave && waveAlive(state,wave).length && advanceContact(pendingSpawn)) updateCoffin();
      // 飞羽和砸地的增益晚于最后一个直接框。死亡、换波或提前截止均不能获得后续节点。
      if (!cutoff && pendingBuff!==undefined && pendingBuff<=recoveryEnd && !state.killed && state.valid && state.waveIndex===wave && waveAlive(state,wave).length && advanceContact(pendingBuff)) applyPetEffect();
      if (!cutoff && !state.killed && state.valid && state.waveIndex===wave && waveAlive(state,wave).length) {
        const windows=(hero || joint) && schedule.tail===planned.length && carry!=='leave' ? recoveryWindows(schedule,timing.fps) : [];
        const earliest=windows.length ? start+windows[0].start : recoveryEnd;
        if (advanceContact(earliest) && earliest<recoveryEnd) {
          state.recovery={start,end:recoveryEnd,actor:action.actor,row:rowStart,windows,stop:stopKey};
          recoveryEnd=earliest;
        }
      }
      if (cutoff || state.killed || !state.valid || state.waveIndex!==wave || state.awaitingWave) {
        state.totalDamage+=totalDealt;
        state.actions++;
        state.prevActor=action.actor;
        if(cutoff)this.finishWaveRecovery(recoveryEnd,action.actor);
        else finishAfterWave();
        return state.valid ? {ok:true} : {ok:false,stopped:true};
      }
    }
    for (const [partIndex, item] of planned.entries()) {
      if (schedule && partIndex<schedule.tail) continue;
      if (!waveAlive(state, state.waveIndex).length || (jointTarget && !jointTarget.alive)) break;
      // 同次施放只扣一次动作时间，后续行手填的等待仍在对应行前推进。
      if (partIndex && item.part.delayMs > 0) {
        state.time = end;
        end += item.part.delayMs;
        this.flushAttacks(end, action.actor);
        if (state.killed) {
          state.totalDamage += totalDealt;
          state.actions++;
          state.prevActor = action.actor;
          return { ok:true };
        }
        if(state.waveIndex!==castWave||state.awaitingWave){
          state.totalDamage+=totalDealt;
          state.actions++;
          state.prevActor=action.actor;
          this.finishWaveRecovery(end,action.actor);
          if(!state.awaitingWave)finishTechnique(end);
          return {ok:true};
        }
        end = Math.max(end, state.time);
        if (end > this.maxMs) {
          state.time = this.maxMs;
          state.totalDamage += totalDealt;
          state.valid = false;
          state.invalidReason = timeLimitReason(this.maxMs);
          return { ok: false, stopped: true };
        }
        this.recoverUntil(state.time, end, action.actor);
        advanceBattles(state, end);
        expireEnemies(state, end);
        if (sym?.wind && sym.windEnd <= end) { sym.wind = false; sym.whispers = sym.bloom = 0; }
      }
      const facts=pendingFacts?.get(item.part.id);
      if(facts) {
        pendingFacts!.delete(item.part.id);
        this.beforeRow(facts,actor.index,end);
        if(facts.shieldLost) forms.shield=0;
        snapshotCache.clear();
      }
      resolvePart(item,partIndex,options.petCycle?.shot);
    }
    if(!schedule&&firstPart.castGroup==='19900812:follow')signal('mapleDamage');
    if (spirit && summonAt===undefined) {
      const cycle=spiritCycle(heroParts[0],spirit,heroParts,end,this.input.data.skills);
      if (cycle) state.cycles.set(actor.index,cycle);
      else state.cycles.delete(actor.index);
    }
    const cleared=action.source==='pet'&&!tick&&schedule&&end<recoveryEnd&&!waveAlive(state,castWave).length;
    if (pet && !tick && !cleared) {
      if(!schedule && petExtras.length)runTriggersForActor(state,this.actorMap,actor.index,end,{on:'petPaid',skillId:pet.skill});
      if(!petFrames?.bursts || !petBuffAt)for (const buff of techniqueWindows(actor.index,pet,action.panel,true)) applyTimedBuff(state,buff,end);
      // 元素事件 6：有逐帧轨道时已经推进到完整动作末；手填时尊重末行等待。
      // 同帧按直击、付款、星云快照、后续增益排序。种子在动作末才挂载时，首跳排在增益之后。
      if(nebula&&lastDirect)resolvePetExtras(lastDirect.part,actionKind,'traits');
    }
    if(!cleared)finishTechnique(end);
    state.time = end;
    if (!tick) state.prevActor = action.actor;
    state.totalDamage += totalDealt;
    if (!tick) state.actions++;
    advanceWave(state, this.input.waves, end, this.input.effects, this.maxMs);
    this.recoverUntil(end, state.time);
    if (cleared)finishAfterWave();
    else if (schedule) this.finishWaveRecovery(recoveryEnd,action.actor);
    return { ok: true };
  }

  finish(): RotationSimulation {
    this.ensureStarted();
    this.settleRecovery();
    this.flushAttacks(this.maxMs);
    const state = this.state;
    expireEnemies(state, state.time);
    let valid = state.valid;
    let invalidReason = state.invalidReason;
    if (!state.killed && valid) {
      valid = false;
      invalidReason = state.time >= this.maxMs
        ? timeLimitReason(this.maxMs)
        : '输出轴已执行完，仍未击杀全部敌人';
    }
    return {
      rows: state.rows,
      completed: state.valid,
      ...(state.custom?.approximations?{criticalApproximations:state.custom.approximations}:{}),
      totalDamage: state.totalDamage,
      killTimeMs: state.killed ? state.killTimeMs : state.time,
      actions: state.actions,
      killed: state.killed,
      valid,
      invalidReason,
      waves: state.waves.length,
      finalEnemies: snapshotAll(state, state.time),
    };
  }
}

export function createRotationRunner(input: RotationSimulateInput): RotationRunner {
  return new RotationRunner(input);
}

export function simulateRotation(input: RotationSimulateInput): RotationSimulation {
  const totalEnemies = input.waves.reduce((n, wave) => n + wave.enemies.length, 0);
  const runner = createRotationRunner(input);
  const emptyReason = !input.segments.length ? '输出轴为空'
    : totalEnemies === 0 ? '没有敌人'
      : input.actors.length === 0 ? '没有可用角色' : '';
  if (emptyReason) {
    const base = runner.finish();
    return {
      ...emptyRotationState(),
      rows: [], finalEnemies: base.finalEnemies, waves: input.waves.length,
      killed: totalEnemies === 0, valid: input.segments.length > 0 && totalEnemies > 0,
      invalidReason: emptyReason,
    };
  }
  for (const segment of input.segments) {
    const outcome = runner.step(segment);
    if (outcome.stopped) break;
    if (runner.done) break;
    input.signal?.throwIfAborted();
  }
  return runner.finish();
}

export function remainingEnemyHp(enemies: RotationEnemySnapshot[]): number {
  return enemies.reduce((sum, enemy) => sum + Math.max(0, enemy.hp), 0);
}
