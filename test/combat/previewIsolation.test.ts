import { expect, it } from 'vitest';
import { computeStats } from '../../src/logic/stats';
import { collectSelfSkillBuffs } from '../../src/logic/selfBuffs';
import { teamReplay } from '../../src/combat/replayTeam';
import { compileSkills } from '../../src/combat/axisCompiler';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { data, heroes, bundle, read } from './fixtures/data';
import { memberEffects } from '../../src/combat/engine/memberEffects';

it('空轴也用准备与入场快照，主控不预付技能，队友实际交接、灵子和印记与第一击一致', () => {
  const hero = data.heroes.find(h => h.id === '107001')!;
  const member = (heroId: string) => ({ heroId, grade: 0, level: 100, equipment: [], pet: null });
  const team = [member(hero.id), { ...member('107002'), soul: { id: '10240', level: 100, star: 5 } }, member('111001')];
  const input = { data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, targetFor: () => DEFAULT_TARGET,
    battle: {}, soulData: read('soulessence'), preparation: { alternate: false } };
  const empty = teamReplay({ ...input, axis: [] }, 'page')(team);
  expect(empty.score).toBe(0);
  expect(empty.axisResult.rows).toEqual([]);
  expect(empty.ctx.support?.payments).toEqual([]);
  expect(empty.opening).toEqual({ 风: 4, 木: 1 });
  const effects = memberEffects(empty.ctx, [], empty.axisResult, 0, false);
  expect(effects.get(1)?.get('10700261')?.stacks).toBe(4);
  expect(effects.get(1)?.has('10700213')).toBe(false);
  expect(effects.get(1)?.has('1901080')).toBe(true);
  expect(effects.get(2)?.get('11100161')?.stacks).toBe(4);
  const basic = compileSkills(hero.id, heroes[hero.id], {}, bundle, 0).flatMap(s => s.damage).find(d => d.category === '普攻' && !d.reference)!;
  const axis = [{ component: basic, produce: {}, consume: { 风: 4, 木: 1 } }];
  const first = teamReplay({ ...input, axis })(team);
  expect(first.opening).toEqual(empty.opening);
  expect(first.axisResult.rows[0].snapshot!.panel).toEqual(empty.axisResult.final!.panel);
});

it('事件轴不从未来版本的技能或定弦文字预付增益；仅旧文本适配器可读文字', () => {
  const preview = { name: '新角色', skills: [{ id: '12345661', title: '新天赋', levels: [{ level: 1, description: '自身攻击力提高70%。' }] }] };
  expect(collectSelfSkillBuffs(preview).bundles[0].attributes).toEqual({ 1001: 7000 });
  expect(collectSelfSkillBuffs(preview, {}, { eventAxis: true })).toEqual({ bundles: [], mods: {} });
  for (const hero of data.heroes) {
    const grades = hero.grades.map(g => Object.keys(g.attributes).length ? g : { ...g, description: '自身攻击力提高70%。自身超限伤害提高30%。' });
    const sel = { level: 100, favorability: 1, grade: 6, equipment: [] };
    const event = computeStats(data, { ...hero, grades }, sel, [], undefined, [], { eventAxis: true });
    expect(event.bundles.filter(b => b.name.startsWith('定弦')).map(b => b.name.slice(0, 4))).toEqual(['定弦 3', '定弦 5']);
    expect(event.selfMods).toEqual({});
  }
});

it('忒拉拉一定弦保留生命高门槛，12%加成不进白值；获得炽腾后另加8%', () => {
  const hero = data.heroes.find(h => h.id === '108001')!;
  expect(hero.grades[0].description).toContain('大于等于生命值上限80%时，自身攻击力提高12%');
  const comp = compileSkills(hero.id, heroes[hero.id], {}, bundle, 2).flatMap(s => s.damage);
  const axis = ['普攻', '星鸣技'].map(kind => ({ component: comp.find(d => d.category === kind && !d.reference && d.type === 'normal')!, produce: {}, consume: {} }));
  const run = (grade: number, highHp: boolean) => teamReplay({ data, hero, heroSkills: heroes, axis, mainIndex: 0,
    petMap: {}, targetFor: () => DEFAULT_TARGET, battle: { highHp } })([{ heroId: hero.id, grade, level: 100, equipment: [], pet: null }]);
  const off = run(2, false), on = run(2, true);
  expect(run(0, true).stats.totals['1001']).toBe(0);
  expect(off.stats.totals['1001']).toBe(0);
  expect(on.stats.whiteTotals['1']).toBe(off.stats.whiteTotals['1']);
  expect(on.axisResult.rows[0].snapshot!.panel['1001']).toBe(1200);
  expect(on.axisResult.final!.panel['1001']).toBe(2000);
  expect(on.score).toBeGreaterThan(off.score);
});

it('寒悠悠二、四定弦只改客户端倍率，璐璐卡一定弦召唤后才提高暴伤', () => {
  const cast = (id: string, grade: number) => {
    const hero = data.heroes.find(h => h.id === id)!;
    const comp = compileSkills(id, heroes[id], {}, bundle, grade).flatMap(s => s.damage);
    const axis = ['普攻', '星鸣技', '星决技'].map(kind => ({ component: comp.find(d => d.category === kind && !d.reference && d.type === 'normal')!, produce: {}, consume: {} }));
    return teamReplay({ data, hero, heroSkills: heroes, axis, mainIndex: 0, petMap: {}, targetFor: () => DEFAULT_TARGET,
      battle: {} })([{ heroId: id, grade, level: 100, equipment: [], pet: null }]);
  };
  const fire = cast('101003', 4);
  expect(fire.axisResult.rows.slice(1).map(r => r.component.formula?.gradeBonusBp)).toEqual([800, 1000]);
  const water = cast('108002', 1);
  expect(water.axisResult.rows.map(r => r.snapshot!.panel['8'])).toEqual([15000, 17000, 17000]);
  for (const result of [water, fire]) expect(result.selfSkillBuffs).toEqual({ bundles: [], mods: {} });
});
