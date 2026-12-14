import { expect, it } from 'vitest';
import { evaluateAxis, parseAxisShare } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { original, corrected } from './fixtures/symphoria';
import { entries } from './fixtures/data';

it('原始轴和动作修正版均可独立往返，保留分组、ID 和目标人数', () => {
  for (const share of [original, corrected]) {
    expect(parseAxisShare(JSON.parse(JSON.stringify(share)))).toEqual(share);
    expect(share.groups).toHaveLength(9);
    expect(new Set(share.segments.map(s => s.id)).size).toBe(47);
    expect(share.segments.filter(s => s.hits === 5)).toHaveLength(11);
    expect(entries(share)).toHaveLength(47);
  }
  expect(original.segments.filter(s => s.componentKey === '10700101:2')).toHaveLength(16);
  expect(corrected.segments.map(s => s.id)).toEqual(original.segments.map(s => s.id));
  expect(corrected.segments.filter(s => s.componentKey === '10700101:seg:8')).toHaveLength(4);
  expect(corrected.segments.filter(s => s.componentKey === '10700101:seg:9')).toHaveLength(12);
  expect(corrected.segments.filter(s => s.componentKey === '10700101:mark:木')).toHaveLength(3);
});

it.each([4, 5])('各 %i 枚开场：星决前满印记，六轮先风后木，命中人数不放大费用', n => {
  const result = evaluateAxis(entries(corrected), { '1': 1000 }, 100, () => DEFAULT_TARGET, {}, { 风: n, 木: n });
  expect(result.valid).toBe(true);
  expect([12, 17, 32, 47].map(i => result.rows[i - 1].after)).toEqual([
    { 风: 5, 木: 5 }, { 风: 3, 木: 3 }, { 风: 0, 木: 3 }, { 风: 0, 木: 0 },
  ]);
  expect(result.consumption).toEqual({ 风: 5, 木: 5 });
});
