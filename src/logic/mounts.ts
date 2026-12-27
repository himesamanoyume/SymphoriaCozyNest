import mounts from '../data/mounts.json';
import { PET_BY_ID } from '../logic';

// 这里按图鉴身高比较探索时的体量，不沿用家园设施的体型限制。
const sizes = [
  { name: '小型', range: '≤ 150 cm', upper: 150 },
  { name: '中型', range: '151–200 cm', upper: 200 },
  { name: '大型', range: '201–250 cm', upper: 250 },
  { name: '超大型', range: '> 250 cm', upper: Infinity },
];
const modes = ['陆行', '背骑飞行', '悬挂飞行', '游泳', '滑翔伞'];

export const mountCatalog = mounts.map(mount => {
  const pet = PET_BY_ID.get(mount.id)!;
  const size = sizes.find(s => mount.cm <= s.upper)!;
  return { ...mount, pet, size };
});
export const mountCount = mountCatalog.length;
export const mountById = new Map(mountCatalog.map(m => [m.id, m]));
const entries = mountCatalog.flatMap(mount => mount.speeds.map(speed => ({ ...mount, ...speed })));

export function speedDisplay(mount: typeof mountCatalog[number], speed: typeof mount.speeds[number]) {
  const { mode, min, max } = speed;
  if (mode === '游泳' && mount.id === '500295') return {
    upper: '约 1000', range: `约 ${min}–1000`, hint: '速度推算', target: 1000,
    note: '按游泳倍率推算为 1001，取整规则待确认，推荐目标取 1000。',
  };
  if (mode === '游泳' && mount.id === '500263') return {
    upper: `约 ${max}`, range: `约 ${min}–${max}`, hint: '速度推算', target: max,
    note: `按 120% 游泳倍率推算，游泳速度上界为 ${max}。`,
  };
  return { upper: max, range: mount.fixed ? `固定 ${max}` : `${min}–${max}`, target: max };
}

export const mountGroups = modes.flatMap(mode => sizes.flatMap(size => {
  const rows = entries.filter(row => row.mode === mode && row.size === size)
    .sort((a, b) => b.max - a.max || a.cm - b.cm);
  if (!rows.length) return [];
  // 第三只的速度是展示下限，不能把同速的其余候选裁掉。
  const cutoff = rows[Math.min(2, rows.length - 1)].max;
  return [{ mode, size, rows, leaders: rows.filter(row => row.max >= cutoff) }];
}));

export type MountGroup = typeof mountGroups[number];
export type MountRow = typeof entries[number];
