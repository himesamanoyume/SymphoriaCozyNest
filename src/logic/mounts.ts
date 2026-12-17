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

export const mountCount = mounts.length;
const entries = mounts.flatMap(mount => {
  const pet = PET_BY_ID.get(mount.id)!;
  const size = sizes.find(s => mount.cm <= s.upper)!;
  return mount.speeds.map(speed => ({ ...mount, ...speed, pet, size }));
});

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
