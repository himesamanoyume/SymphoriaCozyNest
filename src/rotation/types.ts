import type { DamageComponent } from '../logic/skills';
import type { DamageResult, TeamMods, TargetProfile } from '../logic/damage';

export interface RotationTiming {
  fps: number;
  frames: number;
  seconds: number;
}

export interface RotationData {
  schema: 1;
  source: { exportVersion: string; gameVersion?: string; sha256: string; timingRows: number };
  skills: Record<string, RotationTiming>;
  weakBreak: Record<string, number>;
  abyssBuffs: { id: string; name: string; text: string; effect?: RotationPresetEffect }[];
  buffGroups: { id: string; buffs: string[] }[];
}

export type RotationEffectKind =
  | 'damage' | 'allElement' | 'overloadDamage' | 'vulnerability' | 'vulnerabilityElement'
  | 'overloadElement' | 'defenseReduction' | 'flatDefenseReduction'
  | 'breakDamage' | 'breakNonOverload' | 'efficiency';

export interface RotationPresetEffect {
  kind: RotationEffectKind;
  element?: string;
  value: number;
}

export interface RotationCustomEffect {
  id: string;
  name: string;
  scope: 'team' | 'actor' | 'enemy';
  actor?: number;
  kind: RotationEffectKind;
  element?: string;
  value: number;
  durationMs: number;
  stacks: number;
  presetId?: string;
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
  enraged: boolean;
}

export interface RotationWave {
  id: string;
  name: string;
  enemies: RotationEnemy[];
  /** 清空这一波后到下一波出现前的间隔（毫秒） */
  gapMs: number;
}

export interface RotationActorBuild {
  index: number;
  name: string;
  level: number;
  panel: Record<string, number>;
  /** actor = 角色本体技能；pet = 奇波特技 */
  selfMods: TeamMods;
}

export interface RotationSegment {
  id: string;
  actor: number;
  /** 用于保存与重排的原始段键 */
  componentKey: string;
  component: DamageComponent;
  skillTitle: string;
  /** 由面板所有者决定：英雄用角色面板，奇波用奇波面板 */
  panel: Record<string, number>;
  heroLevel: number;
  consume: Record<string, number>;
  produce: Record<string, number>;
  /** 行前间隔（毫秒） */
  delayMs: number;
  /** 这一段同时命中几名敌人 */
  targets: number;
  durationMs: number;
  cooldownMs: number;
  skillId: string;
  source: 'hero' | 'pet' | 'idle';
  selfMods?: TeamMods;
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
  enraged: boolean;
  alive: boolean;
}

export interface RotationBuffSnapshot {
  id: string;
  name: string;
  stacks: number;
  remainingMs: number | null;
  kind: RotationEffectKind;
  value: number;
}

export interface RotationRowCalculation {
  wave: number;
  enemyName: string;
  expected: number;
  actual: number;
  panel: Record<string, number>;
  result: DamageResult;
}

export interface RotationRow {
  index: number;
  cycle: number;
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
  durationMs: number;
  delayMs: number;
  targetCount: number;
  damage: number;
  skipped?: string;
  enemies: RotationEnemySnapshot[];
  buffs: RotationBuffSnapshot[];
  marks: Record<string, number>;
  /** 每个受击目标的完整伤害计算过程，供查看计算过程使用。 */
  calculations?: RotationRowCalculation[];
}

export interface RotationSimulation {
  rows: RotationRow[];
  totalDamage: number;
  killTimeMs: number;
  cycles: number;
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
  maxMs?: number;
  maxCycles?: number;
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
  cycles: number;
  killed: boolean;
  totalMs: number;
  remainingHp: number;
  segments: RotationSegment[];
}

export interface RotationSolveInput {
  /** 手动模式：用户轴上的段集合。自动搜索时可为空。 */
  segments: RotationSegment[];
  /** 自动模式：从当前三人队伍与奇波可用动作里自行选择动作，不依赖用户先添加输出轴。 */
  auto?: boolean;
  actions?: RotationSegment[];
  /** 自动搜索一个循环最多包含多少个动作段。 */
  maxActions?: number;
  actors: RotationActorBuild[];
  waves: RotationWave[];
  effects: RotationCustomEffect[];
  data: RotationData;
  maxMs?: number;
  maxCycles?: number;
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
