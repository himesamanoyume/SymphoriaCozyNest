import { expect, it } from 'vitest';
import { collectTeamContext, planSupports, searchContextCache } from '../../src/logic/teamSolve';
import type { SupportPlan, SupportStep } from '../../src/combat/optimizer/supportPlan';
import { supportGradeRules } from '../../src/combat/rules/support';
import { data, heroes } from './fixtures/data';

const actor = (heroId: string, grade = 6) => ({ heroId, grade, level: 100, equipment: [], pet: null });
function setups(id: string, grade = 6) {
  const team = [actor('107001', 0), actor(id, grade)];
  const plans = planSupports([], 0, heroes, {}, undefined, {}, { pickups: 10 })(team);
  const cache = searchContextCache();
  const run = (plan: SupportPlan, steps: SupportStep[] = plan.steps!, waitForHeal = true) =>
    collectTeamContext(data, team, {}, heroes, 0, undefined, null, {}, { eventAxis: true }, {},
      { ...plan, steps, waitForHeal }, new Map(), cache);
  const only = (skill: string, waitForHeal = true) => run(plans[0], plans[0].steps!.filter(s => s.skill === skill), waitForHeal);
  return { run, plans, only };
}

it('每条额外定弦都能定位受益来源；低一档、显式空路线、保留旧汇总的空付款均不触发', () => {
  for (const rule of supportGradeRules) {
    const id = rule.skill.slice(0, 6), key = `grade:${id}:${rule.grade}`;
    for (const grade of [rule.grade - 1, rule.grade]) {
      const { plans, run } = setups(id, grade);
      const applied = plans.flatMap(p => {
        const ctx = run(p);
        return [...ctx.bundles, ...ctx.modEntries].filter(e => e.member === 1 && e.sourceId === key);
      });
      expect(applied.length > 0, key).toBe(grade === rule.grade);
      const empty = run(plans.at(-1)!, []);
      expect(empty.memberLayerInputs[1], key).toMatchObject({ casts: 0, marksSpent: 0, skillHeals: {} });
      expect(empty.support?.payments, key).toEqual([]);
      expect(empty.support?.maple, key).toBeUndefined();
      expect(empty.support?.will, key).toBeUndefined();
      expect(empty.bundles, key).toEqual([]);
      expect(empty.modEntries, key).toEqual([]);
      expect(empty.marks, key).toEqual({});
    }
  }
});

it('米砂星决五次与离场四次各自可叠层，种子拾取不额外计入，六定弦不冒充星决实付', () => {
  const { run, plans, only } = setups('107002');
  const ult = only('10700213'), carry = only('10700222');
  expect(ult.memberLayerInputs[1]).toMatchObject({ skillHeals: { 10700213: 5 }, pickupHeals: 3 });
  expect(ult.bundles.find(b => b.sourceId === '10700261')?.stacks).toBe(4);
  for (const [ctx, n] of [[ult, 5], [carry, 4], [run(plans[0]), 6]] as const) {
    expect(ctx.bundles.find(b => b.sourceId === 'grade:107002:6')).toMatchObject({ stacks: n, attributes: { 53: 400 * n, 55: 400 * n } });
    expect(ctx.bundles.some(b => b.sourceId === '10700213')).toBe(false);
  }
});

it('智慧、勇气与活力之灵不能互代；艾妮丝星决注入帧立即激活四定弦', () => {
  const water = setups('108002').only;
  const echo = water('10800212'), ult = water('10800213');
  expect(echo.bundles.filter(b => b.sourceId === 'grade:108002:1')).toHaveLength(1);
  expect(echo.mods.defenseReduction).toBeUndefined();
  expect(ult.mods.defenseReduction).toBe(20);
  expect(ult.bundles).toEqual([]);
  const light = setups('112002', 4).only;
  for (const wait of [true, false, true]) {
    const carry = water('10800222', wait), tick = light('11200213', wait);
    expect(carry.memberLayerInputs[1].kit?.heal).toBe(wait);
    expect(carry.bundles.map(b => b.sourceId)).toEqual(wait ? ['10800261'] : []);
    expect(carry.mods.defenseReduction).toBeUndefined();
    expect(tick.memberLayerInputs[1].ultimateHeal).toBe(true);
    expect(tick.bundles.some(b => b.sourceId === 'grade:112002:4')).toBe(true);
    expect(light('11200212', wait).bundles.some(b => b.sourceId === 'grade:112002:4')).toBe(true);
  }
});

it('法兰塔追击直接按步骤实付叠易伤，不能冒充星决命中；米蒂缺星决时不授权四定弦', () => {
  const wind = setups('111001');
  const plan = wind.plans.find(p => p.payments.length === 2)!;
  const ctx = wind.run(plan, plan.steps!.filter(s => s.skill !== '11100113' && s.skill !== '11100121'));
  expect(ctx.mods.vulnerability).toBeUndefined();
  expect(ctx.bundles.find(b => b.sourceId === '11100161')?.stacks).toBe(3);
  expect(ctx.modEntries.find(b => b.sourceId === 'grade:111001:6')).toMatchObject({ element: '风', value: 8, stacks: 2 });
  const thunder = setups('108003');
  const charged = thunder.plans.find(p => p.steps?.some(s => s.extension === 'electricCharge'))!;
  const before = thunder.run(charged, charged.steps!.filter(s => s.skill !== '10800313'));
  expect(before.bundles.some(b => b.attributes['1229'] || b.attributes['58'])).toBe(false);
});

it('星临时刻只在六定弦星决后交接，二定弦星鸣个人增幅不转交；辉映和天赋仍按档位替换', () => {
  for (const grade of [0, 2, 4, 6]) {
    const { only } = setups('199001', grade);
    const echo = only('19900112');
    expect(echo.mods.allElement).toBeUndefined();
    expect(echo.mods.vulnerability).toBeUndefined();
    expect(echo.mods.resistanceReduction).toEqual(Object.fromEntries([...'无火风地木冰水雷光暗'].map(el=>[el,grade>=4?20:10])));
    expect(echo.bundles.map(b => b.attributes)).toEqual([{ 29: grade >= 4 ? 1500 : 1000 }]);
    expect(only('19900113').mods.allElement).toBe(grade >= 6 ? 15 : undefined);
  }
});
