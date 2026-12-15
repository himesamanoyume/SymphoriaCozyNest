import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { solveTeam } from '../../src/logic/teamSolve';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import type { AxisEntry } from '../../src/logic/axis';
import { data, heroes, bundle, entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const member = (heroId: string, grade = 0) => ({ heroId, grade, level: 100, pet: null, equipment: [] });
const main = member(corrected.heroId);
const base = { data, hero: data.heroes.find(h => h.id === main.heroId)!, mainIndex: 0, heroSkills: heroes, petMap: {}, targetFor: () => DEFAULT_TARGET, battle: {} };
const row = (delayMs?: number, ice = 0): AxisEntry => ({ ...entries(corrected)[0], delayMs, consume: ice ? { 冰: ice } : {}, produce: {} });
const run = (axis: AxisEntry[], grade: number) => teamReplay({ ...base, axis })([main, member('101014', grade)]);

it('准备期冲击与跨阶段周期共用奇偶计数，到账前不能支付，既不加主控命中也不借未来产出', () => {
  for (const grade of [0, 1, 2, 4]) {
    const opening = grade >= 4 ? 3 : 2;
    const r = run([row(0, opening), row(2999, 1), row(1, 1), row(3000, 1), row(12000), row(3000)], grade);
    expect(r.axisResult.rows.map(t => t.before.冰)).toEqual([opening, 0, grade >= 2 ? 1 : 0, grade >= 2 ? 0 : 1, 2, 2]);
    expect(r.axisResult.rows.flatMap(t => t.impacts ?? []).map(t => t.time)).toEqual([3, 6, 9, 12, 15, 18]);
    expect(r.axisResult.gained).toEqual({ 冰: 3 });
    expect(r.ctx.memberLayerInputs[0].marksGained).toBe(0);
    expect(r.axisResult.missing).toEqual({ 冰: 2 });
    expect(r.energy.knownRecovery).toBe(grade >= 2 ? 14 : grade ? 12 : 0);
    expect(r.energy.supports[0].knownRecovery).toBe(r.energy.knownRecovery);
    expect(r.axisResult.rows[2].note).toContain('第1轮冲击');
    expect(run([row()], grade).axisResult.gained).toEqual({});
  }
});

it('六定弦魂影在第三秒起叠至三层，末轮后24秒到期，满库存溢出不触发主控获得', () => {
  const r = run([row(2999), row(1), row(15000), row(23999), row(1)], 6);
  expect(r.axisResult.rows.map(t => t.snapshot?.mods.defenseReduction ?? 0)).toEqual([4, 12, 12, 12, 0]);
  expect(r.axisResult.overflow).toEqual({ 冰: 1 });
  expect(r.axisResult.gained).toEqual({ 冰: 2 });
  expect(r.axisResult.rows[2].note).toContain('溢出');
  expect(r.axisResult.rows[1].changes?.some(c => c.source?.member === 1 && c.before === 1 && c.after === 3)).toBe(true);
  expect(r.axisResult.rows[1].snapshot?.modifiers.filter(m => m.sourceId === 'grade:101014:6')).toMatchObject([{ stacks: 3, value: 12 }]);
});

it('星临者复制队友周期的最近到账属性；同一库存不同站位和来源求解不串用', async () => {
  const traveler = member('199001');
  const skill = compileSkills(traveler.heroId, heroes[traveler.heroId], {}, bundle, 0).find(s => s.id === '19900122')!;
  const component = skill.damage.find(d => d.key === '19900122:cast')!;
  const basic = compileSkills(traveler.heroId, heroes[traveler.heroId], {}, bundle, 0)[0].damage.find(d => d.nativeSkillId === '19900101')!;
  const axis = [{ component, delayMs: 3000, consume: {}, produce: {} }, { component: basic, delayMs: 3000, consume: { 冰: 5 }, produce: {} }];
  const input = { ...base, hero: data.heroes.find(h => h.id === traveler.heroId)!, axis, component, grade: 0, level: 100, onlyMatched: false,
    data: { ...data, equipment: [], heroes: data.heroes.filter(h => [traveler.heroId, '101014', '102001', '101003'].includes(h.id)) },
    heroGrades: { '101014': 6 }, target: DEFAULT_TARGET };
  const check = teamReplay(input, 'page');
  const result = check([traveler, member('101014', 6), member('102001')]);
  expect(result.axisResult.rows[0].resources?.gained).toEqual({ 冰: 1 });
  expect(result.axisResult.rows[1].before.冰).toBe(5);
  const out = await solveTeam({ ...input, passes: 1, backend: 'cpu' });
  expect(out.coverage).toBe(1);
  expect(out.energy).toEqual(check(out.team).energy);
  for (const item of out.search.lineups) expect(item.coverage).toBe(check(item.team).coverage);
});
