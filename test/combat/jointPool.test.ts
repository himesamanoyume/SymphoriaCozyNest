import { expect, it } from 'vitest';
import { teamReplay } from '../../src/combat/replayTeam';
import { jointPool } from '../../src/combat/optimizer/jointPool';
import { solveTeam, type TeamMemberState } from '../../src/logic/teamSolve';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const [hero, first, second] = ['107001', '107002', '111001'].map(id => data.heroes.find(h => h.id === id)!);
const equipment = data.equipment.filter(e => e.slot === 1).slice(-2).map(e => ({ ...e, professionName: '猛攻' }));
const catalog = { ...data, heroes: [hero, first, second], equipment };
const pets = read('pet-skills'), souls = read('soulessence');
const petMap = { '500039': pets['500039'], '500140': pets['500140'] };
const soulData = { ...souls, items: { '10197': souls.items['10197'] } };
const axis = [{ ...entries(corrected)[2], consume: { 火: 1 } }];
const input = { data: catalog, hero, heroSkills: heroes, level: 100, grade: 0, mainIndex: 1, onlyMatched: true,
  target: DEFAULT_TARGET, component: axis[0].component, axis, petMap, petBuildData: { ...read('pet-builds'), factors: [], pools: {} },
  soulData, preparation: { alternate: false, chases: 0 } };

it('站位、两件主控装备、三槽灵子、三槽奇波与实付火印记联合比较，前50与逐项穷举一致', async () => {
  const solve = await solveTeam({ ...input, backend: 'cpu', passes: 1, beamWidth: 1 });
  const replay = teamReplay({ ...input, targetFor: () => DEFAULT_TARGET, battle: {} });
  const member = (heroId: string, i: number): TeamMemberState => ({ heroId, level: 100, grade: 0,
    equipment: Array(5).fill(null), pet: [null, '500039', '500140'][i % 3],
    soul: i >= 3 ? { id: '10197', level: 100, star: 5 } : null });
  const expected = [];
  const visibleKey = (team: TeamMemberState[]) => JSON.stringify(team.map(m => [m.heroId, m.pet]));
  const groups = new Map<string, number[]>();
  for (const [a, b] of [[first, second], [second, first]]) for (const item of equipment) {
    for (let n = 0; n < 216; n++) {
      const main = member(hero.id, Math.floor(n / 6) % 6);
      main.equipment[0] = { id: item.id, level: item.maxLevel, quality: item.quality.at(-1)!.grade, star: item.maxStar };
      const team = [member(a.id, n % 6), main, member(b.id, Math.floor(n / 36))];
      const result = replay(team);
      const value = [result.coverage, result.score];
      expected.push(value);
      const prior = groups.get(visibleKey(team));
      if (!prior || value[0] > prior[0] || (value[0] === prior[0] && value[1] > prior[1])) groups.set(visibleKey(team), value);
    }
  }
  expected.sort(([a, x], [b, y]) => b - a || y - x);
  expect(solve.search.jointTrials).toBe(864);
  expect(solve.solutions.map(r => [r.coverage, r.score])).toEqual(expected.slice(0, 50));
  expect(solve.team).toEqual(solve.solutions[0].team);
  // 先按页面能看到的角色与奇波分组再取前 50，不能只对原始配装前 50 去重。
  const cards = solve.recommendations;
  expect(cards.map(r => [r.coverage, r.score])).toEqual([...groups.values()].sort(([a, x], [b, y]) => b - a || y - x).slice(0, 50));
  expect(new Set(cards.map(r => visibleKey(r.team))).size).toBe(50);
  expect(cards[0]).toEqual(solve.solutions[0]);
  for (const [i, card] of cards.entries()) {
    expect(card.rank).toBe(i + 1);
    expect([card.coverage, card.score]).toEqual(groups.get(visibleKey(card.team)));
    const actual = replay(card.team);
    expect(card.score).toBe(actual.score);
    expect(card.missingMarks).toEqual(actual.axisResult.missing);
  }
  expect(solve.search.lineups.map(r => [r.coverage, r.score])).toEqual([expected[0], expected[0]]);
  const key = (team: TeamMemberState[]) => team.map(m => [m.heroId, m.pet, m.soul?.id, m.equipment[0]?.id].join(':')).join('|');
  expect(new Set(solve.solutions.map(s => key(s.team))).size).toBe(50);
  const firstPlace = replay(solve.team);
  expect(firstPlace.score).toBe(solve.score);
  expect(firstPlace.coverage).toBe(1);
  for (const solution of solve.solutions) {
    const actual = replay(solution.team);
    expect(actual.score).toBe(solution.score);
    expect(actual.opening.火).toBeGreaterThanOrEqual(1);
    if (actual.ctx.support?.petPaid) expect(solution.team.filter(m => m.pet === '500140')).toHaveLength(2);
  }
}, 20000);

it('同名奇波按各自 ID 参选，推荐卡片按可见的名字合并且不影响配装榜', async () => {
  const sameName = { ...petMap, '500140': { ...petMap['500140'], name: petMap['500039'].name } };
  const out = await solveTeam({ ...input, petMap: sameName, backend: 'cpu', passes: 1, beamWidth: 1 });
  expect(out.search.jointTrials).toBe(864);
  expect(out.solutions).toHaveLength(50);
  // 两种站位，每个位置可为空或携带同名奇波。
  expect(out.recommendations).toHaveLength(2 * 2 ** 3);
  expect(out.recommendations[0]).toEqual(out.solutions[0]);
  expect(new Set(out.recommendations.map(r => r.team.map(m => `${m.heroId}:${!!m.pet}`).join('|'))).size).toBe(16);
}, 20000);

it('超出预算整批跳过，不按站位顺序截取前缀，也不生成任何培养方案', () => {
  const trials = jointPool({ ...input, pairs: [[first, second], [second, first]], pets: Object.keys(petMap),
    souls: [{ id: '10197', level: 100, star: 5 }], gradeOf: () => 0, buildFor: () => { throw Error('不应调用'); } }, 863);
  expect(trials).toEqual([]);
});
