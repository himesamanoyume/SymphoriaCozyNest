import { axisFacts, mainLedger, withReceipts } from './engine/axisFacts';
import { energyReport } from './engine/energy';
import { echoReport } from './engine/echo';
import { targetStagger } from './engine/targetStagger';
import { shieldReport } from './engine/shields';
import { partyPanels } from './engine/partyPanels';
import { healingReport } from './engine/healing';
import { mainSkillProgram } from './rules/mainSkills';
import { openingBonuses } from './rules/petOpening';
import { compareObjective } from './optimizer/pairs';
import { collectTeamContext, planSupports, type TeamMemberState, type TeamSolveInput } from '../logic/teamSolve';
import { evaluateAxis, openingMarks, type AxisEntry } from '../logic/axis';
import { mergeTeamMods, type TargetProfile } from '../logic/damage';
import { computeStats } from '../logic/stats';
import { collectSelfSkillBuffs } from '../logic/selfBuffs';
import { heroDamageElements } from '../logic/team';
import { evaluatePetTechnique } from '../logic/petOutput';
import type { LayerInput } from '../logic/layers';

export type ReplayInput = Pick<TeamSolveInput, 'data' | 'hero' | 'heroSkills' | 'petMap' | 'mainIndex' | 'petBuildData'
  | 'soulData' | 'skillSelections' | 'preparation'> & {
  axis: AxisEntry[];
  battle: LayerInput;
  targetFor: (element: string) => TargetProfile;
};

/** 页面、换装贡献与离线基准共用完整 CPU 回放。每个候选重选准备分支，不沿用别人的消费结果。 */
export function teamReplay(input: ReplayInput) {
  const { data, hero, heroSkills, petMap, mainIndex, petBuildData, soulData, skillSelections = {}, axis, battle, targetFor } = input;
  const plans = planSupports(axis, mainIndex, heroSkills, petMap, petBuildData, skillSelections, input.preparation, input);
  const mainLayers = axisFacts(axis);
  const elements = heroDamageElements(heroSkills[hero.id]);
  return (members: TeamMemberState[]) => {
    const main = members[mainIndex];
    const options = axis.length ? plans(members) : [undefined];
    const skills = mainSkillProgram(hero, main.level, main.grade, heroSkills[main.heroId]?.skills ?? [], skillSelections[main.heroId]);
    const buffs = axis.length && main.pet ? openingBonuses(members, mainIndex, petBuildData, soulData) : undefined;
    const techniques = new Map<string, ReturnType<typeof evaluatePetTechnique>>();
    const replay = (plan: typeof options[number]) => {
      const ledger = plan && mainLedger(axis, plan.opening, main.heroId, main.grade, plan.lastMark, plan.will, plan.maple);
      const facts = ledger ? withReceipts(mainLayers, ledger) : mainLayers;
      const selfSkillBuffs = ledger ? { bundles: [], mods: {} }
        : collectSelfSkillBuffs(heroSkills[main.heroId], skillSelections[main.heroId], battle);
      const ctx = collectTeamContext(data, members, petMap, heroSkills, mainIndex, petBuildData, soulData, skillSelections, facts, battle, plan);
      const key = plan?.petPaid?.skill ?? '';
      let technique = techniques.get(key);
      if (!technique) {
        technique = axis.length && main.pet
          ? evaluatePetTechnique(petBuildData, main.pet, petMap[main.pet], main.petBuild, targetFor, buffs && { ...buffs, payment: plan?.petPaid, prior: plan?.petPrior, supply: plan?.petSupply, debuffs: ctx.priorDebuffs })
          : { total: 0, parts: [] };
        techniques.set(key, technique);
      }
      const stats = computeStats(data, hero, { ...main, favorability: 1 }, [...ctx.bundles, ...selfSkillBuffs.bundles],
        soulData, elements, { ...facts, ...battle }, ctx.preparedGear);
      const teamMods = mergeTeamMods(mergeTeamMods(ctx.mods, stats.selfMods), selfSkillBuffs.mods);
      const opening = plan?.opening ?? openingMarks(ctx.markSources, hero.name);
      const axisResult = evaluateAxis(axis, stats.totals, main.level, targetFor, teamMods, opening, undefined,
        { stats, ledger, ...battle, skills, petCast: !!main.pet });
      return { ctx, stats, teamMods, opening, axisResult, selfSkillBuffs, technique,
        score: axisResult.total + technique.total, coverage: axisResult.coverage, blockedRows: axisResult.blockedRows };
    };
    let best = replay(options[0]);
    for (let i = 1; i < options.length; i++) {
      const trial = replay(options[i]);
      if (compareObjective(trial, best) > 0) best = trial;
    }
    const panels = partyPanels(input, members, best.stats);
    return { ...best, energy: energyReport(input, members, best.ctx.support, best.axisResult),
      echo: echoReport(input, panels, best.ctx.support, best.axisResult),
      stagger: targetStagger(input, members, best.ctx.support, best.axisResult, battle.breakable),
      shields: shieldReport(panels, best.ctx.support, best.axisResult),
      healing: healingReport(input, panels, best.ctx.support, best.axisResult) };
  };
}
