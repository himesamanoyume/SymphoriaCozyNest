import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { bundle, data, heroes } from './fixtures/data';
import type { AxisEntry } from '../../src/logic/axis';

function setup(id: string, grade = 0) {
  const hero = data.heroes.find(h => h.id === id)!;
  const all = compileSkills(id, heroes[id], {}, bundle, grade).flatMap(s => s.damage.filter(d => !d.reference));
  const row = (key: string): AxisEntry => {
    const component = all.find(d => d.key === id + key)!;
    expect(component, key).toBeDefined();
    return { component, hits: 5, consume: {}, produce: {} };
  };
  const group = (block: string) => all.filter(d => d.block === id + block).map(d => row(d.key.slice(6)));
  const run = (axis: AxisEntry[]) => teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, axis,
    battle: {}, targetFor: () => DEFAULT_TARGET })([{ heroId: id, grade, level: 100, equipment: [], pet: null }]);
  return { row, run, group };
}

it('炽腾只授权一次派生，只有实际执行的连续戳刺回能，末段后才有穿透', () => {
  const { run, group, row } = setup('108001', 6);
  const heavy = group('01:2'), echo = group('12:0');
  expect(heavy.map(r => r.component.hits)).toEqual([6, 6, 3, 1]);
  const result = run([...echo, ...heavy, ...heavy, row('01:seg:1')]);
  expect(result.energy.knownRecovery).toBe(15);
  expect(result.axisResult.rows.filter(r => r.blocked)).toHaveLength(4);
  expect(result.axisResult.rows.filter(r => r.blocked).every(r => r.damage === 0 && !r.parts?.length)).toBe(true);
  expect(result.axisResult.rows[echo.length + 3].snapshot!.panel['29'] ?? 0).toBe(0);
  expect(result.axisResult.final!.panel['29']).toBe(2000);
  expect(result.axisResult.final!.panel['1229']).toBe(400);
  expect(result.axisResult.production).toEqual({ 风: 1 });
  expect(run([row('12:1'), ...heavy]).axisResult.rows[1].blocked).toBeTruthy();
});

it('普攻第五段后的火印记实付才给炽腾，派生后的再付款不能刷新许可', () => {
  const { run, row, group } = setup('108001');
  const fifth = row('01:seg:5'), mark = row('01:mark:火'), heavy = group('01:2');
  expect(run([fifth, mark, ...heavy]).axisResult.total).toBe(run([fifth]).axisResult.total);
  const result = run([{ ...fifth, produce: { 火: 2 } }, mark, ...heavy, mark, ...heavy]);
  expect(result.axisResult.paid).toEqual({ 火: 2 });
  expect(result.axisResult.rows.filter(r => r.blocked)).toHaveLength(heavy.length);
  expect(result.energy.knownRecovery).toBe(3);
  const rejected = run([{ ...row('01:seg:1'), produce: { 火: 2 } }, ...heavy, mark, row('01:mark:火:burn')]);
  expect(rejected.axisResult.paid).toEqual({});
  expect(rejected.axisResult.rows.slice(1).every(r => !r.damage)).toBe(true);
  const repeated = run([{ ...fifth, produce: { 火: 2 } }, mark, mark]);
  expect(repeated.axisResult.paid).toEqual({ 火: 1 });
});

it('夏儿星鸣末段后加攻，勇毅消耗一次，不因投枪分组或目标数重复恢复', () => {
  const { run, group, row } = setup('109002', 4);
  const echo = group('12:0'), spear = group('01:3');
  expect(spear.map(r => r.component.nativeElementId)).toEqual([109002136, 109002339, 109002377]);
  expect(run([echo[0]]).axisResult.final!.panel['1001'] ?? 0).toBe(0);
  const result = run([...echo, ...spear, ...spear]);
  expect(result.axisResult.rows[echo.length].snapshot!.panel['1001']).toBe(2000);
  expect(result.axisResult.rows.filter(r => r.skipped)).toHaveLength(3);
  expect(result.energy.knownRecovery).toBe(3);
  expect(run([row('12:1'), ...spear]).axisResult.rows[1].skipped).toBeTruthy();
});

it('涂山小玉极限反击按击累计缘结值，跨越阈值后才强化，不让强化重击自给前置', () => {
  const { run, group } = setup('101010', 1);
  const counter = group('21:1')[0], enhanced = group('01:3');
  expect(run([counter, ...enhanced]).axisResult.rows.at(-1)?.blocked).toBeTruthy();
  const r = run([counter, counter, counter, counter, ...enhanced]).axisResult;
  expect(r.rows[3].parts?.map(p => p.result.component.hits)).toEqual([1, 7]);
  expect(r.rows[3].parts?.map(p => p.snapshot.panel['1229'] ?? 0)).toEqual([0, 2500]);
  expect(r.rows.at(-1)?.skipped).toBeUndefined();
  expect(r.final!.panel['21']).toBe(2000);
  expect(run([...group('13:0'), ...enhanced]).axisResult.valid).toBe(true);
});
