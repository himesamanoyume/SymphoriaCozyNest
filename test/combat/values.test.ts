import { expect, it } from 'vitest';
import { valuesFor } from '../../src/combat/rules/values';
import { read } from './fixtures/data';
import type { SoulessenceData } from '../../src/logic/soulessence';
import { combatVersion, gear, heroProfiles, soulEffects, soulHash } from '../../src/data/combatRules';
import { data as roster } from './fixtures/data';
import { computeMainStats } from '../../src/logic/stats';
import { createHash } from 'node:crypto';

it('正式灵子主表、职业及等级成长独立校验，五档文字槽与共用规则绑定', () => {
  const data: SoulessenceData = read('soulessence');
  expect(data.version).toBe(combatVersion);
  expect(createHash('sha256').update(JSON.stringify(data)).digest('hex')).toBe(soulHash);
  expect(Object.keys(data.items)).toHaveLength(80);
  expect(Object.keys(soulEffects)).toHaveLength(400);
  for (const item of Object.values(data.items)) {
    expect(item.maxLevel).toBe(100);
    expect(Object.keys(item.base)).toEqual(['1', '3', '5']);
    for (const values of [...Object.values(item.base), item.substat!.values]) expect(values).toHaveLength(100);
    expect(item.skill!.levels.map(row => row.level)).toEqual([1, 2, 3, 4, 5]);
  }
  expect(heroProfiles['107001']).toEqual({ name: '西芙莉雅', profession: '3' });
  expect(data.items['10253']).toMatchObject({ name: '星之意志', profession: '增幅', skill: { id: '1901020' } });
  expect(data.items['10253'].substat!.values[99]).toBe(1680);
  expect(data.items['10001'].substat).toMatchObject({ id: '230', ratio: false });
});

it('装备按主表关联等级曲线和升星组，词条优先用实际属性，两件套不取技能名中的旧数值', () => {
  expect(roster.equipment).toHaveLength(147);
  expect(roster.entries).toHaveLength(254);
  expect(Object.keys(gear.effects)).toHaveLength(78);
  expect(valuesFor('19998201', 4)).toEqual([800]);
  expect(valuesFor('19998209', 4)).toEqual([2500]);
  expect(valuesFor('19998213', 4)).toEqual([250]);
  expect(roster.entries.find(e => e.id === '1008' && e.level === 1)).toMatchObject({ attributes: { 231: 175 }, description: '超限会心率提高1.75%' });
  expect(roster.entries.find(e => e.id === '1018' && e.level === 1)?.attributes).toEqual({ 1005: -100, 29: 350 });
  expect(valuesFor('1001', 10)).toEqual([390, 120]);
  expect(gear.sets['7'].attributes).toEqual({ 2229: 120 });
  expect(gear.sets['15'].attributes).toEqual({ 23: 2000 });
  expect(gear.sets['16'].attributes).toEqual({ 105: 1000 });
  const book = roster.equipment.find(e => e.id === '1469011')!;
  expect(book.entries).toContainEqual({ id: '1012', level: 3, star: 6 });
  expect(book.attributeNames).toContain('木属性伤害增幅');
  expect(computeMainStats(book, { id: book.id, quality: 5, level: 15, star: 6 }, '1').map(m => [m.id, m.total])).toEqual([['105', 3000], ['55', 3600]]);
  expect(roster.equipment.find(e => e.id === '1010211')!.main[0].levels[0].value).toBe(7);
});

it('灵子全部五档的顺序和单位一致，固定点数不放大一百倍', () => {
  const data: SoulessenceData = read('soulessence');
  let count = 0;
  for (const soul of Object.values(data.items)) for (const lv of soul.skill!.levels) {
    const expected = [...lv.description.matchAll(/([\d.]+)(%|点)/g)].map(m => m[2] === '%' ? Math.round(Number(m[1]) * 100) : Number(m[1]));
    expect(valuesFor(soul.skill!.id, lv.level)).toEqual(expected);
    count++;
  }
  expect(count).toBe(400);
  expect(valuesFor('1900350', 2)).toEqual([750, 1500]);
  expect(valuesFor('1901150', 1)).toEqual([1.6]);
  expect(valuesFor('1024', 2)).toEqual([36, 600]);
  expect(() => valuesFor('1024', 4)).toThrow(/缺少效果参数/);
});
it('角色成长使用突破后的实际等级模板，满级不重复追加突破，星临者无好感加成', () => {
  const hero = roster.heroes.find(h => h.id === '107001')!;
  expect(hero.base).toHaveLength(100);
  expect(hero.base[49]['1']).toBe(10194 * 306 / 10000);
  expect(hero.base[50]['1']).toBe(10194 * 314 / 10000);
  expect(hero.base[99]).toMatchObject({ 1: 740.0844, 3: 153.008, 5: 3544.2, 7: 500, 8: 15000, 229: 422.4, 230: 375 });
  expect(hero.favorability[0]).toEqual({ level: 1, attributes: { 2001: 6 } });
  expect(roster.heroes.find(h => h.id === '199001')?.favorability).toEqual([]);
  expect(roster.attributes.find(a => a.id === '230')?.ratio).toBe(false);
  expect(roster.attributes.find(a => a.id === '118')?.ratio).toBe(true);
});
