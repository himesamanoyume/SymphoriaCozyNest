// 原有 Worker、脚本与第三方调用保持同一入口，战斗模块内部直接依赖契约或对应的执行器。
export type { HeroSkillSelections, ModEntry, TeamContext, TeamMemberState, TeamSolveComputeReport,
  TeamSolveInput, TeamSolveOutput, TeamSolveSolution } from '../combat/contracts';
export { parseBreakBonus, parseTeamMods, parseVulnerability } from '../combat/legacyPreview';
export { collectTeamContext, searchContextCache } from '../combat/engine/teamContext';
export { planSupports } from '../combat/optimizer/planSupports';
export { SOLUTION_KEEP, solveTeam, supportSetFor } from '../combat/optimizer/searchTeam';
