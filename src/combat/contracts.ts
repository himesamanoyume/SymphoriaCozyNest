import type { HeroData, LoadoutData } from '../logic/loadout';
import type { BuildSelection, EffectOrigin, StatBundle, StatsResult } from '../logic/stats';
import type { TeamMods, TargetProfile } from '../logic/damage';
import type { LayerInput } from '../logic/layers';
import type { DamageComponent } from '../logic/skills';
import type { PetBuild, PetBuildData } from '../logic/petBuild';
import type { OutputAction } from '../logic/outputObjective';
import type { AxisEntry, AxisIssue } from '../logic/axis';
import type { SoulessenceData, SoulChoice } from '../logic/soulessence';
import type { BattleState } from '../logic/conditions';
import type { DamageBatchReport } from '../logic/damageBatch';
import type { PreparedGear } from './rules/supportGear';
import type { settlementReports } from './engine/reports';
import type { SupportPlan } from './optimizer/supportPlan';
import type { PreparationPolicy } from './rules/preparation';
import type { ComputeBackend, ComputeBackendStatus } from '../logic/computeBackend';
import type { TeamBuff, PetSkillsMap } from '../logic/team';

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
  kind: "damage" | "overloadDamage" | "allElement" | "overloadElement" | "vulnerability" | "resistanceReduction" | "mitigationReduction" | "defenseReduction" | "flatDefenseReduction" | "breakDamage" | "breakNonOverload";
  element?: string;
  value: number;
  detail: string;
}

export type HeroSkillSelections = Readonly<Record<string, Readonly<Record<string, number>>>>;

export type TeamHeroSkills = Record<string, {
  name: string;
  tags?: string[];
  skills: { id?: string; title: string; kind?: string; levels: { level: number; description: string; cooldownSeconds?: number | null; energyCost?: number | null }[] }[];
}>;

export interface MarkSource {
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

export interface TeamLocks {
  /** 按队伍槽位记录的队友锁定；主控槽位忽略，null/undefined 表示不锁。 */
  teammates?: (string | null)[];
  /** 按队伍槽位记录的奇波锁定；null/undefined 表示不锁。 */
  pets?: (string | null)[];
}

export interface TeamSolveInput {
  data: LoadoutData;
  petMap: PetSkillsMap;
  petBuildData?: PetBuildData;
  soulData?: SoulessenceData;
  locks?: TeamLocks;
  petSuggestions?: readonly Record<string, PetBuild>[];
  currentTeam?: TeamMemberState[];
  heroSkills: TeamHeroSkills;
  skillSelections?: HeroSkillSelections;
  favorability?: import('./rules/favorability').Favorability;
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
  /** 分批量档位预热并比较端到端耗时，关闭仅用于对拍和基准。 */
  gpuCalibrate?: boolean;
  /** 探测结论回调（Worker 用它把后端公布到主线程） */
  onBackend?: (status: ComputeBackendStatus) => void;
  onProgress?: (msg: string) => void;
}

export interface TeamSolveComputeReport extends DamageBatchReport {
  /** 同一求解中，跳过重复主控数值求值的分支数。 */
  reused: number;
  /** 选中这个后端的原因 */
  reason: string;
}

/** 有输出轴时仅为获选分支生成与页面相同的结算报告；冷却、蓄能和补印对照不计分。 */
export interface TeamSolveOutput extends Partial<ReturnType<typeof settlementReports>> {
  team: TeamMemberState[];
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
  /** 每个有序角色阵容的最佳记录，独立于配装榜和页面推荐。 */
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
  /** 原始配装榜，保留装备、灵子、培养等细节不同的完整方案。 */
  solutions: TeamSolveSolution[];
  /** 输出轴推荐榜：同一站位的角色与奇波名称组合只保留最优配装，首名与实际应用方案一致。 */
  recommendations: TeamSolveSolution[];
}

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
