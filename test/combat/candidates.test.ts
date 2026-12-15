import { expect, it } from 'vitest';
import { currentCandidate, matchesProfession, maxChoice, validPetBuild } from '../../src/combat/optimizer/candidates';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { defaultPetBuild } from '../../src/logic/petBuild';
import { solveTeam, type TeamMemberState, type TeamSolveInput } from '../../src/logic/teamSolve';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const axis = entries(corrected).slice(0, 2);
const roster = ['107001', '107002', '111001'].map(id => data.heroes.find(h => h.id === id)!);
const outfit = [1, 2, 3, 4, 5].map(slot => data.equipment.find(e => e.slot === slot && (slot === 1 || e.set?.id === '11'))!);
const args: TeamSolveInput = { data: { ...data, heroes: roster, equipment: outfit }, hero: roster[0], heroSkills: heroes,
  mainIndex: 0, level: 100, grade: 0, target: DEFAULT_TARGET, component: axis[0].component, axis,
  petMap: {}, onlyMatched: true, backend: 'cpu', passes: 1, beamWidth: 1 };
const current = (): TeamMemberState[] => roster.map(h => ({ heroId: h.id, level: 100, grade: 0,
  pet: null, equipment: outfit.map(e => ({ ...maxChoice(e), level: 1 })) }));

it('只看职业匹配贯穿主控整套、队友首轮、单侧换套和反向复搜，不把职业加成当限制', async () => {
  const restricted = outfit.map(e => ({ ...e, professionName: '赋予' }));
  const limited = { ...args, data: { ...args.data, equipment: restricted }, currentTeam: current() };
  const out = await solveTeam(limited);
  expect(out.search.orderedTeams).toBe(2);
  for (const record of [...out.solutions, ...out.search.lineups]) for (const m of record.team) {
    expect(m.equipment.filter(Boolean), m.heroId).toHaveLength(m.heroId === '107002' ? 5 : 0);
  }
  const all = await solveTeam({ ...limited, onlyMatched: false });
  expect(all.team.every(m => m.equipment.every(Boolean))).toBe(true);
  expect(matchesProfession({ ...outfit[0], professionMatch: { id: '5', bonus: 1 } }, roster[0])).toBe(true);
});

it('保留同条件的原队和换位方案；不改写原队，也不让原队改变普通搜索', async () => {
  const currentTeam = current(), copy = structuredClone(currentTeam);
  const input = { ...args, currentTeam };
  const baseline = await solveTeam(args);
  const result = await solveTeam(input);
  expect(result.search.orderedTeams).toBe(2);
  expect(result.score).toBeGreaterThanOrEqual(baseline.score);
  const selected = result.solutions.filter(r => r.team[0].equipment[0]?.level === 1);
  expect(selected.map(r => r.team[1].heroId).sort()).toEqual(['107002', '111001']);
  const replay = teamReplay({ ...input, axis, targetFor: () => DEFAULT_TARGET, battle: {} });
  expect(selected.find(r => r.team[1].heroId === '107002')!.score).toBe(replay(currentTeam).score);
  expect(currentTeam).toEqual(copy);
});

it('完整装备候选逐个入榜，束搜索半成品不入榜；限定主控武器小池与独立全枚举一致', async () => {
  const choices = data.equipment.filter(e => e.slot === 1).slice(-5).map(e => ({ ...e, professionName: '猛攻' }));
  const input = { ...args, axis, data: { ...args.data, equipment: [...choices, ...outfit.slice(1)] } };
  const out = await solveTeam(input);
  const replay = teamReplay({ ...input, targetFor: () => DEFAULT_TARGET, battle: {} });
  const top = out.team;
  const expected = choices.map(e => {
    const hero = { ...top[0], equipment: [maxChoice(e), ...top[0].equipment.slice(1)] };
    return [e.id, replay([hero, ...top.slice(1)]).score];
  }).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const actual = out.solutions.filter(s => s.team[1].heroId === top[1].heroId)
    .map(s => [s.team[0].equipment[0]?.id, s.score]).sort((a,b) => String(a[0]).localeCompare(String(b[0])));
  expect(actual).toEqual(expected);
  expect(out.solutions.every(s => s.team[0].equipment.every(Boolean))).toBe(true);
  expect(out.solutions.map(s => s.score)).toEqual(out.solutions.map(s => s.score).sort((a, b) => b - a));
});

it('候选池多次压缩后仍保留真实前50，次优队伍不会被配装榜分数线抹掉', async () => {
  const options = Array.from({ length: 126 }, (_, i) => ({ ...outfit[0], id: `trial-${i}`, professionName: '猛攻',
    main: [{ ...outfit[0].main[0], battleInfo: '2001', levels: [{ level: 0, value: i * 10 }] }], entries: [] }));
  const input = { ...args, axis, preparation: { alternate: false, chases: 0 }, data: { ...args.data, equipment: [...options, ...outfit.slice(1)] } };
  const out = await solveTeam(input);
  const replay = teamReplay({ ...input, targetFor: () => DEFAULT_TARGET, battle: {} });
  const expected = options.map(e => {
    const hero = { ...out.team[0], equipment: [maxChoice(e), ...out.team[0].equipment.slice(1)] };
    return replay([hero, ...out.team.slice(1)]).score;
  }).sort((a, b) => b - a);
  // 单侧局部搜索覆盖全部武器，反向站位至少有首名；不假定每套装备都已试过两种顺序。
  expect(out.solutions).toHaveLength(50);
  expect(out.search.lineups).toHaveLength(2);
  for (const [i, solution] of out.solutions.entries()) {
    expect(solution.score).toBeGreaterThanOrEqual(expected[i]);
    expect(solution.score).toBe(replay(solution.team).score);
  }
  expect(out.score).toBe(expected[0]);
});

it('拒绝过期装备、错位套装、重复角色、错误档位和不在候选阶段的奇波', () => {
  for (const change of [
    (team: TeamMemberState[]) => { team[1].equipment[1] = team[1].equipment[2]; },
    (team: TeamMemberState[]) => { team[1].equipment[2]!.star = 99; },
    (team: TeamMemberState[]) => { team[1].heroId = team[2].heroId; },
    (team: TeamMemberState[]) => { team[1].grade = 6; },
    (team: TeamMemberState[]) => { team[1].pet = '500209'; },
    (team: TeamMemberState[]) => { team[0].soul = { id: 'missing', star: 5, level: 100 }; },
  ]) {
    const team = current();
    change(team);
    expect(currentCandidate({ ...args, currentTeam: team }, () => 0, [])).toBeUndefined();
  }
});

it('已有培养与外部推荐只接受合法因子和潜能，保留编辑器空白学习格', () => {
  const builds = read('pet-builds'), pet = '500209';
  const build = { ...defaultPetBuild(builds.pets[pet]), learned: ['', '533012', ''] };
  expect(validPetBuild(builds, pet, build)).toBe(true);
  expect(validPetBuild(builds, pet, { ...build, shiny: true, shinyFactor: '533817' })).toBe(true);
  expect(validPetBuild(builds, pet, { ...build, shiny: true, shinyFactor: '533821' })).toBe(false);
  expect(validPetBuild(builds, '500185', { ...build, shiny: true, shinyFactor: '533821' })).toBe(true);
  expect(validPetBuild(builds, '500185', { ...build, shiny: true, shinyFactor: '533817' })).toBe(false);
  for (const invalid of [{ ...build, learned: ['533012', '533012'] }, { ...build, shinyFactor: '533820' },
    { ...build, shiny: true, learned: ['', '', '', '', '', '', '533012'] },
    { ...build, innate: '533012' }, { ...build, potentials: { 1: 10 } }, { ...build, level: 101 }]) {
    expect(validPetBuild(builds, pet, invalid)).toBe(false);
  }
});
