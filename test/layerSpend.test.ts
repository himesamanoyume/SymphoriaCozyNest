import { expect, it } from 'vitest';
import { axisFacts, mainLedger, withReceipts } from '../src/combat/engine/axisFacts';
import { estimateLayers } from '../src/logic/layers';
import { parseBreakBonus } from '../src/logic/teamSolve';
import { entries } from './combat/fixtures/data';
import { corrected } from './combat/fixtures/symphoria';

const basic = entries(corrected)[2];
const entry = (consume: Record<string, number>, produce: Record<string, number> = {}) => ({ ...basic, hits: 5, consume, produce });
function facts(axis: ReturnType<typeof entry>[], opening: Record<string, number> = {}) {
  const plan = axisFacts(axis);
  return axis.length ? withReceipts(plan, mainLedger(axis, opening, '107001', 0)) : plan;
}

it('主控按逐行实付累计，不拿后续到账、目标人数或申请金额充当层数', () => {
  const rows = [entry({ 火: 2 }), entry({ 火: 1, 风: 1 })];
  expect(facts(rows).marksSpent).toBe(0);
  expect(facts(rows, { 火: 3, 风: 1 })).toMatchObject({ marksSpent: 4, spentElements: { 火: 3, 风: 1 } });
  expect(facts(rows, { 火: 1, 风: 1 }).marksSpent).toBe(2);
  expect(facts([...rows, entry({}, { 火: 3 })])).toMatchObject({ marksSpent: 0, marksGained: 3 });
});

it('每消耗一枚叠一层，印记不足时按实付，未知与实际未消费分开', () => {
  const text = '每消耗1枚印记，赋予敌方1层「趁胜追击」效果：使敌方架势被破坏期间受到的非超限伤害提高10%，至多可叠加6层';
  const count = (wind: number) => estimateLayers(text, facts([entry({ 风: 3 })], { 风: wind })).layers;
  expect([0, 1, 2, 3, 4].map(count)).toEqual([0, 1, 2, 3, 3]);
  expect(parseBreakBonus(text, count(3))).toEqual({ damage: 0, nonOverload: 30 });
  expect(estimateLayers(text, facts([entry({})])).layers).toBe(0);
  expect(estimateLayers(text, facts([])).layers).toBe(1);
});
