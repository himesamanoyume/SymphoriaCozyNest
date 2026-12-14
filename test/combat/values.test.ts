import { expect, it } from 'vitest';
import { valuesFor } from '../../src/combat/rules/values';
import { read } from './fixtures/data';
import type { SoulessenceData } from '../../src/logic/soulessence';

it('灵子全部五档的顺序和单位一致，固定点数不放大一百倍', () => {
  const data: SoulessenceData = read('soulessence');
  let count = 0;
  for (const soul of Object.values(data.items)) for (const lv of soul.skill!.levels) {
    const expected = [...lv.description.matchAll(/([\d.]+)(%|点)/g)].map(m => m[2] === '%' ? Math.round(Number(m[1]) * 100) : Number(m[1]));
    expect(valuesFor(soul.skill!.id, lv.level)).toEqual(expected);
    count++;
  }
  expect(count).toBe(385);
  expect(valuesFor('1900350', 2)).toEqual([750, 1500]);
  expect(valuesFor('1901150', 1)).toEqual([1.6]);
  expect(valuesFor('1024', 2)).toEqual([36, 600]);
  expect(() => valuesFor('1024', 4)).toThrow(/缺少效果参数/);
});
