import { expect, it } from 'vitest';
import { collectTeamContext, planSupports } from '../../src/logic/teamSolve';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { supportPlans } from '../../src/combat/optimizer/supportPlan';
import { data, heroes, entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';

const base = entries(corrected)[2];
const member = (heroId: string, grade = 0) => ({ heroId, grade, level: 100, pet: null, equipment: [] });
function routes(id: string, grade = 0, need = 0) {
  const team = [member('107001'), member(id, grade)];
  const plans = planSupports([{ ...base, consume: { 地: need } }], 0, heroes, {})(team);
  return plans.map(plan => collectTeamContext(data, team, {}, heroes, 0, undefined, null, {}, { eventAxis: true }, {}, plan));
}

it('星决先开盾才允许卡塔露星鸣付款，自己的星鸣产出在付款之后，主控优先', () => {
  for (const grade of [0, 6]) {
    const plans = routes('108005', grade);
    const paid = plans.find(c => c.support!.payments.length)!;
    const echo = paid.support!.steps!.find(s => s.skill === '10800512');
    expect(echo).toMatchObject({ before: { 地: 1 }, paid: [{ element: '地', count: 1 }], gained: {}, later: { 地: 1 } });
    expect(paid.mods.vulnerability).toBe(grade ? 20 : 10);
    const shield = paid.bundles.find(b => b.sourceId === '10800522')!;
    expect(shield.attributes['2001']).toBeCloseTo(grade ? 271.664 * 0.4 : 171.664 * 0.2);
    expect(plans[0].mods.vulnerability).toBeUndefined();
    expect(routes('108005', grade, 2).every(c => c.support!.payments.length === 0)).toBe(true);
  }
});

it('枫糖先星决后星鸣才开放一次第二段，印记到账和施放次数与计划同源', () => {
  const plans = routes('199008', 6);
  expect(plans.map(c => c.support!.opening['光'])).toEqual([4, 4, 5]);
  expect(plans.map(c => c.memberLayerInputs[1].castsByKind?.['星鸣技'])).toEqual([1, 1, 2]);
  expect(plans.map(c => c.bundles.find(b => b.sourceId === '19900861')?.stacks)).toEqual([undefined, 1, 2]);
  expect(plans[2].marks['光']).toBe(5);
  expect(plans[2].bundles.filter(b => b.attributes['21']).map(b => b.attributes['21'])).toEqual([500]);
  expect(preparationNotes(plans[2].support!)).toHaveLength(2);
});

it('诺诺在两个窗口分别付费，实际命中才获得天赋，六定弦按超限次数而非付费枚数', () => {
  const options = routes('199003', 6);
  const both = options.find(c => c.support!.payments.length === 3)!;
  expect(both.support!.payments.map(p => [p.skill, p.count])).toEqual([['19900301', 1], ['19900313', 1], ['19900301', 1]]);
  expect(both.memberLayerInputs[1].castsByKind?.['重击']).toBe(2);
  expect(both.mods.breakNonOverload).toBe(30);
  expect(both.bundles.filter(b => b.attributes['1001']).map(b => b.attributes['1001'])).toEqual([1500, 1500]);
  expect(routes('199003', 0, 1).every(c => !c.bundles.some(b => b.sourceId === '19900361'))).toBe(true);
  expect(routes('199003', 0).every(c => c.support!.payments.length <= 1)).toBe(true);
});

it('艾妮丝六定弦只在选中付款时提供30%重击并给全队回能，队友分账不可倒贴', () => {
  const plans = routes('112002', 6);
  expect(plans.find(c => c.support!.payments.length)!.bundles.find(b => b.sourceId === '11200213')?.attributes['127']).toBe(3000);
  expect(plans.find(c => !c.support!.payments.length)!.bundles.some(b => b.sourceId === '11200213')).toBe(false);
  const members = [member('107001'), member('112002', 6), member('108001')];
  const result = teamReplay({ data, hero: data.heroes.find(h => h.id === '107001')!, mainIndex: 0,
    axis: [entries(corrected)[17]], petMap: {}, heroSkills: heroes, targetFor: () => DEFAULT_TARGET, battle: {} })(members);
  expect(result.energy.knownRecovery).toBe(8);
  expect(result.energy.supports[0]).toMatchObject({ cost: 100, knownRecovery: 8, uncovered: 100 });
  expect(result.energy.supports[1]).toMatchObject({ cost: 100, knownRecovery: 17, uncovered: 86 });
});

it('逐枚可选与单属性全付不混同，独立两元素枚数和手工穷举完全一致', () => {
  const choice = { member: 1, skill: '10101013', options: { 风: 3, 光: 3 }, partial: true, independent: true };
  const run = (variable: boolean) => supportPlans({ 风: 2, 光: 4 }, [{ gains: {}, choice: { ...choice, variable } }]);
  const expected = [];
  for (let wind = 0; wind <= 2; wind++) for (let light = 0; light <= 3; light++) expected.push(`${2 - wind}:${4 - light}`);
  expect(run(true).map(p => `${p.opening['风']}:${p.opening['光']}`).sort()).toEqual(expected.sort());
  expect(run(false)).toHaveLength(4);
});

it('双支援路线联合重放，禁用替代顺序可还原对照，绝不牺牲主控满足率', () => {
  const members = [member('107001'), member('108005'), member('199008')];
  const simulate = (alternate: boolean) => teamReplay({ data, hero: data.heroes.find(h => h.id === '107001')!, mainIndex: 0,
    axis: [{ ...base, consume: { 地: 2 } }], petMap: {}, heroSkills: heroes, targetFor: () => DEFAULT_TARGET, battle: {}, preparation: { alternate } })(members);
  const best = simulate(true), control = simulate(false);
  expect(best.coverage).toBe(1);
  expect(best.score).toBeGreaterThan(control.score);
  expect(best.ctx.support!.payments).toEqual([]);
  expect(best.ctx.support!.steps?.some(s => s.extension === 'mapleFollow')).toBe(true);
});
