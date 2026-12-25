import { expect, it } from 'vitest';
import { solveTeam, type TeamMemberState, type TeamSolveInput } from '../../src/logic/teamSolve';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { maxChoice } from '../../src/combat/optimizer/candidates';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const roster = ['107001', '107002', '111001', '101014'].map(id => data.heroes.find(h => h.id === id)!);
const axis = entries(corrected).slice(0, 2);
const equipment = [1, 2, 3, 4, 5].map(slot => data.equipment.find(e => e.slot === slot && (slot === 1 || e.set?.id === '11'))!);
const pets = read('pet-skills');
const petMap = { '500039': pets['500039'], '500140': pets['500140'] };
const petBuildData = { ...read('pet-builds'), factors: [], pools: {} };
const base: TeamSolveInput = {
  data: { ...data, heroes: roster, equipment },
  hero: roster[0], heroSkills: heroes, mainIndex: 0, level: 100, grade: 0,
  target: DEFAULT_TARGET, component: axis[0].component, axis,
  petMap, petBuildData, onlyMatched: false, backend: 'cpu', passes: 1, beamWidth: 2,
};

it('队友锁定按槽位约束整队搜索，不因反向换位或后续复核绕过', async () => {
  const out = await solveTeam({ ...base, locks: { teammates: [null, '107002', '111001'] } });
  expect(out.solutions.length).toBeGreaterThan(0);
  expect(out.team[1].heroId).toBe('107002');
  expect(out.team[2].heroId).toBe('111001');
  for (const solution of out.solutions) {
    expect(solution.team[1].heroId).toBe('107002');
    expect(solution.team[2].heroId).toBe('111001');
  }
  const oneSide = await solveTeam({ ...base, locks: { teammates: [null, null, '101014'] } });
  expect(oneSide.team[2].heroId).toBe('101014');
  for (const solution of [...oneSide.solutions, ...oneSide.search.lineups]) {
    expect(solution.team[2].heroId).toBe('101014');
  }
});

it('奇波锁定按槽位强制携带，主控、队友与复搜候选不换成其他奇波', async () => {
  const out = await solveTeam({ ...base, locks: { pets: ['500039', null, '500140'] } });
  expect(out.team[0].pet).toBe('500039');
  expect(out.team[2].pet).toBe('500140');
  expect(out.solutions.length).toBeGreaterThan(0);
  for (const solution of [...out.solutions, ...out.search.lineups]) {
    expect(solution.team[0].pet).toBe('500039');
    expect(solution.team[2].pet).toBe('500140');
  }
  const all = await solveTeam({ ...base, locks: { pets: ['500039', '500140', '500039'] } });
  expect(all.team.map(m => m.pet)).toEqual(['500039', '500140', '500039']);
  for (const solution of all.solutions) expect(solution.team.map(m => m.pet)).toEqual(['500039', '500140', '500039']);
});

it('不满足锁定的当前队伍不会作为保底候选入榜，满足锁定的当前队伍可以保留', async () => {
  const equipmentChoices = equipment.map(e => maxChoice(e));
  const team: TeamMemberState[] = roster.slice(0, 3).map((hero, index) => ({
    heroId: hero.id, level: 100, grade: 0, pet: index === 2 ? '500039' : null,
    equipment: equipmentChoices,
    ...(index === 0 ? { petBuild: undefined } : {}),
  }));
  const locked = { teammates: [null, '107002', '111001'] as (string | null)[], pets: [null, null, '500039'] as (string | null)[] };
  const out = await solveTeam({ ...base, currentTeam: team, locks: locked });
  expect(out.team).not.toEqual(team);
  expect(out.team[2].pet).toBe('500039');
  for (const solution of out.solutions) {
    expect(solution.team[1].heroId).toBe('107002');
    expect(solution.team[2].heroId).toBe('111001');
    expect(solution.team[2].pet).toBe('500039');
  }
}, 20000);
