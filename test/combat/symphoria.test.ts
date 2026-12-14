import { expect, it } from 'vitest';
import { computeStats } from '../../src/logic/stats';
import { evaluateAxis } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { data, entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const hero = data.heroes.find(h => h.id === '107001')!;
const axis = entries(corrected);
function run(grade: number, rows = axis, wind = 4) {
  const stats = computeStats(data, hero, { level: 100, grade, favorability: 1, equipment: [] }, [], null, [], { eventAxis: true });
  return evaluateAxis(rows, stats.totals, 100, () => DEFAULT_TARGET, {}, { 风: wind, 木: 4 }, undefined, { stats });
}
it('风语十层后才有风息；六次绽放本体与六次印记超限分开', () => {
  const result = run(0);
  expect(result.rows[11].snapshot?.overloadDamage).toBe(0);
  expect(result.rows[12].snapshot?.overloadDamage).toBe(18);
  expect(result.rows[12].before).toEqual({ 风: 5, 木: 5 });
  const blooms = result.rows.filter(r => r.derived === '绽放');
  expect(blooms).toHaveLength(6);
  expect(blooms.every(r => r.component.ratio === 168 && r.component.element === '木' && r.targets === 5)).toBe(true);
  expect(result.rows.filter(r => r.component.mark?.skillId === '10700101')).toHaveLength(6);
  expect(result.rows.at(-1)?.after).toEqual({ 风: 0, 木: 0 });
  expect(run(0, axis.slice(2, 7)).final?.overloadDamage).toBe(0);
  expect(run(0, axis.slice(17)).rows.some(r => r.derived === '绽放')).toBe(false);
});
it('自动产风与手填产风不重复；手填绽放不再派生第二次', () => {
  const rows = structuredClone(axis);
  rows[11].produce = {};
  rows.splice(20, 0, { component: rows[19].component.bloom!, hits: 5, consume: {}, produce: {} });
  const result = run(0, rows);
  expect(result.production).toEqual({ 风: 1, 木: 1 });
  expect(result.rows.filter(r => r.component.nativeElementId === 107001285)).toHaveLength(6);
});
it('定弦 1、2、4、6 分别修正超限、风息、额外木超限和重击会心', () => {
  expect(run(1).rows[0].snapshot?.overloadDamage).toBe(12);
  const two = run(2);
  expect(two.rows[12].snapshot!.panel['229'] - two.rows[0].snapshot!.panel['229']).toBeCloseTo(150, 3);
  expect(run(3).rows.some(r => r.derived === '光隙透影')).toBe(false);
  const four = run(4);
  expect(four.rows.filter(r => r.derived === '光隙透影')).toHaveLength(1);
  expect(four.paid).toEqual({ 风: 5, 木: 6 });
  expect(four.rows[17].after).toEqual({ 风: 3, 木: 3 });
  const swapped = [...axis];
  [swapped[15], swapped[16]] = [swapped[16], swapped[15]];
  expect(run(4, swapped).paid).toEqual(four.paid);
  expect(run(4, axis.slice(12, 17), 0).rows.some(r => r.derived === '光隙透影')).toBe(false);
  expect(run(6).final?.panel['231']).toBe(2000);
});
