import { createPersistentStore } from "./persist";
import type { HeroSkillSelections, TeamMemberState, TeamSolveSolution } from "../combat/contracts";
import type { AxisIssue } from "../logic/axis";
import type { TargetProfile } from "../logic/damage";
import type { BattleState } from "../logic/conditions";
import type { ComputeBackend } from "../logic/computeBackend";
import type { RotationCustomEffect, RotationSegment, RotationSolution, RotationWave } from "../rotation/types";
import { restoreCast } from '../rotation/replay';

// 静态表相同也可能调整命中或分支。只让旧候选过期，保留手填轴、队伍和目标。
export const segmentRevision = 21;

export interface BuildSolveSummary {
  score: number;
  heroScore: number;
  petScore: number;
  coverage: number;
  missingMarks: Record<string, number>;
  blockedRows?: AxisIssue[];
  /** 求解时实际使用的算力后端，用于刷新后仍在求解结果中显示计算方案。 */
  computeBackend?: ComputeBackend;
}

export interface SavedBuildSolve {
  heroId: string;
  key: string;
  axisKey: string;
  targetKey: string;
  solutions: TeamSolveSolution[];
  solutionRank: number;
  team: TeamMemberState[];
  summary: BuildSolveSummary;
  skillSelections: HeroSkillSelections;
  enemyId: string;
  enemyLevel: number;
  target: TargetProfile;
  battleStates: BattleState;
  lockedTeammates: [string | null, string | null];
  lockedPets: [string | null, string | null, string | null];
}

export interface SavedRotationSolve {
  key: string;
  solutions: Omit<RotationSolution, 'segments'>[];
  reason?: string;
  appliedRank: number;
  waves: RotationWave[];
  effects: RotationCustomEffect[];
  skillSelections: HeroSkillSelections;
  lockedTeammates?: [string | null, string | null];
  lockedPets?: [string | null, string | null, string | null];
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function restoreRotationSolutions(saved: SavedRotationSolve, actions: RotationSegment[]): RotationSolution[] {
  const byId = new Map(actions.map(action => [action.id, action]));
  const solutions: RotationSolution[] = [];
  for (const solution of saved.solutions) {
    if (!solution || !Array.isArray(solution.order) || !solution.order.length ||
      ![solution.totalDamage, solution.remainingHp, solution.killTimeMs, solution.rank].every(Number.isFinite)) return [];
    const segments=solution.order.map(id=>restoreCast(id,byId));
    if (!segments.every((s):s is RotationSegment=>!!s)) return [];
    solutions.push({ ...solution, segments });
  }
  return solutions;
}

export const buildSolveStore = createPersistentStore<SavedBuildSolve | null>({
  key: "symphoria.buildSolve.v1",
  version: 1,
  fallback: () => null,
  validate: (value): value is SavedBuildSolve | null => value === null ||
    (record(value) && typeof value.heroId === "string" && typeof value.key === "string" &&
      Array.isArray(value.solutions) && Array.isArray(value.team) && value.team.length === 3 &&
      record(value.summary) && typeof value.summary.score === "number" &&
      record(value.skillSelections) && typeof value.enemyId === "string" &&
      typeof value.enemyLevel === "number" && record(value.target) && record(value.battleStates) &&
      (value.summary.computeBackend === undefined || typeof value.summary.computeBackend === "string")),
});

export const rotationSolveStore = createPersistentStore<SavedRotationSolve | null>({
  key: "symphoria.rotationSolve.v1",
  version: 1,
  fallback: () => null,
  validate: (value): value is SavedRotationSolve | null => value === null ||
    (record(value) && typeof value.key === "string" && Array.isArray(value.solutions) &&
      typeof value.appliedRank === "number" && Array.isArray(value.waves) && Array.isArray(value.effects) &&
      record(value.skillSelections)),
});
