// 角色详情的 heroProfile.gifts 只列钟爱礼物。按物品 ID 反查伙伴，不能按图标或译名合并。
import path from 'node:path';
import { ROOT, downloadMedia, writeJson } from './common.mjs';

export function giftCatalog(details, resourceVersion) {
  const gifts = new Map();
  const partners = {};
  for (const { id, title, profession, heroProfile } of details) {
    if (heroProfile?.sourcePackageVersion !== resourceVersion || !Array.isArray(heroProfile?.gifts)) {
      throw Error(`角色 ${id} 缺少同版本的礼物偏好数据`);
    }
    for (const { id: item, name, image, normalValue, favourValue, shared } of heroProfile.gifts) {
      if (!/^\d+$/.test(item) || !name || !image?.url || shared !== false || !Number.isInteger(normalValue)
        || normalValue <= 0 || favourValue !== normalValue * 1.5) throw Error(`礼物规则发生变化：${id}/${item}`);
      const gift = gifts.get(item) ?? { id: item, name, normalValue, favourValue, image: image.url, heroes: [] };
      if (gift.name !== name || gift.normalValue !== normalValue || gift.image !== image.url || gift.heroes.includes(id)) {
        throw Error(`重复或冲突的礼物记录：${id}/${item}`);
      }
      if (!profession) throw Error(`角色 ${id} 缺少职业`);
      partners[id] = { name: title, profession };
      gift.heroes.push(id);
      gifts.set(item, gift);
    }
  }
  if (!gifts.size) throw Error('未找到钟爱礼物');
  return { resourceVersion, partners, gifts: [...gifts.values()].sort((a, b) => a.id.localeCompare(b.id)) };
}

export async function writeGifts(details, resourceVersion) {
  const data = giftCatalog(details, resourceVersion);
  for (const gift of data.gifts) gift.image = await downloadMedia(gift.image, 'gifts', gift.id);
  await writeJson(path.join(ROOT, 'src', 'data', 'gifts.json'), data);
  console.log(`[礼物偏好] ${data.gifts.length} 种礼物，${Object.keys(data.partners).length} 名伙伴`);
}
