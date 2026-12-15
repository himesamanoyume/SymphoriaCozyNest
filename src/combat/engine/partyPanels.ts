import { computeStats, type StatsResult } from '../../logic/stats';
import { heroDamageElements } from '../../logic/team';
import { favorabilityOf } from '../rules/favorability';
import type { TeamMemberState, TeamSolveInput } from '../contracts';
import { bondBundle, teamBonds, type TeamBonds } from './petBond';

/** 只在选中的回放内复用。后台角色读自身常驻面板，不能借用主控或后手的装备、状态。 */
export function partyPanels(input: Pick<TeamSolveInput, 'mainIndex' | 'data' | 'heroSkills' | 'soulData' | 'favorability' | 'petMap' | 'petBuildData' | 'preparation'>,
  team: TeamMemberState[], stats: StatsResult, bonds: TeamBonds = teamBonds(input, team)) {
  const panels = new Map([[input.mainIndex, stats]]);
  function panel(member: number) {
    const known = panels.get(member);
    if (known) return known;
    const carrier = team[member], hero = input.data.heroes.find(h => h.id === carrier.heroId)!;
    const bond = bonds[member];
    const result = computeStats(input.data, hero, { ...carrier, favorability: favorabilityOf(hero, input.favorability) }, bond ? [bondBundle(bond)] : [], input.soulData,
      heroDamageElements(input.heroSkills[carrier.heroId]), { eventAxis: true });
    panels.set(member, result);
    return result;
  }
  const party = team.flatMap((m, i) => m.heroId ? [i] : []);
  return { panel, party, team, main: input.mainIndex, stats, bonds };
}
export type PartyPanels = ReturnType<typeof partyPanels>;
