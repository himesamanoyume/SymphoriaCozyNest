import { expect, it } from 'vitest';
import { parseAxisShare } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { solveTeam } from '../../src/logic/teamSolve';
import { teamReplay } from '../../src/combat/replayTeam';
import { favorabilityOf } from '../../src/combat/rules/favorability';
import { data, entries, heroes } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const hero = data.heroes.find(h => h.id === corrected.heroId)!;
const axis = entries(corrected).slice(0, 3);
const input = { data: { ...data, equipment: [], heroes: data.heroes.filter(h => [hero.id, '199008', '102001'].includes(h.id)) },
  hero, axis, mainIndex: 0, petMap: {}, heroSkills: heroes, battle: {}, targetFor: () => DEFAULT_TARGET,
  level: 100, grade: 0, onlyMatched: false, target: DEFAULT_TARGET, component: axis[0].component, heroGrades: { '199008': 2 } };
const favorability = { [hero.id]: 10, '199008': 0 };

it('好感度按角色保存；0 级不回退到 1 级，星临者没有好感档，非法等级拒绝导入', () => {
  expect(parseAxisShare({ ...corrected, favorability })?.favorability).toEqual(favorability);
  for (const invalid of [null, [], { bad: 1 }, ...[-1, 11, 2.5, '1', NaN].map(n => ({ [hero.id]: n }))]) {
    expect(parseAxisShare({ ...corrected, favorability: invalid })).toBeNull();
  }
  expect(favorabilityOf(data.heroes.find(h => h.id === '199001')!, { '199001': 10 })).toBe(0);
  const team = [{ heroId: hero.id, level: 100, grade: 0, pet: null, equipment: [] }];
  const run = (level?: number) => teamReplay({ ...input, favorability: level === undefined ? undefined : { [hero.id]: level } })(team);
  const old = run(), zero = run(0), full = run(10);
  expect(old.score).toBe(run(1).score);
  expect(old.stats.totals['1'] - zero.stats.totals['1']).toBe(6);
  expect(full.stats.totals['1'] - old.stats.totals['1']).toBe(12);
  expect(full.stats.totals['5'] - old.stats.totals['5']).toBe(110);
  expect(full.score).toBeGreaterThan(old.score);
});

it('好感度同时作用于主控和枫糖交接；队友换位后批量、页面与独立复算相同', async () => {
  const out = await solveTeam({ ...input, favorability, backend: 'cpu', passes: 1 });
  const replay = teamReplay({ ...input, favorability }), page = teamReplay({ ...input, favorability }, 'page');
  expect(out.search.lineups).toHaveLength(2);
  for (const solution of out.search.lineups) {
    const result = replay(solution.team);
    expect(result.score).toBe(solution.score);
    expect(page(solution.team).score).toBe(solution.score);
    const full = teamReplay({ ...input, favorability: { ...favorability, '199008': 10 } })(solution.team);
    const transfer = (r: typeof result) => r.ctx.bundles.find(b => b.sourceId === '19900801')!.attributes['2001'];
    expect(transfer(full) - transfer(result)).toBeCloseTo(18 * 0.08);
  }
});
