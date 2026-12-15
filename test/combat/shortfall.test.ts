import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { shortfallText } from '../../src/combat/engine/shortfall';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { solveTeam } from '../../src/logic/teamSolve';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import type { AxisEntry } from '../../src/logic/axis';
import { data, bundle, heroes, entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const main = (heroId: string, grade = 0) => ({ heroId, grade, level: 100, pet: null, equipment: [] });
const setup = (id: string, grade = 0) => {
  const skills = compileSkills(id, heroes[id], {}, bundle, grade);
  const row = (suffix: string): AxisEntry => {
    const component = skills.flatMap(s => s.damage).find(d => !d.reference && (d.key === id + suffix || d.block === id + suffix))!;
    expect(component, suffix).toBeDefined();
    return { component, consume: {}, produce: {}, hits: 5 };
  };
  const input = { data, hero: data.heroes.find(h => h.id === id)!, heroSkills: heroes, mainIndex: 0, battle: {}, petMap: {}, targetFor: () => DEFAULT_TARGET };
  const run = (axis: AxisEntry[]) => teamReplay({ ...input, axis })([main(id, grade)]);
  return { row, run, input };
};

it('只补实际可付款的费用，保留无效前置，火附伤和炽腾授权按同一轴重放，不改变原账本', () => {
  const { row, run } = setup('108001');
  const mark = row('01:mark:火'), fifth = row('01:seg:5'), heavy = row('01:2');
  const axis = [mark, fifth, mark, heavy];
  const r = run(axis), funded = run([mark, { ...fifth, produce: { 火: 1 } }, mark, heavy]);
  expect(r.shortfall?.actual).toBe(r.score);
  expect(r.shortfall?.funded).toBe(funded.score);
  expect(r.shortfall?.lines.map(l => [l.line, l.supplied])).toEqual([[3, { 火: 1 }], [4, {}]]);
  expect(r.shortfall?.blocked.map(b => b.line)).toEqual([1]);
  expect(r.shortfall!.lines[0].funded).toBe(funded.axisResult.rows[2].damage + funded.axisResult.rows[3].damage);
  expect(r.axisResult.paid).toEqual({});
  expect(r.axisResult.rows.some(t => t.supplied)).toBe(false);
  expect(funded.shortfall).toBeUndefined();
  expect(shortfallText(r.shortfall!)).toContain('不参与排序');
  expect(fifth.produce).toEqual({});
});

it('补印不触发获得事件；小玉六定弦先足额实付再返印，部分付款不返', () => {
  const { row } = setup('101010', 6);
  const axis = [row('13:0'), row('01:5'), { ...row('01:mark:风'), consume: { 风: 2 } }];
  const actual = mainLedger(axis, { 风: 1 }, '101010', 6);
  const funded = mainLedger(axis, { 风: 1 }, '101010', 6, undefined, undefined, undefined, 'funded');
  expect(actual.paid).toEqual({ 风: 1 });
  expect(actual.gained).toEqual({ 光: 1 });
  expect(funded.paid).toEqual({ 风: 2 });
  expect(funded.gained).toEqual({ 光: 1, 风: 1 });
  expect(funded.rows.at(-1)?.supplied).toEqual({ 风: 1 });
});

it('补印对照只回放获选配装，不替代双榜实际总分，未满足时也与页面一致', async () => {
  const { input } = setup(corrected.heroId);
  const axis = entries(corrected);
  const args = { ...input, axis, data: { ...data, heroes: data.heroes.filter(h => [corrected.heroId, '108003', '101003'].includes(h.id)), equipment: [] },
    target: DEFAULT_TARGET, component: axis[0].component, level: 100, grade: 0, onlyMatched: false };
  const out = await solveTeam({ ...args, passes: 1, backend: 'cpu' });
  const replay = teamReplay(args, 'page')(out.team);
  expect(out.shortfall).toEqual(replay.shortfall);
  expect(out.shortfall!.difference).toBeGreaterThan(0);
  expect(out.shortfall!.lines.reduce((sum, l) => sum + l.difference, 0)).toBe(out.shortfall!.difference);
  expect(out.solutions[0].score).toBe(out.shortfall!.actual);
  expect(out.search.lineups[0].score).toBe(out.score);
  expect(out.coverage).toBeLessThan(1);
});
