import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { giftCatalog } from '../scripts/wiki/gifts.mjs';
import { gifts, partners, resourceVersion } from '../src/data/gifts.json';

const meta = JSON.parse(readFileSync('public/data/meta.json', 'utf8'));

it('十种牵绊礼物与伙伴均可离线显示，每位伙伴在三个好感档中各有一份钟爱礼物', () => {
  expect(resourceVersion).toBe(meta.resourceVersion);
  expect(gifts.map(g => g.heroes.length)).toEqual([7, 5, 5, 5, 5, 5, 4, 8, 11, 11]);
  expect(gifts.filter(g => g.heroes.includes('104001')).map(g => g.name)).toEqual(['手捧花束', '特制花草茶', '桌上游戏组合']);
  expect(new Set(gifts.map(g => g.id)).size).toBe(10);
  expect(Object.keys(partners)).toHaveLength(22);
  for (const gift of gifts) {
    expect(existsSync(`public${gift.image}`)).toBe(true);
    expect(gift.favourValue).toBe(gift.normalValue * 1.5);
    expect(new Set(gift.heroes).size).toBe(gift.heroes.length);
    for (const id of gift.heroes) expect(partners).toHaveProperty(id);
  }
  const { heroes } = JSON.parse(readFileSync('public/data/loadout.json', 'utf8'));
  for (const [id, partner] of Object.entries(partners)) {
    expect(heroes).toContainEqual(expect.objectContaining({ id, ...partner }));
    expect(existsSync(`public/data/media/heroes/${id}.webp`)).toBe(true);
    expect(gifts.filter(g => g.heroes.includes(id)).map(g => g.favourValue)).toEqual([120, 240, 360]);
  }
});

it('从角色偏好反查同一礼物，空偏好不列入，同一角色重复、数值冲突与混版均拒绝', () => {
  const toy = { id: '110001', name: '苗鸡玩偶', image: { url: '/toy.png' }, shared: false, normalValue: 80, favourValue: 120 };
  const hero = (id: string, items = [toy], version = resourceVersion) => ({ id, title: id, profession: '3', heroProfile: { sourcePackageVersion: version, gifts: items } });
  const data = giftCatalog([hero('107001'), hero('107002'), hero('199001', [])], resourceVersion);
  expect(data.gifts[0].heroes).toEqual(['107001', '107002']);
  expect(data.partners['107001']).toEqual({ name: '107001', profession: '3' });
  expect(data.partners).not.toHaveProperty('199001');
  expect(() => giftCatalog([hero('107001', [toy, toy])], resourceVersion)).toThrow(/重复/);
  expect(() => giftCatalog([hero('107001'), hero('107002', [{ ...toy, normalValue: 160, favourValue: 240 }])], resourceVersion)).toThrow(/冲突/);
  expect(() => giftCatalog([hero('107001', [toy], 'old')], resourceVersion)).toThrow(/同版本/);
});
