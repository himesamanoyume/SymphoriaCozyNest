import { expect, it } from 'vitest';
import { collectTeamContext, planSupports, solveTeam } from '../../src/logic/teamSolve';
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
    expect(paid.mods.mitigationReduction).toBe(grade ? 20 : 10);
    const shield = paid.bundles.find(b => b.sourceId === '10800522')!;
    expect(shield.attributes['2001']).toBeCloseTo(grade ? 271.664 * 0.4 : 171.664 * 0.2);
    expect(plans[0].mods.mitigationReduction).toBeUndefined();
    expect(routes('108005', grade, 2).every(c => c.support!.payments.length === 0)).toBe(true);
  }
});

it('枫糖先星决后星鸣才开放一次第二段，印记到账和施放次数与计划同源', () => {
  const plans = routes('199008', 6);
  expect(plans.map(c => c.support!.opening['光'])).toEqual([4, 4, 5]);
  expect(plans.map(c => c.memberLayerInputs[1].castsByKind?.['星鸣技'])).toEqual([1, 1, 2]);
  expect(plans.map(c => c.bundles.find(b => b.sourceId === '19900861')?.stacks)).toEqual([1, 2, 3]);
  expect(plans[2].marks['光']).toBe(5);
  expect(plans[2].bundles.filter(b => b.attributes['21']).map(b => b.attributes['21'])).toEqual([500]);
  const notes = preparationNotes(plans[2].support!);
  expect(notes).toHaveLength(3);
  expect(notes.join('')).toContain('继承喵喵连击');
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

it('兰香子准备期首次召唤冲击全队回能一次，离场魂影仅施加一层六定弦减防', () => {
  const replay = teamReplay({ data, hero: data.heroes.find(h => h.id === '107001')!, mainIndex: 0,
    axis: [base], petMap: {}, heroSkills: heroes, targetFor: () => DEFAULT_TARGET, battle: {} });
  for (const grade of [0, 1, 2, 4, 6]) {
    const result = replay([member('107001'), member('101014', grade)]);
    const energy = grade >= 2 ? 2 : 0;
    expect(result.energy.knownRecovery).toBe(energy);
    expect(result.energy.supports[0]).toMatchObject({ knownRecovery: energy, uncovered: 100 - energy });
    expect(result.ctx.mods.defenseReduction ?? 0).toBe(grade >= 6 ? 4 : 0);
    expect(result.opening['冰']).toBe(grade >= 4 ? 3 : 2);
  }
});

it('艾妮丝支援只在二定弦星鸣派生路线提供8%光减抗，星决付款与派生独立', () => {
  expect(routes('112002', 1)).toHaveLength(2);
  const plans = routes('112002', 2);
  expect(plans).toHaveLength(4);
  for (const ctx of plans) {
    const heavy = ctx.support!.steps!.some(s => s.extension === 'lightHeavy');
    expect(ctx.mods.resistanceReduction?.光 ?? 0).toBe(heavy ? 8 : 0);
    expect(preparationNotes(ctx.support!).some(n => n.includes('重击第二型'))).toBe(heavy);
    expect(ctx.memberLayerInputs[1].castsByKind?.['重击'] ?? 0).toBe(Number(heavy));
    expect(ctx.support!.opening['光']).toBe(1 - ctx.support!.payments.length);
  }
});

it('艾妮丝六定弦的重击增伤使重击轴选择付款，三人各自收到八点回能', () => {
  const plans = routes('112002', 6);
  expect(plans.find(c => c.support!.payments.length)!.bundles.find(b => b.sourceId === '11200213')?.attributes['21:301']).toBe(3000);
  expect(plans.find(c => !c.support!.payments.length)!.bundles.some(b => b.sourceId === '11200213')).toBe(false);
  const members = [member('107001'), member('112002', 6), member('108001')];
  const result = teamReplay({ data, hero: data.heroes.find(h => h.id === '107001')!, mainIndex: 0,
    axis: [entries(corrected)[17]], petMap: {}, heroSkills: heroes, targetFor: () => DEFAULT_TARGET, battle: {} })(members);
  expect(result.energy.knownRecovery).toBe(9);
  expect(result.energy.supports[0]).toMatchObject({ cost: 100, knownRecovery: 9, uncovered: 100 });
  expect(result.energy.supports[1]).toMatchObject({ cost: 100, knownRecovery: 18, uncovered: 85 });
});

it('璐璐卡蓄力产水在星决前，降临产冰在星决后，减防只读取普攻等级并按最高值算', () => {
  const members = [member('107001'), member('108002')];
  for (const level of [1, 12]) {
    const levels = { '108002': { '10800201': level } };
    const plans = planSupports([base], 0, heroes, {}, undefined, levels)(members);
    const water = plans.find(p => p.payments.some(s => s.element === '水'))!;
    expect(water.opening).toEqual({ 水: 0, 冰: 1 });
    expect(plans.some(p => p.payments.some(s => s.element === '冰'))).toBe(false);
    const ctx = collectTeamContext(data, members, {}, heroes, 0, undefined, null, levels, { eventAxis: true }, {}, water);
    expect(ctx.mods.defenseReduction).toBe(level + 9);
    expect(ctx.marks['水']).toBe(1);
    expect(ctx.memberLayerInputs[1].castsByKind?.['重击']).toBe(1);
  }
});

it('米蒂两个蓄电窗口与芃芃四段派生只计算入选的动作、到账及支援增益', () => {
  const electric = routes('108003', 4);
  const both = electric.find(c => c.memberLayerInputs[1].castsByKind?.['重击'] === 2)!;
  expect(both.marks['雷'] - electric[0].marks['雷']).toBe(2);
  expect(both.mods.resistanceReduction).toEqual({ 雷: 33 });
  expect(both.bundles.some(b => b.attributes['1229'] === 1500)).toBe(true);
  const [none, active] = routes('101007', 4);
  expect(none.bundles.some(b => b.sourceId === '10100761')).toBe(false);
  expect(active.memberLayerInputs[1].castsByKind).toMatchObject({ 普攻: 4, 重击: 1, 星鸣技: 1, 星决技: 1 });
  expect(active.bundles.find(b => b.sourceId === '10100761')?.attributes['21:301']).toBe(1200);
  expect(active.mods.resistanceReduction).toEqual({ 地: 2, 火: 2 });
  expect(active.marks['地'] - none.marks['地']).toBe(1);
});

it('逐枚可选与单属性全付不混同，独立两元素枚数和手工穷举完全一致', () => {
  const choice = { member: 1, skill: '10101013', options: { 风: 3, 光: 3 }, partial: true, independent: true };
  const run = (variable: boolean) => supportPlans({ 风: 2, 光: 4 }, [{ gains: {}, choice: { ...choice, variable } }]);
  const expected = [];
  for (let wind = 0; wind <= 2; wind++) for (let light = 0; light <= 3; light++) expected.push(`${2 - wind}:${4 - light}`);
  expect(run(true).map(p => `${p.opening['风']}:${p.opening['光']}`).sort()).toEqual(expected.sort());
  expect(run(false)).toHaveLength(4);
});

it('全程已破架势不能证明姬瑟贝露星决之后十二秒内发生了新破坏', () => {
  const team = [member('107001'), member('112001', 6)];
  const options = planSupports([base], 0, heroes, {})(team);
  for (const plan of options) {
    const ctx = collectTeamContext(data, team, {}, heroes, 0, undefined, null, {}, { eventAxis: true }, { broken: true }, plan);
    expect(ctx.bundles.some(b => b.sourceId === '11200113' && b.attributes['1001'])).toBe(false);
    expect(ctx.mods.breakNonOverload ?? 0).toBe(10 * plan.payments.reduce((sum, p) => sum + p.count, 0));
  }
});

it.each([0,6])('卡塔露定弦%d按来源防御重新比较所有候选装备', async grade => {
  const limited = { ...data, heroes: data.heroes.filter(h => ['107001', '108005', '111001'].includes(h.id)),
    equipment: data.equipment.filter(e => ['1010211', '1210111', '1372111'].includes(e.id)) };
  const hero = limited.heroes.find(h => h.id === '107001')!;
  const input = { data: limited, hero, heroSkills: heroes, mainIndex: 0, axis: [base], petMap: {}, battle: {}, targetFor: () => DEFAULT_TARGET };
  const out = await solveTeam({ ...input, level: 100, grade: 0, heroGrades:{'108005':grade}, component: base.component, target: DEFAULT_TARGET, onlyMatched: false, backend: 'cpu', passes: 1 });
  expect(out.team.find(m=>m.heroId==='108005')?.grade).toBe(grade);
  const replay = teamReplay(input);
  const scores = limited.equipment.map(e => replay(out.team.map(m => m.heroId !== '108005' ? m : { ...m,
    equipment: [{ id: e.id, level: e.maxLevel, quality: e.quality.at(-1)?.grade ?? 1, star: e.maxStar }] })).score);
  expect(new Set(scores).size).toBeGreaterThan(1);
  expect(out.score).toBe(Math.max(...scores));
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
