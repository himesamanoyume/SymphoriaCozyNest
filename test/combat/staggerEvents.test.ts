import { expect, it } from 'vitest';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { solveTeam } from '../../src/logic/teamSolve';
import { parseAxisShare, type AxisEntry } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { bundle, data, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const hero = data.heroes.find(h => h.id === '112001')!;
const skills = compileSkills(hero.id, heroes[hero.id], {}, bundle, 0);
const row = (key: string, options: Partial<AxisEntry> = {}): AxisEntry => ({
  component: skills.flatMap(s => s.damage).find(d => d.key === hero.id + key)!, consume: {}, produce: {}, ...options,
});
const member = (heroId: string) => ({ heroId, grade: 0, level: 100, equipment: [], pet: null });
const head = { ...member(hero.id), soul: { id: '10238', level: 100, star: 5 } };
const base = { data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, soulData: read('soulessence') };
const run = (axis: AxisEntry[], broken = false, canBreak = true) => teamReplay({ ...base, axis, battle: { broken, breakable: canBreak },
  targetFor: () => ({ ...DEFAULT_TARGET, broken, canBreak }) })([head]);
const bonus = (id: string, state: ReturnType<typeof run>['axisResult']['final']) => state?.bonuses.find(b => b.sourceId === id);

it('星决命中后12秒内由主控新破坏，破坏当击不吃效果；已经破坏或不可破的目标不重复触发', () => {
  const axis = [row('13:seg:1'), row('12:seg:1', { delayMs: 12000, breakAfterHit: 1 }), row('01:seg:0', { delayMs: 15000 })];
  const r = run(axis);
  const parts = r.axisResult.rows[1].parts!;
  expect(parts.map(p => [p.result.component.hits, p.snapshot.broken])).toEqual([[1, false], [2, true]]);
  expect(bonus('1901060', parts[0].snapshot)).toBeUndefined();
  expect(bonus('1901060', parts[1].snapshot)?.attributes['1001']).toBe(3000);
  expect(bonus('11200113', parts[1].snapshot)?.attributes['1001']).toBe(3200);
  expect(bonus('11200113', r.axisResult.final)).toBeUndefined();
  expect(bonus('1901060', r.axisResult.final)).toBeDefined();
  for (const other of [run(axis, true), run(axis, false, false)]) {
    expect(bonus('1901060', other.axisResult.final)).toBeUndefined();
    expect(other.axisResult.rows[1].parts).toHaveLength(1);
  }
  const late = run([axis[0], { ...axis[1], delayMs: 12001 }]);
  expect(bonus('11200113', late.axisResult.final)).toBeUndefined();
  expect(bonus('1901060', late.axisResult.final)).toBeDefined();
});

it('趁胜追击在架势恢复时同时清除准备层和主控层，重复破坏不沿用旧层', () => {
  const axis = [row('13:seg:1', { produce: { 雷: 2 } }), row('13:mark:雷', { consume: { 雷: 2 } }),
    row('01:seg:0', { breakAfterHit: 1 }), row('01:seg:0'), row('01:seg:0', { restoreBefore: true, breakAfterHit: 1 }), row('01:seg:0')];
  const result = teamReplay({ ...base, axis, battle: { broken: false }, targetFor: () => DEFAULT_TARGET })([head, member('111001')]);
  expect(result.ctx.mods.breakNonOverload).toBeGreaterThan(0);
  const [before, after, next] = [3, 4, 5].map(i => result.axisResult.rows[i].snapshot!);
  expect(before.mods.breakNonOverload).toBeGreaterThan(20);
  expect(after.broken).toBe(false);
  expect(next.broken).toBe(true);
  expect(next.mods.breakNonOverload).toBeUndefined();
  expect(result.axisResult.rows[4].note).toContain('清除');
});

it('架势效率分开记录叠层、满层刷新和到期重入，不反推目标已破', () => {
  const group = (delayMs: number) => [row('12:seg:1', { produce: { 雷: 2 }, delayMs }), row('01:4'), row('01:cost:2:mark:雷')];
  const axis = [...group(0), ...group(1000), ...group(2000), ...group(24000)];
  const r = teamReplay({ ...base, axis, battle: { broken: false }, targetFor: () => DEFAULT_TARGET })([{ ...head, grade: 4 }]);
  expect(r.stagger[0].windows?.map(w => [w.start, w.end, w.stacks])).toEqual([[0, 24, 2], [1, 25, 3], [3, 27, 3], [27, 51, 2]]);
  expect(r.axisResult.rows.every(r => !r.snapshot?.broken)).toBe(true);
});

it('事件随输出轴往返，未命中和非法编号不生效，批量与逐行回放一致', async () => {
  const saved = { ...corrected, heroId: hero.id, segments: [{ ...corrected.segments[0], componentKey: '11200113:seg:1', breakAfterHit: 1, delayMs: 0, restoreBefore: true }] };
  const entries = resolveAxis(parseAxisShare(saved)!.segments, skills).axisEntries;
  expect(entries[0]).toMatchObject({ breakAfterHit: 1, restoreBefore: true, delayMs: 0 });
  for (const n of [-1, 0, 0.5, Infinity]) expect(parseAxisShare({ ...saved, segments: [{ ...saved.segments[0], breakAfterHit: n }] })).toBeNull();
  expect(run([row('13:mark:雷', { breakAfterHit: 1 })]).axisResult.final?.broken).toBe(false);
  expect(run([row('01:seg:0', { breakAfterHit: 2 })]).axisResult.final?.broken).toBe(false);
  const input = { ...base, axis: [...entries, row('01:seg:0')], data: { ...data, heroes: data.heroes.filter(h => [hero.id, '102001', '111001'].includes(h.id)), equipment: [] },
    soulData: { ...base.soulData, items: { '10238': base.soulData.items['10238'] } }, level: 100, grade: 0, component: entries[0].component,
    target: DEFAULT_TARGET, onlyMatched: false, battle: { broken: false }, targetFor: () => DEFAULT_TARGET };
  const solve = await solveTeam({ ...input, passes: 1, backend: 'cpu' });
  const replay = teamReplay(input);
  expect(solve.team[0].soul?.id).toBe('10238');
  for (const solution of solve.solutions) expect(replay(solution.team).score).toBe(solution.score);
});
