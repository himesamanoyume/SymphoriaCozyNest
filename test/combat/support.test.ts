import { expect, it } from 'vitest';
import { soulDynamicTeam, soulTeamContribution } from '../../src/logic/soulessence';
import { collectTeamContext, parseTeamMods } from '../../src/logic/teamSolve';
import { layersFromCasts, parseBuffText, supportCasts, teammateCasts } from '../../src/logic/team';

it('星携技按入场/离场位置执行，不加入极限反击或格挡派生', () => {
  const plans = Object.values(heroes).map(h => supportCasts(h.skills));
  expect(plans.filter(p => p[0].kind === '星携技')).toHaveLength(11);
  expect(plans.filter(p => p.at(-1)?.kind === '星携技')).toHaveLength(11);
  expect(plans.flat().some(c => /【极限反击】|【精准防御】|【星结合击】/.test(c.text))).toBe(false);
  const support = { opening: {}, payments: [] };
  const ctx = collectTeamContext(data, [member('107001'), member('111001'), member('108002')], {}, heroes, 0, undefined, null, {}, {}, {}, support);
  expect(ctx.bundles.find(b => b.name.includes('扬翼'))?.attributes['8']).toBe(800);
  expect(ctx.bundles.find(b => b.name.includes('萨满的祈愿'))?.attributes['8']).toBeGreaterThan(1500);
});
import { computeDamage, DEFAULT_TARGET } from '../../src/logic/damage';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const souls = read('soulessence').items;
const member = (heroId: string, grade = 0) => ({ heroId, grade, level: 100, equipment: [], pet: null });
const withSupport = (id: string, grade: number) => collectTeamContext(data, [member('107001'), member(id, grade)], {}, heroes, 0);

it('队友定弦在达到门槛且安排对应施放后才改变主控收益', () => {
  expect(withSupport('111001', 3).mods.vulnerability).toBeUndefined();
  expect(withSupport('111001', 4).mods.vulnerability).toBe(15);
  expect(withSupport('107003', 5).bundles.some(b => b.attributes['127'])).toBe(false);
  expect(withSupport('107003', 6).bundles.some(b => b.attributes['127'] === 1800)).toBe(true);
  expect(withSupport('108002', 1).bundles.some(b => b.attributes['8'] === 2000)).toBe(true);
  const echo = withSupport('112002', 1).bundles.find(b => b.name.includes('不许捣乱哦'));
  expect(echo?.attributes['1001']).toBe(1600);
});
const layers = (hero: string) => layersFromCasts(teammateCasts(heroes[hero].skills));
it('热火朝天按星级和不同印记种类计算，空库存不能虚增一层', () => {
  const id = '10196', item = souls[id];
  for (const star of [1, 5]) {
    const value = star === 1 ? 320 : 640;
    const choice = { id, star, level: 100 };
    expect(soulTeamContribution(item, choice, {}).attributes).toEqual({});
    const marks = { 风: 3, 木: 2 };
    expect(soulTeamContribution(item, choice, marks).attributes['1001']).toBe(value);
    expect(soulDynamicTeam(item, marks, true, star)['1001']).toBe(value);
  }
});
it('暗中观察、一点都不痛不能由护盾代替治疗触发', () => {
  for (const id of ['10132','10175']) {
    const choice = { id, level: 100, star: 1 };
    const result = (hero: string) => soulTeamContribution(souls[id], choice, {}, true, [], layers(hero)).attributes;
    expect(result('108005')).toEqual({});
    expect(result('107002')['1001']).toBe(id === '10132' ? 900 : 1000);
  }
});
it('类别团队增伤、全队伤害与限定星鸣施放的乘区分开判断', () => {
  expect(parseBuffText('全队重击伤害提高15%').attributes).toEqual({ 127: 1500 });
  expect(parseBuffText('全队伤害提高32%').attributes).toEqual({ 21: 3200 });
  const text = '携带者施放星鸣技后，全队全属性伤害提高25%，持续30秒。';
  expect(parseTeamMods(text, {}, { castsByKind: { 普攻: 1 } })).toEqual({});
  expect(parseTeamMods(text, {}, { castsByKind: { 星鸣技: 1 } })).toEqual({ allElement: 25 });
});
it('不具备架势条的敌人不受强制破架势加成', () => {
  const attack = entries(corrected)[0].component;
  const target = { ...DEFAULT_TARGET, broken: true, canBreak: false };
  const damage = (breakDamage: number) => computeDamage(attack, { 1: 1000 }, 100, target, { breakDamage }).expected;
  expect(damage(100)).toBe(damage(0));
});
