import type { TeamMemberState, TeamSolveInput } from '../contracts';
import type { AxisEntry, AxisResult } from '../../logic/axis';
import type { StatsResult } from '../../logic/stats';
import type { TargetProfile, TeamMods } from '../../logic/damage';
import type { SupportPlan } from '../optimizer/supportPlan';
import type { TimelineOptions } from './timeline';
import { partyPanels } from './partyPanels';
import { energyReport } from './energy';
import { echoReport } from './echo';
import { targetStagger } from './targetStagger';
import { utilityReport } from './utility';
import { petReports } from './petReport';
import { healingReport } from './healing';
import { shieldReport } from './shields';
import { shortfall } from './shortfall';
import { resourceReport } from './resourceReport';
import { markSupply } from './markSupply';
import { teamBonds } from './petBond';

type Inputs = Pick<TeamSolveInput, 'data' | 'hero' | 'heroSkills' | 'skillSelections' | 'mainIndex' | 'petMap' | 'petBuildData' | 'soulData' | 'preparation' | 'favorability'>;

/** 参考回放、Worker 首名和页面共用同一份已结算轴，不把未选中的路线或另一成员面板混入明细。 */
export function settlementReports(input: Inputs, team: TeamMemberState[], plan: SupportPlan, entries: AxisEntry[], result: AxisResult,
  stats: StatsResult, mods: TeamMods, targetFor: (element: string) => TargetProfile, options: TimelineOptions, petScore: number,
  bonds = teamBonds(input, team)) {
  const main = team[input.mainIndex], panels = partyPanels(input, team, stats, bonds);
  const resources = resourceReport(input, team, plan, result);
  const echo = echoReport(input, panels, plan, result);
  return {
    resources, echo, bonds,
    supply: markSupply(input, team, plan, result, resources, echo),
    energy: energyReport(input, team, plan, result),
    utility: utilityReport(team, input.mainIndex, plan, result),
    stagger: targetStagger(input, team, plan, result, options.breakable),
    petReports: petReports(input, team, plan, result.rows, targetFor('无'), resources.gained, bonds),
    healing: healingReport(input, panels, plan, result),
    shields: shieldReport(panels, plan, result),
    shortfall: shortfall(entries, main, plan, stats, mods, targetFor, options, result, petScore),
  };
}
