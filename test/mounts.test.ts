import { expect, it } from 'vitest';
import mounts from '../src/data/mounts.json';
import { mountGroups } from '../src/logic/mounts';

const rows = mountGroups.flatMap(group => group.rows);

it('每种可骑乘方式恰好归入一个尺寸组，隐藏玩法不进榜', () => {
  const actual = rows.map(r => `${r.pet.id}:${r.mode}`);
  const expected = mounts.flatMap(m => m.speeds.map(s => `${m.id}:${s.mode}`));
  expect(actual.sort()).toEqual(expected.sort());
  expect(new Set(actual).size).toBe(actual.length);
  expect(rows.some(r => r.pet.name === '断牙铁鬃霸主')).toBe(false);
});

it('同一只奇波分环境取速度，固定形态不套随机倍率', () => {
  const speeds = (name: string) => rows.filter(r => r.pet.name === name).map(r => [r.mode, r.min, r.max]);
  expect(speeds('星鳐')).toEqual([['背骑飞行', 552, 660], ['游泳', 802, 959]]);
  expect(speeds('洛伊莱')).toEqual([['陆行', 850, 850], ['背骑飞行', 750, 750]]);
  expect(speeds('苗鸡')).toEqual([['滑翔伞', 414, 495], ['滑翔伞', 350, 350]]);
  expect(speeds('河狸大师')).toContainEqual(['游泳', 772, 924]);
  for (const name of ['绒绒云', '雷雷云']) expect(speeds(name)).toEqual([['陆行', 506, 605]]);
});

it('同速先看身高，前三只保留第三名并列；背骑和悬挂单独比较', () => {
  const top = (mode: string, size: string) => mountGroups.find(g => g.mode === mode && g.size.name === size)!
    .leaders.map(r => r.pet.name);
  expect(top('陆行', '中型').slice(0, 2)).toEqual(['烈豹', '霆羽兽']);
  expect(top('陆行', '中型')).toEqual(expect.arrayContaining(['烈焰角牛', '碧羽灵龙', '利牙虎']));
  expect(top('陆行', '中型')).not.toContain('霜刃狼');
  expect(top('背骑飞行', '中型')[0]).toBe('碧羽灵龙');
  expect(top('背骑飞行', '超大型')).toEqual(['燎焰炽龙']);
  expect(top('悬挂飞行', '超大型')).toEqual(['森彩灵蝶']);
  expect(top('悬挂飞行', '小型')).toEqual(['飞信雀']);
});
