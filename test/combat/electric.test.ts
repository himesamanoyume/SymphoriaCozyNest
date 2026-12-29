import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { axisFacts } from '../../src/combat/engine/axisFacts';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { bundle, data, heroes } from './fixtures/data';
const id = '108003', hero = data.heroes.find(h => h.id === id)!;
function setup(grade = 0, lv = 12) {
  const all = compileSkills(id, heroes[id], { '10800301': lv }, bundle, grade).flatMap(s => s.damage);
  const row = (el: number) => ({ component: all.find(d => d.nativeElementId === el)!, consume: {}, produce: {}, hits: 5 });
  const run = (...elements: number[]) => teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, axis: elements.map(row),
    battle: {}, targetFor: () => DEFAULT_TARGET })([{ heroId: id, grade, level: 100, equipment: [], pet: null }]);
  return { run, row };
}
const weak = 108003125, full = 108003126, ball = 108003129, echo = 108003155, ult = 108003136;

it('闪电球由对应蓄力命中派生，有手填就不重复，弱球六跳和强球十二跳均不是再次施放重击', () => {
  for (let lv = 1; lv <= 12; lv++) {
    const { run, row } = setup(0, lv);
    const result = run(weak, full).axisResult;
    expect(result.rows.map(r => r.component.hits)).toEqual([1, 6, 1, 12]);
    expect(result.rows[1].component.ratio).toBeCloseTo(8 + (lv - 1) * 0.8);
    expect(axisFacts(result.rows).castsByKind).toEqual({ 重击: 2 });
    expect(run(weak, 108003127, full, ball).axisResult.total).toBe(result.total);
    expect(row(ball).component.secondary).toBe(true);
    expect(run(weak, ball).axisResult.rows.at(-1)?.blocked).toBeTruthy();
  }
});

it('蓄电只被下一次满蓄力消耗，追猎在命中后生效，不把目标人数当作箭数，额外箭不复制本体直伤', () => {
  const { run } = setup(6);
  const result = run(echo, weak, full, full);
  expect(result.energy.knownRecovery).toBe(6);
  expect(result.axisResult.production).toEqual({ 雷: 1 });
  const shots = result.axisResult.rows.filter(r => r.component.nativeElementId === full);
  expect(shots.map(r => r.component.hits)).toEqual([1, 1]);
  expect(shots[0].snapshot!.mods.resistanceReduction).toBeUndefined();
  expect(shots[1].snapshot!.mods.resistanceReduction).toEqual({ 雷: 18 });
  expect(result.axisResult.rows[1].snapshot!.panel['58']-shots[0].snapshot!.panel['58']).toBe(2000);
  expect(shots[0].snapshot!.panel['58']).toBe(shots[1].snapshot!.panel['58']);
  expect(result.axisResult.rows.filter(r => r.component.nativeElementId === ball)).toHaveLength(4);
  expect(run(echo, full, ball, ball, ball).axisResult.total).toBe(run(echo, full).axisResult.total);
  expect(run(echo, full, ball, ball, ball, ball).axisResult.rows.at(-1)?.blocked).toBeTruthy();
  expect(run(108003132, full).axisResult.production).toEqual({});
});

it('四定弦只在满蓄子动作授强度和清许可，保留手填低档，不提前消费蓄电', () => {
  for (const grade of [3, 4]) {
    const { run } = setup(grade);
    const result = run(ult, 108003124, weak, full).axisResult;
    expect(result.rows.filter(r => r.note?.includes('缩短蓄力')).map(r => r.component.nativeElementId)).toEqual(grade === 4 ? [full] : []);
    expect(result.rows[1].snapshot!.panel['1229'] ?? 0).toBe(0);
    expect(!!result.rows[2].blocked).toBe(grade===4);
    expect(result.rows.find(r=>r.component.nativeElementId===full)!.snapshot!.panel['1229']??0).toBe(grade===4?1500:0);
    expect(result.rows.filter(r => r.component.nativeElementId === ball)).toHaveLength(3);
  }
});

it('四定弦满蓄起手授予强度，星携二定弦不由格挡或合击触发', () => {
  const { run } = setup(4);
  const result = run(ult, full).axisResult;
  expect(result.rows[1].snapshot!.panel['1229']).toBe(1500);
  expect(result.rows[2].snapshot!.panel['1229']).toBe(1500);
  expect(run(108003024).axisResult.final!.mods.resistanceReduction).toBeUndefined();
  expect(run(108003140).axisResult.final!.mods.resistanceReduction).toEqual({ 雷: 15 });
});
