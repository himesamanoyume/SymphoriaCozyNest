import { expect, it } from 'vitest';
import { supportPlans } from '../../src/combat/optimizer/supportPlan';
import { directSupportChoice } from '../../src/combat/rules/paymentWindow';
import { appendTimedRules } from '../../src/combat/rules/gear';
import { supportSets } from '../../src/combat/optimizer/gearSearch';
import { prepareSupportGear } from '../../src/combat/rules/supportGear';
import { compileAxisEffects } from '../../src/combat/rules/axisEffects';
import { createBattle } from '../../src/combat/engine/events';
import { compileTimeline, timelineCache } from '../../src/combat/engine/timeline';
import { collectTeamContext, planSupports, type TeamMemberState } from '../../src/logic/teamSolve';
import { computeStats } from '../../src/logic/stats';
import { prepareAxis } from '../../src/logic/axis';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const souls = read('soulessence');
const row = entries(corrected)[2];
const axis = [{ ...row, produce: { 火: 1 } }, row];
const hero = data.heroes.find(h => h.id === corrected.heroId)!;
const gear = (id: string, level = 5) => ({ id, level, text: '', label: id });
function member(heroId: string, soul?: string, star = 5, set?: string): TeamMemberState {
  const equipment = supportSets(data).find(items => items[0].set!.effects.some(e => e.id === set)) ?? [];
  return { heroId, grade: 0, level: 100, pet: null, soul: soul ? { id: soul, star, level: 100 } : null,
    equipment: [null, ...equipment.map(e => ({ id: e.id, star: 0, level: 1, quality: 1 }))] };
}
function run(supports: TeamMemberState[], main = member(hero.id), paid = false) {
  const team = [main, ...supports];
  const support = planSupports(axis, 0, heroes, {})(team).find(p => !!p.payments.length === paid)!;
  const ctx = collectTeamContext(data, team, {}, heroes, 0, undefined, souls, {}, { eventAxis: true }, {}, support);
  const stats = computeStats(data, hero, { ...main, favorability: 1 }, ctx.bundles, souls, [], { eventAxis: true }, ctx.preparedGear);
  return timelineCache()(prepareAxis(axis, support.opening, stats), stats, ctx.mods).rows.map(r => r[0].snapshot);
}

it('支援套装只认实际治疗，灵子治疗也可以触发，不能借队友的治疗', () => {
  const bonus = (soul?: string) => run([member('108005', soul, 5, '19998221'), member('107002')])[0].bonuses.filter(b => b.name.includes('套装'));
  expect(bonus()).toHaveLength(0);
  expect(bonus('10107')[0].attributes).toEqual({ 1001: 1500 });
  expect(bonus('10032')[0].attributes).toEqual({ 1001: 1500 });
});
it('错位或重复装备不能冒充支援四件套', () => {
  const carrier = member('107002', undefined, 5, '19998209');
  expect(run([carrier])[0].allElement).toBe(25);
  carrier.equipment[4] = carrier.equipment[3];
  expect(run([carrier])[0].allElement).toBe(0);
});

it('队友的消费灵子只在付款分支激活，主控不能借用队友的施放条件', () => {
  const support = member('107002', '10225');
  const active = (paid: boolean) => run([support], undefined, paid)[0].bonuses.filter(b => b.name.includes('美味'));
  expect(active(false)).toHaveLength(0);
  expect(active(true)[0].attributes).toEqual({ 1001: 900 });
});
it('同一套装只取一份，不同星级同一状态取强者而非先到者', () => {
  const low = member('107002', '10240', 1, '19998209'), high = member('112002', '10240', 5, '19998209');
  for (const team of [[low, high], [high, low]]) {
    const state = run(team)[0];
    expect(state.allElement).toBe(25);
    expect(state.bonuses.filter(b => b.name.includes('林间舞会')).map(b => b.attributes)).toEqual([{ 21: 2000 }, { 22: 2000 }]);
  }
});
it('彻底清理只移交星决付费后的暴击率，队友重击实付的架势效率留在本人', () => {
  const casts = ['重击', '星决技'].map((kind, i) => ({ id: String(i), kind, text: '', times: 1, produces: {}, title: kind }));
  const [plan] = supportPlans({ 雷: 2 }, casts.map(c => ({ cast: { member: 1, skill: c.id }, gains: {},
    choice: { member: 1, skill: c.id, options: { 雷: 1 }, required: true } })));
  expect(plan.payments).toHaveLength(2);
  const state = prepareSupportGear(plan, [[], casts], [[], [gear('1901040')]]);
  expect(state.active.map(b => b.effect.attributes)).toEqual([{ 7: 2400 }]);
});

it('支援装备按付款条款区分一次合并超限和逐枚命中，不靠回放文案猜次数', () => {
  for (const [skill, element, count] of [['11100113', '风', 1], ['11200113', '雷', 2], ['10101013', '风', 2]] as const) {
    const text = heroes[skill.slice(0, 6)].skills.find(s => s.id === skill)!.levels[0].description;
    const choice = directSupportChoice(0, skill, '星决技', text);
    const plans = supportPlans({ [element]: 2 }, [{ cast: { member: 0, skill }, gains: {}, choice }]);
    const plan = plans.find(p => p.payments[0]?.count === 2)!;
    // 只移除付款和超限叙述，保留姬瑟贝露独立的破架势数值条款。
    const casts = [[{ id: skill, kind: '星决技', text: text.split('。').filter(t => !t.includes('超限')).join('。'), title: '名称已变', times: 1, produces: {} }]];
    const apply = (p: typeof plan) => prepareSupportGear(p, casts, [[gear('test')]], sources => {
      const program = compileAxisEffects([]);
      appendTimedRules(program, sources[0], [{ on: { kind: 'hit', damageType: 'overload' }, max: 6, recipient: 'party', attribute: '7' }], [100]);
      return program;
    });
    expect(apply(plans[0]).active).toEqual([]);
    expect(apply(plan).active.map(a => a.count)).toEqual([count]);
  }
});

it('热火朝天保留准备期已消费的种类，主控新增属性只影响下一行', () => {
  const states = run([member('107002', '10196', 1)], member(hero.id, '10196'), true);
  expect(states.map(s => s.bonuses.filter(b => b.name.includes('热火朝天')).map(b => b.attributes['1001']))).toEqual([[640, 640], [640, 640, 640]]);
});
it('先检查星鸣施放时库存，直觉只记实收且不预支星决产出', () => {
  const actions = ['星鸣技', '星决技'].map((kind, i) => ({ id: String(i), kind, text: '', times: 1, produces: { 地: 2 }, title: kind }));
  const replay = (initial: number) => {
    const [plan] = supportPlans({ 地: initial }, actions.map(c => ({ cast: { member: 0, skill: c.id }, gains: c.produces })));
    return prepareSupportGear(plan, [actions], [[gear('1900530'), gear('1901090')]]).active.map(b => [b.effect.source.id, b.count]);
  };
  expect(replay(0)).toEqual([['1901090', 2]]);
  expect(replay(4)).toEqual([['1900530', 1], ['1901090', 1]]);
  expect(replay(5)).toEqual([['1900530', 1]]);
});
it('屋嘟娃娃只在击杀假设下触发自疗；点滴积累没有秒数时不预付', () => {
  const program = compileAxisEffects([gear('1900880'), gear('19998221', 4), gear('1901100')]);
  const plan = prepareAxis(axis, {});
  expect(compileTimeline(plan, program).final.bonuses).toEqual([]);
  expect(compileTimeline(plan, program, { kill: true }).final.bonuses.map(b => b.attributes)).toEqual([{ 1001: 1500 }]);
  const battle = createBattle(program.triggers);
  for (let time = 1; time <= 6; time++) battle.dispatch({ kind: 'second', time, actor: 'main' });
  expect(battle.stacks('1901100:0')).toBe(5);
});
