import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { axisFacts } from '../../src/combat/engine/axisFacts';
import { DEFAULT_TARGET, computeDamage } from '../../src/logic/damage';
import { data, heroes, bundle, read } from './fixtures/data';

const soulData = read('soulessence');
function setup(id = '108003', level = 12) {
  const hero = data.heroes.find(h => h.id === id)!;
  const skills = compileSkills(id, heroes[id], { '10800322': level }, bundle, 0);
  const components = skills.flatMap(s => [...s.damage, ...s.legacyDamage ?? []]);
  const row = (el: number) => ({ component: components.find(d => d.nativeElementId === el)!, hits: 5, produce: {}, consume: {} });
  const run = (axis: ReturnType<typeof row>[]) => teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, axis,
    soulData, battle: {}, targetFor: () => DEFAULT_TARGET })([{ heroId: id, grade: 0, level: 100, pet: null, equipment: [],
      soul: { id: '10018', star: 5, level: 100 } }]);
  return { row, run };
}

it('米蒂精准防御只派生一轮本级反击球，普通蓄力、孤立及重复放电不能冒充反击', () => {
  for (let level = 1; level <= 12; level++) {
    const { run, row } = setup('108003', level);
    const counter = row(108003024), ball = row(108003026);
    const auto = run([counter]), manual = run([counter, ball]);
    expect(auto.axisResult.rows.map(r => [r.component.nativeElementId, r.component.hits])).toEqual([[108003024, 1], [108003026, 12]]);
    expect(auto.axisResult.rows[1].component.ratio).toBeCloseTo(8 + (level - 1) * 0.8);
    expect(auto.axisResult.rows[1].derived).toBe('闪电球');
    expect(auto.score).toBe(manual.score);
    expect(auto.echo.carries).toEqual([]);
    expect(axisFacts(manual.axisResult.rows).castsByKind).toEqual({ 精准防御: 1 });
    const forged = { ...ball, consume: { 水: 1 }, produce: { 雷: 3 } };
    const result = run([forged, counter, forged, forged, row(108003126), forged]);
    expect(result.blockedRows.map(b => b.line)).toEqual([1, 4, 6]);
    expect(result.axisResult.production).toEqual({});
    expect(result.axisResult.consumption).toEqual({});
  }
});

it('米蒂满蓄先产一雷再判飞行试验，三箭后叠满；弱球和放电不能补层', () => {
  const { run, row } = setup();
  for (const [el, stacks] of [[108003125, 1], [108003126, 3]]) for (const 雷 of [1, 2]) {
    const start = { ...row(108003155), produce: { 雷 } };
    const expected = 雷 >= 2 || el===108003126 ? stacks : 0;
    const out = run([start, row(el)]);
    expect(out.axisResult.final!.bonuses.find(b => b.sourceId === '1900400')?.stacks ?? 0).toBe(expected);
    expect(out.axisResult.rows[1].snapshot!.panel['58'] ?? 0).toBe(0);
    for (const r of out.axisResult.rows.slice(2)) {
      expect(r.snapshot!.panel['58'] ?? 0).toBe(expected * 560);
      expect(r.parts).toHaveLength(1);
      const hit = (bonus: number) => computeDamage(r.component, { 1: 1000, '21:301': bonus }, 100, DEFAULT_TARGET).expected;
      expect(hit(5000)).toBe(hit(0));
    }
  }
  expect(run([{ ...row(108003140), produce: { 雷: 2 } }, row(108003126)]).axisResult.final!.bonuses
    .find(b => b.sourceId === '1900400')?.stacks).toBe(1);
});

it('寒悠悠第一段四击叠四层，自动及手填焰火引爆均不冒充第五次重击命中', () => {
  const { run, row } = setup('101003');
  const start = { ...row(101003033), produce: { 雷: 2 } };
  for (const end of [[], [row(101003110)]]) {
    const out = run([start, row(101003104), ...end]);
    expect(out.axisResult.final!.bonuses.find(b => b.sourceId === '1900400')?.stacks).toBe(4);
    expect(out.axisResult.rows[2].parts).toHaveLength(1);
  }
});
