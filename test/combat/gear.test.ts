import { expect, it } from 'vitest';
import { AXIS_SETS, AXIS_SOULS, compileAxisEffects } from '../../src/combat/rules/axisEffects';
import { compileTimeline } from '../../src/combat/engine/timeline';
import { prepareAxis, type AxisEntry } from '../../src/logic/axis';
import { data, entries, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';
import type { SoulessenceData } from '../../src/logic/soulessence';

const basic = entries(corrected)[2].component;
function row(action: string, consume = {}, produce = {}, element = '风'): AxisEntry {
  return { component: { ...basic, key: `${action}:0`, category: action, element, hits: 1, block: undefined }, consume, produce };
}
function timeline(id: string, rows: AxisEntry[], opening = {}, level = 5) {
  const program = compileAxisEffects([{ id, label: id, level, text: '' }]);
  return compileTimeline(prepareAxis(rows, opening), program);
}
const values = (id: string, rows: AxisEntry[], attr: string, opening = {}, level = 5) =>
  timeline(id, rows, opening, level).rows.map(r => r[0].state.bonuses.reduce((v, b) => v + (b.attributes[attr] ?? 0), 0));
const normal = row('普攻'), heavy = row('重击'), echo = row('星鸣技'), ult = row('星决技');

it('全星级动态规则可执行且引用的数值存在', () => {
  const souls: SoulessenceData = read('soulessence');
  for (const item of Object.values(souls.items)) if (item.skill && AXIS_SOULS.has(item.skill.id)) {
    for (const level of item.skill.levels) expect(compileAxisEffects([{ id: item.skill.id, label: item.name, level: level.level, text: level.description }]).triggers.length).toBeGreaterThan(0);
  }
  const actual = new Set(data.equipment.flatMap(e => e.set?.effects.filter(f => f.pieces === 4).map(f => f.id) ?? []));
  for (const id of AXIS_SETS) expect(actual.has(id)).toBe(true);
});
it('今日风平浪静需要在星鸣后再放星决；修行中不把后续光伤增益倒灌第一击', () => {
  expect(values('1901280', [ult, echo, heavy, ult], '21')).toEqual([0, 0, 0, 900]);
  expect(values('1901010', [row('普攻', {}, {}, '光'), row('普攻', {}, {}, '地'), heavy], '59')).toEqual([0, 0, 5000]);
});
it('库存阈值在消费后撤销；羽夜的暴击只作用于重击', () => {
  expect(values('1900460', [row('普攻', {}, { 雷: 2 }), row('星决技', { 雷: 1 }), echo], '133')).toEqual([0, 2700, 0]);
  expect(values('1900650', [normal, heavy, normal], '7', { 光: 2 })).toEqual([0, 2000, 0]);
});
it('热火朝天按新增种类，迫不及待按两枚，碧空之下要先叠够威势', () => {
  expect(values('1900790', [row('普攻', {}, { 木: 1 }), row('普攻', {}, { 木: 1 }), row('普攻', {}, { 风: 1 }), normal], '1001', {}, 1)).toEqual([0, 320, 320, 640]);
  expect(values('1901110', [row('普攻', { 风: 1 }), row('普攻', { 木: 1 }), normal], '1229', { 风: 1, 木: 1 })).toEqual([0, 0, 2000]);
  expect(values('1900190', [row('重击', { 风: 1 }), normal, normal, row('重击', { 风: 1 }), normal], '1001', { 风: 2 })).toEqual([0, 0, 0, 0, 2000]);
});
it('夜栖鸮语只消耗先前获得的直觉，不把风息或库存溢出算成印记', () => {
  expect(values('1901090', [row('星鸣技', {}, { 风: 2 }), row('星决技', {}, { 木: 2 }), ult], '231', { 风: 4 })).toEqual([0, 600, 1200]);
});
it('行旅磨锋、陷阵勇志和摧锋不能预支未发生的动作', () => {
  expect(timeline('19998209', [normal, echo], {}, 4).rows.map(g => g[0].state.allElement)).toEqual([0, 25]);
  expect(timeline('19998211', [normal, ult], {}, 4).rows.map(g => g[0].state.overloadDamage)).toEqual([0, 20]);
  expect(values('19998213', [normal, heavy, ult, heavy], '21', {}, 4)).toEqual([250, 500, 500, 750]);
});
