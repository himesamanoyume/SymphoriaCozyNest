import { expect, it } from 'vitest';
import { valuesFor } from '../../src/combat/rules/values';
import { read } from './fixtures/data';
import type { SoulessenceData } from '../../src/logic/soulessence';
import { combatVersion, heroProfiles, soulEffects, soulHash } from '../../src/data/combatRules';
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
