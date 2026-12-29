import type { DamageComponent } from '../logic/skills';
import type { DamageResult, TeamMods, TargetProfile } from '../logic/damage';
import type { StatsResult } from '../logic/stats';
import type { EffectProgram } from '../combat/rules/axisEffects';
import type { DamageExplain } from '../logic/damageExplain';
import type { LoadoutData } from '../logic/loadout';

export interface RotationTiming {
  fps: number;
  frames: number;
  seconds: number;
  players?: Record<number,number>;
}

export interface RotationRageStage {
  id: string;
  name: string;
  description: string;
  /** start = 敌人包固定特性在战斗开始时生效；bar = 一条血条耗尽后进入下一阶段 */
  trigger: 'start' | 'bar';
  /** 进入该阶段后当前所在的血条索引（从 0 开始）；start 阶段不填 */
  barIndex?: number;
  /** 该血条耗尽时剩余总生命比例（由解包血条权重计算） */
  thresholdRatio?: number;
  /** 观察到换血条时临时减伤，缺少具体数值时只标记触发。 */
  temporaryReduction?: boolean;
  /** 对应技能的狂暴注入。换血条时立即施放是模拟假设。 */
  rage?: {skill:string;durationMs:number;resistance:number;breakRate:number;breakFloor:number};
}

export interface RotationEnemyPhaseData {
  preBreakBp?: number;
  /** 同一敌人的全部包跟随多人开关，或仅列出的包跟随。 */
  dynamicPacks?: 'all' | number[];
  recovery?: {delayMs:number;rateBp:number;endMs:number};
  breakDurationMs?: number;
  /** kinsAtkPoint 和 WP_BREAK_TOUGH，均保留万分比原值。 */
  joint?: { points: number[]; toughnessRate: number };
  /** 解包 get_hpIndex 的血条权重；每项占最大生命的比例份额 */
  hpBars: number[];
  rageStages: RotationRageStage[];
}

export interface RotationData {
  schema: 1;
  source: { exportVersion: string; gameVersion?: string; sha256: string; sharedHash?: string; timingRows: number };
  skills: Record<string, RotationTiming>;
  weakBreak: Record<string, number>;
  oneBreak?: number[];
  dynamicToughness?: {multiplayer:number[];growthBp:number[]};
  /** 元素配置的 SP 回复：[角色 SP/10000, 奇波 SP/10000, 间隔毫秒]。 */
  recovery?: Record<string, [number, number, number]>;
  /** 奇波特技能量：key 为特技 skillId。 */
  petEnergy?: Record<string, { max: number; initial: number; cost: number; cooldownMs?: number }>;
  petTechniques?: Record<string, Array<{
    recovery?: readonly {energyPercent?:number;ticks:number}[];
    parts: Array<Pick<DamageComponent, 'basis' | 'element' | 'ratio' | 'hits' | 'nativeElementId' | 'nativeHits'> & { stage?: number }>;
    gain?: Record<string, number>;
    spend?: import('../combat/rules/petProgram').PetProgram['spend'];
  }>>;
  joint?: {
    timerMs: number;
    skills: Record<string, { elementId: number; element: string; ratios: number[]; cooldownMs: number; penetrationBp?:number }>;
    pets: Record<string, { skillId: string; techniqueId: string; title: string; techniqueTitle: string; percent: number; levels: number[] }>;
  };
  abyssBuffs: { id: string; name: string; text: string; effect?: RotationPresetEffect }[];
  buffGroups: { id: string; buffs: string[] }[];
  /** 敌人 ID → 解包多血条与狂暴阶段配置 */
  enemyPhases?: Record<string, RotationEnemyPhaseData>;
}

export type RotationEffectKind =
  | import('./customEffects').AttributeKind | 'resistanceReduction' | 'mitigationReduction'
  | 'damage' | 'allElement' | 'overloadDamage' | 'vulnerability' | 'vulnerabilityElement'
  | 'overloadElement' | 'defenseReduction' | 'flatDefenseReduction'
  | 'breakDamage' | 'breakNonOverload' | 'efficiency' | 'butterflyReduction' | 'abyss';

export interface RotationPresetEffect {
  kind: RotationEffectKind;
  element?: string;
  value: number;
}

export interface RotationCustomEffect {
  id: string;
  name: string;
  scope: 'team' | 'actor' | 'enemy' | 'leader' | 'heroes' | 'pets' | 'target';
  /** 缺省等同旧存档：开场已有指定层数。触发型从零开始，stacks 表示上限。 */
  trigger?: import('./customEffects').EffectTrigger;
  condition?: 'broken' | 'intact' | 'enraged' | 'boss';
  actor?: number;
  kind: RotationEffectKind;
  element?: string;
  value: number;
  durationMs: number;
  stacks: number;
  presetId?: string;
  /** 深渊增益原文或触发条件；保留完整说明，避免只剩一个倍率。 */
  description?: string;
}

export interface RotationEnemy {
  id: string;
  enemyId?: string;
  name: string;
  category: string;
  elements: string[];
  level: number;
  hp: number;
  maxHp: number;
  defense: number;
  elementResistance: number;
  resistance: number;
  toughness: number;
  toughnessMax: number;
  canBreak: boolean;
  broken: boolean;
  brokenUntil: number;
  breakDurationMs?: number;
  sceneModeId?: number;
  enemyPackId?: number;
  receivedRestraintBp?: number;
  /** 已知运行状态优先。普通存档未指定场景，按缺省单人键处理。 */
  dynamicToughnessEnabled?: boolean;
  /** 独立的特殊状态；跨过合击提示节点不会授予此标志。 */
  forceBreak?: boolean;
  breakBlocked?: boolean;
  /** 原生 lockBreakWeakPoint 标志：普通削韧保持当前架势。 */
  lockBreakWeakPoint?: boolean;
  enraged: boolean;
  /** 解包血条权重（多血条 Boss），默认 [1]。 */
  hpBars?: number[];
  /** 解包狂暴阶段触发配置。 */
  rageStages?: RotationRageStage[];
  /** 当前所在血条索引，0 表示第一条。 */
  barIndex?: number;
  /** 当前已进入的狂暴阶段 id/名称/说明（由模拟过程更新）。 */
  enrageStageId?: string;
  enrageName?: string;
  enrageDescription?: string;
}

export interface RotationWave {
  id: string;
  name: string;
  enemies: RotationEnemy[];
  /** 清空这一波后到下一波出现前的间隔（毫秒） */
  gapMs: number;
}

export interface RotationBuffDef {
  id: string;
  /** 增益来源角色槽位 */
  owner: number;
  name: string;
  detail?: string;
  /** self 只作用于来源角色；party 作用于全队；leader 只作用于主控；enemy 作用于敌方修正 */
  scope: 'self' | 'party' | 'leader' | 'enemy' | 'pet' | 'pets';
  /** 双路团队增益的奇波列表按受益者本身的属性筛选。 */
  petElements?: readonly string[];
  stagger?: { percent: number; element?: string };
  attributeKind?: 'penetration'|'mastery';
  perEvent?: number;
  fullAttributes?: Record<string, number>;
  /** 逐个角色按搭档、元素条件编译的受益槽位，不扩散到其他成员或奇波。 */
  recipient?: number;
  attributes?: Record<string, number>;
  mods?: TeamMods;
  /** 未填写表示常驻；填写后从触发时刻起持续 */
  durationMs?: number;
  /** 从施放事件到首个有效窗口的延迟，计入 durationMs。 */
  beginsMs?: number;
  windowStacks?: number;
  maxStacks?: number;
  stackMode?: 'add' | 'refresh' | 'strongest' | 'independent';
  /** 仅对指定动作类型生效（如 普攻/重击） */
  onlyAction?: string;
  /** 同组增益冲突时保留较强项（例如相同奇波效果组） */
  group?: string;
}

export interface RotationBuffTrigger {
  source?: RotationSegment['source'];
  partyEvent?: boolean;
  directOnly?: boolean;
  lastDirect?: boolean;
  firstGroupEnd?: boolean;
  firstContact?: boolean;
  contact?: number;
  contacts?: readonly number[];
  firstRound?: boolean;
  hitsEvery?: number;
  amount?: number;
  petStage?: number;
  stageEnd?: boolean;
  on: 'cast' | 'hit' | 'spend' | 'gain' | 'wind' | 'petStart' | 'petCast' | 'petEffect' | 'petEnd' | 'petJointStart' | 'petPaid' | 'petKill' | 'enter';
  action?: string;
  skillId?: string;
  element?: string;
  damageType?: 'normal' | 'overload' | 'true';
}

export interface RotationTriggeredBuff {
  trigger: RotationBuffTrigger;
  buff: RotationBuffDef;
}

export interface RotationBuffSetup {
  /** 含装备、词条、套装、灵子、定弦静态属性、好感与奇波牵绊的完整基础面板 */
  stats: StatsResult;
  energySoul?: { id: '1901020' | '1901150'; amount: number };
  /** 由 stats.axisSources 编译的装备/灵子/定弦事件规则 */
  program?: EffectProgram;
  /** 开场即生效或常驻的增益 */
  static?: RotationBuffDef[];
  /** 由施放、命中、消耗/获得印记等事件触发的增益 */
  triggers?: RotationTriggeredBuff[];
  /** 排查与缓存失效用签名 */
  signature?: string;
}

export interface RotationModSource {
  label: string;
  kind: string;
  element?: string;
  value: number;
}

export interface RotationSkillStateSnapshot {
  actor: number;
  starSkillId?: string;
  starRemainingMs: number;
  starCharges?: number;
  starMaxCharges?: number;
  ultSkillId?: string;
  ultRemainingMs: number;
  petSkillId?: string;
  petRemainingMs: number;
}

export type RotationCarryPhase = 'enter' | 'leave';

export interface RotationCarryAction {
  phase: RotationCarryPhase;
  segment: RotationSegment;
}

export interface RotationActorBuild {
  index: number;
  heroElements?:readonly string[];
  heroId?: string;
  profession?: string;
  grade?: number;
  name: string;
  level: number;
  panel: Record<string, number>;
  /** actor = 角色本体技能；pet = 奇波特技 */
  selfMods: TeamMods;
  /** 角色星决能量上限/开场值（默认 100 / 100，深渊默认满能量）。 */
  energyMax?: number;
  energyInitial?: number;
  /** 携带奇波的技能力量上限/开场值；没有奇波特技时不填（默认开场满能量）。 */
  petEnergyMax?: number;
  petEnergyInitial?: number;
  petResources?: ReturnType<typeof import('../combat/rules/petConditions').petResourceRules>;
  petCombat?: import('./petCombat').PetCombat;
  /** 装备、灵子、定弦、奇波与技能提供的增益配置；旧测试不传时退回白板面板。 */
  buffs?: RotationBuffSetup;
  /** 星鸣技/星决技/奇波特技编号，用于行详情展示冷却与可用状态。 */
  skills?: {
    starSkillId?: string;
    ultSkillId?: string;
    petSkillId?: string;
  };
  /** 切换角色时按入场/离场相别自动触发的星携技。 */
  carries?: RotationCarryAction[];
  /** 与英雄星结合击一起结算的奇波段，不占用奇波特技。 */
  jointPet?: { part: RotationSegment; percent: number };
}

export interface RotationSegment {
  beforeAction?: import('../combat/engine/rowFacts').RowFacts;
  requirePayment?: boolean;
  keepPetMarks?: boolean;
  id: string;
  actor: number;
  /** 用于保存与重排的原始段键 */
  componentKey: string;
  component: DamageComponent;
  skillTitle: string;
  /** 触发与回复相关增益（如治疗后全队攻击提高）的施放事实。 */
  heals?: boolean;
  /** 施放分组种类（普攻/重击/星鸣技等），供增益触发与 onlyAction 判定 */
  kind?: string;
  /** 由面板所有者决定：英雄用角色面板，奇波用奇波面板 */
  panel: Record<string, number>;
  heroLevel: number;
  consume: Record<string, number>;
  produce: Record<string, number>;
  /** 行前间隔（毫秒）：这一段开始前额外等待的时间 */
  delayMs: number;
  /** 这一段同时命中几名敌人 */
  targets: number;
  /** 动作完整时长（毫秒），用于展示与衔接不足时兜底 */
  durationMs: number;
  /** 允许衔接下一动作的时间点（毫秒，从动作开始算）；缺省等于 durationMs */
  chainMs?: number;
  cooldownMs: number;
  /** 命中目标后的覆盖冷却（如西芙莉雅星鸣技有目标时从 3 秒变 18 秒）；未命中仍用 cooldownMs。 */
  hitCooldownMs?: number;
  /** 施放消耗的能量点数（星决能量或奇波特技能量）；0 表示不消耗 */
  energyCost?: number;
  /** 使用哪一份能量；缺省按 source 判断（pet → 奇波，其余 → 角色星决） */
  energyPool?: 'hero' | 'pet';
  skillId: string;
  source: 'hero' | 'pet' | 'idle';
  selfMods?: TeamMods;
  /** 一次魔法/技能施放内按顺序执行的伤害段（第一击→后续→派生）；为空表示单段动作。 */
  parts?: RotationSegment[];
  /** 仅当该段是缺少前置段的派生段时存在：说明必须先执行的前置段。 */
  prerequisiteMissing?: string;
}

export interface RotationEnemySnapshot {
  wave: number;
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  toughness: number;
  toughnessMax: number;
  broken: boolean;
  brokenRemainingMs: number;
  jointRemainingMs?: number;
  preBreak?: boolean;
  breakEnding?: boolean;
  bindRemainingMs?:number;
  shockRemainingMs?:number;
  freezeRemainingMs?:number;
  rageRemainingMs?: number;
  rageReduction?: number;
  rageTriggered?: boolean;
  rageCustom?: boolean;
  enraged: boolean;
  /** 当前血条索引与血条总数（解包 get_hpIndex 权重）。 */
  barIndex: number;
  barCount: number;
  /** 当前狂暴阶段信息（由解包配置触发）。 */
  enrageStageId?: string;
  enrageName?: string;
  enrageDescription?: string;
  alive: boolean;
}

export interface RotationBuffSnapshot {
  id: string;
  name: string;
  stacks: number;
  remainingMs: number | null;
  expectedStacks?: boolean;
  kind: RotationEffectKind | 'resistanceReduction' | 'mitigationReduction';
  value: number;
  description?: string;
}

export interface RotationRowCalculation {
  snapshotMs?: number;
  outcomes?: import('../combat/rules/petSecondary').PetOutcome[];
  buffs?: RotationBuffSnapshot[];
  wave: number;
  enemyName: string;
  expected: number;
  actual: number;
  jointBreak?: number;
  forcedBreak?: boolean;
  rageReduction?: number;
  rageCustom?: boolean;
  panel: Record<string, number>;
  result: DamageResult;
  explanation?: DamageExplain;
}

export interface RotationEnergySnapshot {
  hero: number;
  heroMax: number;
  pet: number;
  petMax: number;
}

export interface RotationRow {
  index: number;
  segmentId: string;
  actor: number;
  actorName: string;
  skillId: string;
  skillTitle: string;
  componentName: string;
  element: string;
  type: DamageComponent['type'];
  category: string;
  startMs: number;
  endMs: number;
  timeMs: number;
  /** 动作完整时长 */
  durationMs: number;
  /** 本段实际用来到达可衔接点的时长；小于 durationMs 表示提前接下一段 */
  chainMs: number;
  delayMs: number;
  /** 多段攻击按逐击结算时的第几击（1 起）与总击数；单次命中不填。 */
  hit?: number;
  hitTotal?: number;
  targetCount: number;
  damage: number;
  /** 机制派生行（如西芙莉雅风息期间四层绽放触发的额外伤害）。 */
  derived?: string;
  skipped?: string;
  enemies: RotationEnemySnapshot[];
  buffs: RotationBuffSnapshot[];
  marks: Record<string, number>;
  /** 本段结算前的印记库存，用于输出轴行内展示消耗/增加变化 */
  marksBefore?: Record<string, number>;
  /** 由角色切换自动触发的星携技相别 */
  carry?: RotationCarryPhase;
  /** 本段时各角色星鸣技/星决技/奇波特技剩余冷却 */
  skillStates?: RotationSkillStateSnapshot[];
  /** 本段结算后的角色星决能量与奇波能量；key 为角色槽位。 */
  energy: Record<number, RotationEnergySnapshot>;
  /** 每个受击目标的完整伤害计算过程，供查看计算过程使用。 */
  calculations?: RotationRowCalculation[];
}

export interface RotationSimulation {
  criticalApproximations?:number;
  /** 输入已合法执行完毕或提前击杀；区别于未击杀、缺资源和越时中断。 */
  completed?: boolean;
  rows: RotationRow[];
  totalDamage: number;
  killTimeMs: number;
  actions: number;
  killed: boolean;
  valid: boolean;
  invalidReason?: string;
  waves: number;
  finalEnemies: RotationEnemySnapshot[];
}

export interface RotationSimulateInput {
  segments: RotationSegment[];
  actors: RotationActorBuild[];
  waves: RotationWave[];
  effects: RotationCustomEffect[];
  data: RotationData;
  /** 页面回放时提供属性定义，供“查看计算过程”拆分每个增益来源。 */
  attributes?: LoadoutData['attributes'];
  /** 模拟时限（毫秒），默认 10 分钟。 */
  maxMs?: number;
  collectRows?: boolean;
  strict?: boolean;
  /** 固定供参考的当前时间状态，不用于搜索 */
  signal?: AbortSignal;
}

export interface RotationSolution {
  rank: number;
  order: string[];
  killTimeMs: number;
  totalDamage: number;
  killed: boolean;
  totalMs: number;
  remainingHp: number;
  /** 完整连续输出轴（从 t=0 生成到击杀或 10 分钟时限），不是循环模板。 */
  segments: RotationSegment[];
}

export interface RotationSolveInput {
  /** 手动模式：用户轴上的段集合。自动搜索时可为空。 */
  segments: RotationSegment[];
  /** 自动模式：从当前三人队伍与奇波可用动作里自行选择动作，不依赖用户先添加输出轴。 */
  auto?: boolean;
  actions?: RotationSegment[];
  actors: RotationActorBuild[];
  waves: RotationWave[];
  effects: RotationCustomEffect[];
  data: RotationData;
  /** 完整结算时限（毫秒），默认 10 分钟。 */
  maxMs?: number;
  beamWidth?: number;
  maxResults?: number;
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
}

export interface RotationSolveOutput {
  solutions: RotationSolution[];
  evaluated: number;
  reason: string;
}

export type RotationTargetFor = (element: string, enemy: RotationEnemy) => TargetProfile;
