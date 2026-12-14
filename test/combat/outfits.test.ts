import { expect, it } from 'vitest';
import { searchOutfits } from '../../src/logic/solver';
import { data } from './fixtures/data';

const item = (id: string, slot: number) => ({ ...data.equipment[0], id, slot });

it('束宽覆盖小池时与全枚举一致，跨批同分稳定且末尾空部位不影响完整标记', async () => {
  const a = Array.from({ length: 13 }, (_, i) => item(`a${i}`, 1));
  const b = Array.from({ length: 10 }, (_, i) => item(`b${i}`, 3));
  const seen: string[] = [], batches: [number, boolean][] = [];
  const best = await searchOutfits([a, [], b, [], []], a.length, async (rows, complete) => {
    batches.push([rows.length, complete]);
    return rows.map(row => {
      if (complete) seen.push(`${row[0]!.id}:${row[2]!.id}`);
      const index = Number(row[0]!.id.slice(1)) * 10 + Number(row[2]?.id.slice(1) ?? 0);
      return { coverage: index === 128 ? 0.5 : 1, score: !complete ? 0 : index === 95 ? 127 : index,
        blockedRows: index === 129 ? ['前置未满足'] : [] };
    });
  });
  expect(batches).toEqual([[13, false], [96, true], [34, true]]);
  expect(seen).toEqual(a.flatMap(x => b.map(y => `${x.id}:${y.id}`)));
  expect(best.map(v => v?.id ?? null)).toEqual(['a9', null, 'b5', null, null]);
});

it('无候选不构造试穿，漏掉某套评分必须拒绝而非静默丢弃', async () => {
  expect(await searchOutfits([[], [], [], [], []], 1, async () => { throw Error('空池不求值'); })).toEqual(Array(5).fill(null));
  await expect(searchOutfits([[item('a', 1)]], 1, async () => [])).rejects.toThrow('数量与评分不符');
});
