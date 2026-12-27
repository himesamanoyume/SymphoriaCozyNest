import { expect, it } from 'vitest';
import { collectTeamContext, planSupports } from '../../src/logic/teamSolve';
import { preparationNotes, type PreparationPolicy } from '../../src/combat/rules/preparation';
import { conditionMet } from '../../src/logic/conditions';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const axis = entries(corrected);
const member = (heroId: string, grade = 0) => ({ heroId, grade, level: 100, pet: null, equipment: [] });
const pets = read('pet-skills'), builds = read('pet-builds');
function replay(policy: PreparationPolicy, grade = 0) {
  const team = [member('107001'), member('107002', grade), member('111001')]
    .map((m, i) => ({ ...m, pet: ['500209', '500751', '500260'][i] }));
  const options = planSupports(axis, 0, heroes, pets, builds, {}, { alternate: false, ...policy })(team);
  expect(options).toHaveLength(1);
  const plan = options[0];
  expect(plan.opening).toEqual({ 风: 4, 木: 4 });
  expect(plan.payments).toEqual([]);
  return collectTeamContext(data, team, pets, heroes, 0, builds, null, {}, { eventAxis: true }, {}, plan);
}

it('生成不是拾取；只按已拾取数量和米砂白值计算育树之风，额外种子不占六个常规位置', () => {
  const none = replay({ pickups: 0 });
  expect(none.support!.steps!.flatMap(s => s.seeds ?? []).map(s => [s.generated, s.picked])).toEqual([[4, 0], [3, 0], [3, 0]]);
  expect(none.bundles.some(b => b.sourceId === '10700261')).toBe(false);
  const one = replay({ pickups: 1 });
  expect(one.memberLayerInputs[1]).toMatchObject({ pickups: { 灵木之种: 1 }, pickupEnergy: 1, pickupHeals: 0 });
  expect(conditionMet('pickup', one.memberLayerInputs[1], '拾取「蝶生之种」后').met).toBe(false);
  const base = one.bundles.find(b => b.sourceId === '10700261')!;
  expect(base.attributes['53']).toBeCloseTo(400 + 3975.48 / 40, 4);
  const max = replay({ pickups: 99 }, 6);
  expect(max.memberLayerInputs[1]).toMatchObject({ pickups: { 灵木之种: 7, 蝶生之种: 3 }, pickupEnergy: 14, pickupHeals: 3 });
  const buff = max.bundles.find(b => b.sourceId === '10700261')!;
  expect(buff.stacks).toBe(4);
  expect(buff.attributes['55']).toBeCloseTo((400 + (3975.48 + 1600) / 40) * 4, 4);
  expect(max.bundles.some(b => b.sourceId === '10700213')).toBe(false);
});

it('入场一次，星鸣后一次连按窗口；层数不按命中数、人数或同名被动翻倍', () => {
  for (const chases of [0, 1, 2, 3, 99]) {
    const ctx = replay({ chases });
    const stacks = 1 + Math.min(chases, 3);
    expect(ctx.memberLayerInputs[2].chase).toBe(stacks);
    expect(ctx.bundles.filter(b => b.sourceId === '11100161').map(b => b.attributes['8'])).toEqual([800 * stacks]);
  }
  expect(preparationNotes(replay({}).support!)).toEqual(['米砂星鸣命中后拾取4颗灵木之种。', '法兰塔星鸣命中后2秒内连按，接3段追击。']);
  expect(preparationNotes(replay({ pickups: 0, chases: 0 }).support!)).toEqual([]);
});

it('米砂只对选中的重击计荆棘，按自身普攻等级、定弦和施放次数，不消耗主控风木', () => {
  for (const grade of [0, 1, 2]) {
    const team = [member('107001'), member('107002', grade), member('111001')]
      .map((m, i) => ({ ...m, pet: ['500209', '500751', '500260'][i] }));
    const levels = { '107002': { '10700201': 3 } };
    const options = planSupports(axis, 0, heroes, pets, builds, levels)(team);
    expect(options).toHaveLength(grade ? 3 : 2);
    for (const [count, plan] of options.entries()) {
      const ctx = collectTeamContext(data, team, pets, heroes, 0, builds, null, levels, { eventAxis: true }, {}, plan);
      expect(ctx.modEntries.filter(b => b.sourceId === '10700201' && b.kind === 'defenseReduction').map(b => b.value)).toEqual(count ? [12 * count] : []);
      expect(ctx.memberLayerInputs[1].castsByKind?.['重击'] ?? 0).toBe(count);
      expect(ctx.modEntries.filter(b => b.sourceId === '10700201' && b.kind === 'resistanceReduction').map(b => b.value)).toEqual(grade >= 2 && count ? [15, 15] : []);
      expect(preparationNotes(plan).filter(n => n.includes('荆棘'))).toHaveLength(count);
      expect(plan.opening).toEqual({ 风: 4, 木: 4 });
      expect(plan.payments).toEqual([]);
    }
  }
});

it('法兰塔一定弦在同一星鸣后比较两轮连按，仍可保留全部风印，逐段费用与天赋层数各自封顶', () => {
  const team = [member('107001'), member('111001', 1)];
  for (const [chases, count] of [[0, 0], [3, 3], [4, 4], [8, 6]]) {
    const plans = planSupports([], 0, heroes, {}, undefined, {}, { chases })(team);
    const plan = plans.find(p => !p.payments.length && p.steps!.filter(s => s.chase).length === count)!;
    expect(plan.opening).toEqual({ 风: 2 });
    const ctx = collectTeamContext(data, team, {}, heroes, 0, undefined, null, {}, { eventAxis: true }, {}, plan);
    expect(ctx.bundles.find(b => b.sourceId === '11100161')?.stacks).toBe(Math.min(6, 1 + count));
    if (count > 3) expect(preparationNotes(plan).filter(n => n.includes('20秒'))).toHaveLength(1);
    for (const p of plans) expect(p.steps?.some(s => s.chase === 1 && s.paid.length)).toBe(false);
  }
});

it('追击仅第二、三段可付款；已付的印记不能给星决再花，六定弦按超限次数而非枚数', () => {
  const team = [member('107001'), { ...member('111001', 6), soul: { id: '10225', star: 5, level: 100 } }];
  const plans = planSupports([], 0, heroes, {})(team);
  const both = plans.find(p => p.payments.length === 2)!;
  expect(both.steps?.filter(s => s.chase).map(s => s.paid.length)).toEqual([0, 1, 1]);
  expect(both.steps?.at(-1)?.before).toEqual({ 风: 0 });
  expect(both.payments.map(p => p.skill)).toEqual(['11100101', '11100101']);
  const ult = plans.find(p => p.payments.some(x => x.skill === '11100113'))!;
  const context = (plan: typeof both) => collectTeamContext(data, team, {}, heroes, 0, undefined, read('soulessence'), {}, { eventAxis: true }, {}, plan);
  for (const [plan, value] of [[ult, 4], [both, 8]] as const) {
    const ctx = context(plan);
    expect(ctx.mods.breakNonOverload).toBe(20);
    expect(ctx.mods.vulnerabilityElement).toEqual({ 风: value });
    expect(ctx.preparedGear!.active.filter(b => b.effect.source.id === '1901160').map(b => b.count)).toEqual([1]);
  }
});
