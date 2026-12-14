import type { AxisShare } from '../../../src/logic/axis';

// 1.0.12 分享样本。保留原始 ID、参考父行和最后三轮的风/木冲突，不能用修正版覆盖它。
const ids = `1797144462246-mve5l 1797144468469-ex3le
1797144509411-rk14u 1797145067038-q6f7h 1797144513439-m1ho5 1797145073657-s7ji2 1797144622675-gfy4h
1797144625987-0z8c4 1797145079524-yyjf1 1797144628320-hhu3d 1797145061477-hn2n7 1797144631490-cjt8s
1797144932545-h1nhb 1797144940422-b07qd 1797144943826-8kfra 1797144954416-ztv6a 1797144958427-g5kmb
1797145012014-rj53m 1797145021735-rfb3d 1797145015655-aw3w5 1797145088707-c8ysv 1797145118146-kqct7
1797145133364-ietky 1797145133364-lcdjf 1797145133364-kson2 1797145133364-bg96g 1797145133364-7q3fy
1797145136156-dfh08 1797145136156-o6vuy 1797145136156-qzvi0 1797145136156-sx2dn 1797145136156-y8o77
1797145138454-3wfrc 1797145138454-x3x1d 1797145138454-lbljq 1797145138454-3numg 1797145138454-0dir7
1797145153371-gc5a2 1797145153371-62lln 1797145153371-obalz 1797145153371-7sk0s 1797145153371-9t60m
1797145155145-axzfw 1797145155145-2byht 1797145155145-unaun 1797145155145-8p168 1797145155145-afy0x`.split(/\s+/);
const groups = [
  ['1797144473763-ujyi8', '出场', '#d94f8a'],
  ['1797144550496-de40c', '积攒风息', '#c96b9f'],
  ['1797144963617-8p3ol', '大招', '#a06bd9'],
  ['1797145124885-r28m4', '重击循环', '#7b7be0'],
  ['1797145133364-grgv6', '重击循环', '#7b7be0'],
  ['1797145136156-1bg6j', '重击循环', '#7b7be0'],
  ['1797145138454-uy9h3', '重击循环', '#4f8fd9'],
  ['1797145153371-70yuc', '重击循环', '#4f8fd9'],
  ['1797145155145-kvj8e', '重击循环', '#4f8fd9'],
].map(([id, name, color]) => ({ id: `axis-${id}`, name, description: '', color }));
const basic = ['01:seg:0', '01:2', '01:seg:1', '01:2', '01:seg:6'];
const heavy = ['01:seg:4', '01:2', '01:seg:4', '01:2', '01:mark:风'];
const keys = [
  ['21:0', '21:1'], [...basic, ...basic],
  ['13:seg:0', '13:seg:1', '13:seg:2', '13:mark:风', '13:mark:木'],
  ...Array(6).fill(heavy) as string[][],
];
const produce: Record<number, Record<string, number>> = { 1: { 木: 1 }, 12: { 风: 1 } };
const consume: Record<number, Record<string, number>> = {
  16: { 风: 2 }, 17: { 木: 2 }, 22: { 风: 1 }, 27: { 风: 1 }, 32: { 风: 1 },
  37: { 木: 1 }, 42: { 木: 1 }, 47: { 木: 1 },
};
export const original: AxisShare = {
  version: 1, heroId: '107001', heroName: '西芙莉雅', groups,
  segments: keys.flatMap((rows, group) => rows.map(key => ({ key, group }))).map(({ key, group }, i) => ({
    id: `axis-${ids[i]}`, componentKey: `107001${key}`,
    hits: group === 2 || key.includes('mark:') ? 5 : 1,
    consume: consume[i + 1] ?? {}, produce: produce[i + 1] ?? {}, groupId: groups[group].id,
  })),
};

// 用户确认的动作意图，仅适用于此样本。没有在此手填衍生的绽放伤害。
export const corrected = structuredClone(original);
corrected.segments.forEach((row, i) => {
  if (row.componentKey === '10700101:2') row.componentKey = i < 12 ? '10700101:seg:8' : '10700101:seg:9';
  if ([37, 42, 47].includes(i + 1)) row.componentKey = '10700101:mark:木';
});
