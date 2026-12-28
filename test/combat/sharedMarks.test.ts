import { expect, it } from 'vitest';
import { reserveForMain, supportPlans } from '../../src/combat/optimizer/supportPlan';
import { prepareAxis } from '../../src/logic/axis';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { preparationNotes } from '../../src/combat/rules/preparation';
import { prepareSupportGear } from '../../src/combat/rules/supportGear';
import { supportCasts } from '../../src/logic/team';
import { corrected } from './fixtures/symphoria';
import { data, entries, heroes, read } from './fixtures/data';
import { collectTeamContext, planSupports } from '../../src/logic/teamSolve';

const axis = entries(corrected);
it('实际推荐三只奇波仅够供应主控时米砂不能白拿增益，缩短轴后可以支付', () => {
  const team = ['107001', '107002', '111001'].map((heroId, index) => ({ heroId, grade: 0, level: 100,
    equipment: [], pet: ['500751', '500209', '500260'][index] }));
  const pets = read('pet-skills'), builds = read('pet-builds');
  const plans = planSupports(axis, 0, heroes, pets, builds)(team);
  expect(plans).toHaveLength(2);
  for (const plan of plans) expect(plan).toMatchObject({ opening: { 木: 4, 风: 4 }, payments: [] });
  expect(plans[1].steps?.filter(s => s.extension === 'thorns')).toHaveLength(1);
  expect(plans[0].steps?.map(s => s.skill)).toEqual(['10700212', '10700213', '10700222', '11100121', '11100112',
    '11100101', '11100101', '11100101', '11100113']);
  expect(plans[0].steps?.filter(s => s.chase).map(s => s.chase)).toEqual([1, 2, 3]);
  const get = (plan: typeof plans[number]) => collectTeamContext(data, team, pets, heroes, 0, builds, null, {}, {}, {}, plan);
  expect(get(plans[0]).bundles.some(b => b.name.includes('森之祈愿'))).toBe(false);
  const shorter = planSupports(axis.slice(0, 32), 0, heroes, pets, builds)(team);
  const spent = shorter.find(p => p.payments.some(payment => payment.member === 1 && payment.element === '木'))!;
  expect(spent.opening).toEqual({ 木: 3, 风: 4 });
  const bonus = get(spent).bundles.find(b => b.name.includes('森之祈愿'))!;
  expect(bonus.attributes['53']).toBeCloseTo(1600 + (3975.48+400) / 10, 3);
  expect(bonus.attributes['55']).toBe(bonus.attributes['53']);
  team[1].grade = 4;
  const fourth = get(spent).bundles.find(b => b.name.includes('森之祈愿'))!;
  expect(fourth.attributes['53']).toBeCloseTo(3200 + (3975.48 + 800 + 400) / 10, 3);
});
const misa = { gains: { 风: 1, 木: 1 }, choice: { member: 1, skill: '10700213', options: { 风: 1, 木: 1 } } };
it('至多按现有枚数，分别消耗才可同时选择两种', () => {
  const choice = { member: 1, skill: '10700113', options: { 风: 2, 木: 2 }, partial: true, independent: true };
  const plans = supportPlans({ 风: 1, 木: 4 }, [{ gains: {}, choice }]);
  expect(plans.map(p => p.opening)).toEqual([{ 风: 1, 木: 4 }, { 风: 0, 木: 4 }, { 风: 1, 木: 2 }, { 风: 0, 木: 2 }]);
  expect(plans[3].payments.map(p => p.count)).toEqual([1, 2]);
});
it('共用库存：米砂有不花、花风、花木三条互斥分支，必须留够主控轴', () => {
  const plans = supportPlans({ 木: 3 }, [{ gains: { 风: 1 } }, misa, { gains: { 风: 2 } }]);
  expect(plans.map(p => p.opening)).toEqual([{ 风: 4, 木: 4 }, { 风: 3, 木: 4 }, { 风: 4, 木: 3 }]);
  expect(reserveForMain(plans, stock => prepareAxis(axis, stock).coverage)).toEqual([plans[0]]);
  const spare = supportPlans({ 木: 4, 风: 3 }, [misa]);
  expect(reserveForMain(spare, stock => prepareAxis(axis, stock).coverage).map(p => p.payments[0]?.element)).toEqual([undefined, '木']);
});
it('星临者只复制上次实际到账的属性，付款不清除历史，满仓随机与同批多属性不计保证产出', () => {
  const cast = (skill: string, gains = {}) => ({ cast: { member: 1, skill }, gains });
  const copies = ['19900112', '19900113', '19900122'].map(s => cast(s));
  expect(supportPlans({ 风: 1, 木: 1 }, copies)[0].opening).toEqual({ 风: 1, 木: 1 });
  const spent = supportPlans({}, [{ ...cast('10700212', { 木: 1 }), choice: { member: 1, skill: '10700212', options: { 木: 1 } } }, ...copies])[1];
  expect(spent.opening).toEqual({ 木: 3 });
  expect(spent.lastMark).toBe('木');
  const capped = supportPlans({ 风: 4 }, copies)[0];
  expect(capped.steps?.map(s => s.copy)).toEqual(['confirmed', 'random', 'unknown']);
  expect(capped.opening).toEqual({ 风: 5 });
  const members = ['107001', '101014', '199001'].map(heroId => ({ heroId, grade: 0, level: 100, equipment: [], pet: null }));
  const plan = planSupports([], 0, heroes, {})(members)[0];
  expect(plan.opening['冰']).toBe(5);
  const ctx = collectTeamContext(data, members, {}, heroes, 0, undefined, null, {}, { eventAxis: true }, {}, plan);
  expect(ctx.marks['冰']).toBe(5);
  expect(ctx.markSources.filter(s => s.label.includes('星临者'))).toHaveLength(3);
});

it('主控奇波后手实际到账才改变星临者复制，不能提前借用自身产出或吞掉付款后腾出的库存', () => {
  const payment = { skill: 'example', element: '风', count: 1 };
  expect(supportPlans({}, [], payment, { 风: 1 })).toHaveLength(1);
  const [reserved, paid] = supportPlans({ 风: 5, 木: 1 }, [], payment, { 风: 1 });
  expect(reserved.opening).toEqual({ 风: 5, 木: 1 });
  expect(reserved.lastMark).toBeUndefined();
  expect(paid.opening).toEqual({ 风: 5, 木: 1 });
  expect(paid.lastMark).toBe('风');
  expect(paid.petPaid).toEqual(payment);
  const plan = planSupports([], 0, heroes, read('pet-skills'), read('pet-builds'))([
    { heroId: '107001', grade: 0, level: 100, equipment: [], pet: '500209' },
    { heroId: '199001', grade: 0, level: 100, equipment: [], pet: '500370' },
  ])[0];
  expect(plan.opening).toEqual({ 风: 1, 木: 4 });
  expect(plan.steps?.map(s => s.copy)).toEqual(['confirmed', 'confirmed', 'confirmed']);
});

it('西芙莉雅支援四定弦：选择实付风才产木再扣木，不多施放星决，星临者能复制到账属性', () => {
  const members = ['107003', '107001', '199001'].map(heroId => ({ heroId, grade: 0, level: 100, equipment: [], pet: null }));
  const run = (grade: number) => {
    members[1].grade = grade;
    return planSupports([], 0, heroes, {})(members);
  };
  expect(run(3).some(p => p.payments.some(x => x.skill === '10700104'))).toBe(false);
  for (const grade of [4, 6]) {
    const options = run(grade);
    for (const plan of options) {
      const ult = plan.steps!.find(s => s.skill === '10700113')!;
      const wind = ult.paid.some(p => p.element === '风');
      expect(!!ult.derived).toBe(wind);
      expect(plan.payments.filter(x => x.skill === '10700104')).toHaveLength(Number(wind));
      if (!wind) continue;
      expect(ult.derived).toMatchObject({ gained: { 木: 1 }, paid: [{ member: 1, element: '木', count: 1 }] });
      expect(plan.steps!.find(s => s.skill === '19900112')!.gained).toEqual({ 木: 1 });
      const ctx = collectTeamContext(data, members, {}, heroes, 0, undefined, null, {}, { eventAxis: true }, {}, plan);
      expect(ctx.memberLayerInputs[1]).toMatchObject({ marksGained: 3, marksBeforeUltimate: 2, castsByKind: { 星决技: 1 } });
      expect(ctx.markSources.filter(m => m.label.includes('光隙透影'))).toHaveLength(1);
      expect(ctx.memberLayerInputs[1].marksSpent).toBe(plan.payments.reduce((n, p) => n + p.count, 0));
    }
    const onlyWind = options.find(p => p.payments.length === 2 && p.payments[0].element === '风' && p.payments[1].skill === '10700104')!;
    const effects = prepareSupportGear(onlyWind, [[], supportCasts(heroes['107001'].skills), []],
      [[], [{ id: '1900110', label: '充能时间', text: '', level: 5 }], []]);
    expect(effects.active.map(b => b.count)).toEqual([1]);
  }
});

it('光隙透影按本体之后的库存计算，0到5木各档与主控逐行账本一致，溢出不改变复制属性', () => {
  const action = { cast: { member: 1, skill: '10700113' }, gains: {},
    choice: { member: 1, skill: '10700113', options: { 风: 2, 木: 2 }, partial: true, independent: true },
    onSpend: { element: '风', skill: '10700104', gain: '木', spend: '木' } };
  for (let wood = 0; wood <= 5; wood++) {
    const initial = { 风: 2, 木: wood };
    const options = supportPlans({ 木: wood }, [{ cast: { member: 1, skill: 'test' }, gains: { 风: 2 } }, action]);
    const triggered = options.filter(p => p.steps!.at(-1)!.derived);
    expect(triggered).toHaveLength(wood ? 2 : 1);
    for (const plan of triggered) {
      const step = plan.steps!.at(-1)!;
      const rows = [axis[12], axis[15], ...(step.paid.some(p => p.element === '木') ? [axis[16]] : [])];
      const ledger = mainLedger(rows, initial, '107001', 4);
      expect(plan.opening).toEqual(ledger.rows.at(-1)!.after);
      expect(step.derived!.overflow).toEqual(ledger.overflow);
      expect(plan.lastMark).toBe(ledger.overflow.木 ? '风' : '木');
      expect(preparationNotes(plan).join('').includes('溢出')).toBe(!!ledger.overflow.木);
    }
  }
});

it('队友之间不能复用同一枚，也不能提前消费后续召唤产出', () => {
  const cast = { gains: {}, choice: { member: 1, skill: '10800213', options: { 冰: 1 } }, after: { 冰: 1 } };
  expect(supportPlans({}, [cast])).toEqual([{ opening: { 冰: 1 }, payments: [] }]);
  const consume = { ...cast, after: {} };
  expect(supportPlans({ 冰: 1 }, [consume, consume]).every(p => p.payments.length <= 1)).toBe(true);
});
