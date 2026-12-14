import { expect, it } from 'vitest';
import { memberEffects } from '../../src/combat/engine/memberEffects';
import { collectTeamContext, planSupports } from '../../src/logic/teamSolve';
import { computeStats } from '../../src/logic/stats';
import { evaluateAxis } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const hero = data.heroes.find(h => h.id === corrected.heroId)!;
const souls = read('soulessence');
const basic = entries(corrected)[2];
const member = (heroId: string, id: string, star: number) => ({ heroId, level: 100, grade: 0, equipment: [], pet: null,
  soul: { id, star, level: 100 } });
const team = [member(hero.id, '10225', 5), member('107002', '10240', 1), member('112002', '10240', 5)];
function effects(paid: boolean, follow: boolean) {
  const axis = [{ ...basic, consume: { 风: 1 } }, ...(follow ? [basic] : [])];
  const support = planSupports(axis, 0, heroes, {})(team).find(p => p.payments.some(x => x.member === 1) === paid)!;
  const ctx = collectTeamContext(data, team, {}, heroes, 0, undefined, souls, {}, { eventAxis: true }, {}, support);
  const stats = computeStats(data, hero, { ...team[0], favorability: 1 }, ctx.bundles, souls, [], { eventAxis: true }, ctx.preparedGear);
  const result = evaluateAxis(axis, stats.totals, 100, () => DEFAULT_TARGET, ctx.mods, support.opening, undefined, { stats });
  return memberEffects(ctx, [], result, 0, false);
}
it('卡片只能展示实际获选的同一灵子来源和实际付款的队友技能', () => {
  const free = effects(false, true);
  expect(free.get(1)?.has('1901080') ?? false).toBe(false);
  expect(free.get(2)?.has('1901080')).toBe(true);
  expect(free.get(1)?.has('10700213') ?? false).toBe(false);
  expect(effects(true, true).get(1)?.has('10700213')).toBe(true);
});
it('最后一次消费后才产生的增益不声称前面的伤害已吃到', () => {
  expect(effects(false, false).get(0)?.has('1901160') ?? false).toBe(false);
  expect(effects(false, true).get(0)?.has('1901160')).toBe(true);
});
