import { expect, it } from 'vitest';
import { evaluateAxis, parseAxisShare } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { corrected } from './fixtures/symphoria';
import { entries } from './fixtures/data';

it('正式轴往返保留分组、ID、目标人数和两种露米动作', () => {
  expect(parseAxisShare(JSON.parse(JSON.stringify(corrected)))).toEqual(corrected);
  expect(corrected.groups).toHaveLength(9);
  expect(new Set(corrected.segments.map(s => s.id)).size).toBe(47);
  expect(corrected.segments.filter(s => s.hits === 5)).toHaveLength(11);
  const axis = entries(corrected);
  expect(axis).toHaveLength(47);
  expect(axis.some(e => e.component.reference)).toBe(false);
  for (const [index, row] of axis.entries()) {
    if (row.component.nativeSkillId === '48005602') expect(axis[index - 1].component.nativeElementId).toBe(107001081);
  }
  expect(corrected.segments.filter(s => s.componentKey === '10700101:seg:8')).toHaveLength(4);
  expect(corrected.segments.filter(s => s.componentKey === '10700101:seg:9')).toHaveLength(12);
  expect(corrected.segments.filter(s => s.componentKey === '10700101:mark:木')).toHaveLength(3);
});

it.each([4, 5])('各 %i 枚开场：星决前满印记，六轮先风后木，命中人数不放大费用', n => {
  const result = evaluateAxis(entries(corrected), { '1': 1000 }, 100, () => DEFAULT_TARGET, {}, { 风: n, 木: n });
  expect(result.valid).toBe(true);
  const edited = result.rows.filter(r => !r.derived);
  expect(edited.map(r => r.parent)).toEqual(corrected.segments.map((_, i) => i));
  expect(result.rows.filter(r => r.derived === '绽放')).toHaveLength(6);
  expect([12, 17, 32, 47].map(i => edited[i - 1].after)).toEqual([
    { 风: 5, 木: 5 }, { 风: 3, 木: 3 }, { 风: 0, 木: 3 }, { 风: 0, 木: 0 },
  ]);
  expect(result.consumption).toEqual({ 风: 5, 木: 5 });
});
