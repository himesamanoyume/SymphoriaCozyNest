import { computeDamage, type TargetProfile, type TeamMods } from '../logic/damage';
import { markCoverage } from '../logic/outputObjective';
import type { DamageComponent } from '../logic/skills';
import type { StatsResult } from '../logic/stats';
import type { TeamMemberState, TeamSolveInput } from './contracts';

/** 仅供旧脚本的单段与加权综合基准。正式轴不建立参考值、不比较倍率分支。 */
export function legacyObjective(input: TeamSolveInput, targetFor: (element: string) => TargetProfile,
  petIds: readonly string[], buildFor: (index: number, id: string) => TeamMemberState['petBuild'],
  techniqueScore: (id: string, build: TeamMemberState['petBuild'], opening?: import('./rules/petOpening').PetOpening) => number) {
  const actions = input.output?.actions.length ? input.output.actions : undefined;
  const techniques = actions ? petIds.map(id => techniqueScore(id, buildFor(input.mainIndex, id))).filter(n => n > 0).sort((a, b) => a - b) : [];
  const petReference = techniques[Math.floor(techniques.length / 2)] ?? 1;
  const parts = actions?.flatMap(action => action.parts.flat()) ?? [input.component];
  let heroReference = 1;
  function weighted(damage: (part: DamageComponent) => number, marks?: Record<string, number>) {
    return actions!.reduce((score, action) => score + action.weight * action.parts.reduce((sum, alternatives) => {
      let best = 0;
      for (const d of alternatives) best = Math.max(best, damage(d) * (marks ? markCoverage(d.requiredMarks, marks) : 1));
      return sum + best;
    }, 0), 0);
  }
  return {
    calibrate: actions && ((stats: StatsResult) => {
      heroReference = Math.max(1, weighted(d => computeDamage(d, stats.totals, input.level, targetFor(d.element), stats.selfMods).expected));
    }),
    refine: actions ? 8 : 0,
    prepare(main: TeamMemberState, stats: StatsResult, mods: TeamMods, marks: Record<string, number>, inherited?: Record<string, number>) {
      const requests = parts.map(component => ({ component, panel: stats.totals, heroLevel: main.level, target: targetFor(component.element), mods }));
      return { requests, finish(values: number[], offset = 0) {
        let index = offset;
        const heroScore = actions ? 80 * weighted(() => values[index++], marks) / heroReference : values[offset];
        const petScore = actions && main.heroId && main.pet ? 20 * techniqueScore(main.pet, main.petBuild, { inherited, attributes: {}, allElement: 0 }) / petReference : 0;
        return { stats, mods, marks, coverage: actions ? 1 : markCoverage(input.requiredMarks, marks), missingMarks: {}, blockedRows: [],
          heroScore, petScore, score: heroScore + petScore };
      } };
    },
  };
}
