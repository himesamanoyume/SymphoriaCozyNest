import { expect, it } from 'vitest';
import { computeStats } from '../../src/logic/stats';
import { evaluateAxis } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { data, entries, heroes, bundle } from './fixtures/data';
import { compileSkills } from '../../src/combat/axisCompiler';
import { corrected } from './fixtures/symphoria';

const hero = data.heroes.find(h => h.id === '107001')!;
const axis = entries(corrected);
function run(grade: number, rows = axis, wind = 4) {
  const stats = computeStats(data, hero, { level: 100, grade, favorability: 1, equipment: [] }, [], null, [], { eventAxis: true });
  return evaluateAxis(rows, stats.totals, 100, () => DEFAULT_TARGET, {}, { 风: wind, 木: 4 }, undefined, { stats });
}
it('风语十层后才有风息；六次绽放本体与六次印记超限分开', () => {
  const result = run(0);
  expect(result.rows[11].snapshot?.overloadDamage).toBe(0);
  expect(result.rows[12].snapshot?.overloadDamage).toBe(18);
  expect(result.rows[12].before).toEqual({ 风: 5, 木: 5 });
  const blooms = result.rows.filter(r => r.derived === '绽放');
  expect(blooms).toHaveLength(6);
  expect(blooms.every(r => r.component.ratio === 168 && r.component.element === '木' && r.targets === 5)).toBe(true);
  expect(result.rows.filter(r => r.component.mark?.skillId === '10700101')).toHaveLength(6);
  expect(result.rows.at(-1)?.after).toEqual({ 风: 0, 木: 0 });
  expect(run(0, axis.slice(2, 7)).final?.overloadDamage).toBe(0);
  expect(run(0, axis.slice(17)).rows.some(r => r.derived === '绽放')).toBe(false);
});
it('自动产风与手填产风不重复；手填绽放不再派生第二次', () => {
  const rows = structuredClone(axis);
  rows[11].produce = {};
  rows.splice(20, 0, { component: rows[19].component.bloom!, hits: 5, consume: {}, produce: {} });
  const result = run(0, rows);
  expect(result.production).toEqual({ 风: 1, 木: 1 });
  expect(result.rows.filter(r => r.component.nativeElementId === 107001285)).toHaveLength(6);
});
it('手填绽放与消费必须对应风息后的四次命中，每轮一份，露米响应不抢占窗口', () => {
  const bloom = component('10700101:4'), wind = axis[21], wood = axis.at(-1)!;
  const invalid = run(0, [bloom, wind, ...axis.slice(0, 12), axis[17], axis[18], bloom, wood]);
  expect(invalid.blockedRows.map(r => r.line)).toEqual([1, 2, 17, 18]);
  expect(invalid.paid).toEqual({});
  const full = run(0, [...axis.slice(0, 12), ...axis.slice(17, 21), bloom, wind, wood]);
  expect(full.paid).toEqual({ 风: 1 });
  expect(full.blockedRows.map(r => r.line)).toEqual([19]);
  expect(full.rows.filter(r => r.derived)).toHaveLength(0);
  const echo = component('10700112:mark:木');
  expect(run(0, [component('10700112:seg:1'), echo]).paid).toEqual({});
  expect(run(0, [component('10700112:seg:0'), echo, echo]).paid).toEqual({ 木: 1 });
});

it('定弦 1、2、4、6 分别修正超限、风息、额外木超限和重击会心', () => {
  expect(run(1).rows[0].snapshot?.overloadDamage).toBe(12);
  const two = run(2);
  expect(two.rows[12].snapshot!.panel['229'] - two.rows[0].snapshot!.panel['229']).toBeCloseTo(150, 3);
  expect(run(3).rows.some(r => r.derived === '光隙透影')).toBe(false);
  const four = run(4);
  expect(four.rows.filter(r => r.derived === '光隙透影')).toHaveLength(1);
  expect(four.paid).toEqual({ 风: 5, 木: 6 });
  expect(four.rows[17].after).toEqual({ 风: 3, 木: 3 });
  const swapped = [...axis];
  [swapped[15], swapped[16]] = [swapped[16], swapped[15]];
  expect(run(4, swapped).paid).toEqual(four.paid);
  expect(run(4, axis.slice(12, 17), 0).rows.some(r => r.derived === '光隙透影')).toBe(false);
  expect(run(6).final?.panel['231']).toBe(2000);
});

function component(key: string, basicLevel = 12) {
  const skill = compileSkills(hero.id, heroes[hero.id], { '10700101': basicLevel }, bundle, 0);
  return { component: skill.flatMap(s => s.damage).find(d => d.key === key)!, consume: {}, produce: {} };
}

it('重击与星鸣每次施放仅响应一次，手填优先，孤立或跨招响应不给伤害和资源', () => {
  const first = component('10700112:seg:0'), second = component('10700112:seg:1');
  const extra = component('10700112:mark:木'), lumi = component('10700112:seg:6');
  const heavy = axis[17], response = axis[18];
  const rows = [first, extra, second, heavy, heavy];
  const auto = run(1, rows), manual = run(1, [first, extra, second, lumi, heavy, response, heavy, response]);
  expect(auto.rows.filter(r => r.derived === '露米响应').map(r => [r.parent, r.component.nativeSkillId]))
    .toEqual([[2, '48005603'], [3, '48005602'], [4, '48005602']]);
  expect(auto.total).toBe(manual.total);
  expect(manual.rows.some(r => r.derived)).toBe(false);
  const invalid = run(1, [lumi, heavy, response, response, first, lumi, second, { ...lumi, produce: { 风: 5 } }, response], 0);
  expect(invalid.blockedRows.map(r => r.line)).toEqual([1, 4, 8, 9]);
  expect(invalid.production).toEqual({ 风: 1 });
  expect(invalid.rows.filter(r => r.blocked).every(r => !r.damage)).toBe(true);
  expect(run(0, [axis[2]]).rows).toHaveLength(1);
  const without = axis.filter(e => e.component.nativeSkillId !== '48005602');
  expect(run(0, without).total).toBe(run(0).total);
  expect(run(0, without).rows).toHaveLength(53);
});

it('露米星鸣按三枚风印记分支，首击不替换，自动与手填同一响应，重击仍用基础弹道',()=>{
  const first=component('10700112:seg:0'),lumi=component('10700112:seg:6');
  for(const wind of [2,3,5]) {
    const auto=run(0,[first],wind),manual=run(0,[first,lumi],wind);
    expect(auto.total).toBe(manual.total);
    const r=auto.rows.at(-1)!;
    const hits=r.parts!.flatMap(p=>Array(p.result.component.hits).fill(p.result.component.ratio));
    expect(hits).toEqual([50.4,...Array(4).fill(wind>=3?54.6:50.4)]);
    expect(r.after.风).toBe(wind);
  }
  expect(run(0,[axis[17]],5).rows.at(-1)!.parts![0].result.component.nativeElementId).toBe(107001137);
});

it('一定弦星鸣按施放归并，夹在中间的超限和露米不重置；连续重新起手仍能再产风', () => {
  const first = component('10700112:seg:0'), second = component('10700112:seg:1');
  const extra = component('10700112:mark:木'), lumi = component('10700112:seg:6');
  expect(run(1, [first, extra, lumi, second, first], 0).production).toEqual({ 风: 2 });
  const manual = run(1, [first, extra, { ...second, produce: { 风: 1 } }], 0);
  expect(manual.production).toEqual({ 风: 1 });
  expect(manual.rows[0].after['风'] ?? 0).toBe(0);
  expect(run(1, [lumi, component('10700112:3')], 0).production).toEqual({});
});

it('移动射击从二定弦才叠风语，三和五定弦白值各加一次，六定弦排除露米与绽放', () => {
  const moving = component('10700101:1');
  const arrows = Array(10).fill(moving);
  expect(run(1, arrows, 0).production).toEqual({});
  expect(run(2, arrows, 0).production).toEqual({ 风: 1 });
  for (const grade of [3, 5]) {
    const before = run(grade - 1, [moving]).final!.panel, after = run(grade, [moving]).final!.panel;
    expect(after['53'] - before['53']).toBe(600);
    expect(after['229'] - before['229']).toBeCloseTo(40, 3);
  }
  expect(run(6, [axis[18], component('10700101:4')]).final!.panel['231']).toBe(0);
  expect(run(6, [axis[17], axis[18]]).final!.panel['231']).toBe(1000);
});

it('精准防御可完成绽放，衍生木伤使用普攻所选等级而不是星携等级', () => {
  const counter = component('10700121:seg:4', 1);
  const result = run(0, [...axis.slice(0, 12), axis[17], counter]);
  const bloom = result.rows.filter(r => r.derived === '绽放');
  expect(bloom).toHaveLength(1);
  expect(bloom[0].component).toMatchObject({ nativeElementId: 107001285, element: '木', ratio: 80 });
});

it('四定弦原星决缺木时仍可用已付风触发光隙透影，不能预借给原木段或被失败清空', () => {
  const stats = computeStats(data, hero, { level: 100, grade: 4, favorability: 1, equipment: [] }, [], null, [], { eventAxis: true });
  const wind = axis[15], wood = axis[16];
  for (const pair of [[wind, wood], [wood, wind], [wind, { ...wood, produce: { 木: 1 } }], [{ ...wood, produce: { 木: 1 } }, wind]]) {
    const result = evaluateAxis([axis[12], ...pair], stats.totals, 100, () => DEFAULT_TARGET, {}, { 风: 2 }, undefined, { stats });
    expect(result.rows.find(r => r.component.key === wood.component.key)?.damage).toBe(0);
    expect(result.production).toEqual({ 木: 1 });
    expect(result.paid).toEqual({ 风: 2, 木: 1 });
    expect(result.rows.at(-1)?.damage).toBeGreaterThan(0);
    expect(result.rows.at(-1)?.derived).toBe('光隙透影');
    expect(result.missing).toEqual({ 木: 2 });
  }
});

it('四定弦木段在前且已手填木产出，不重复发放或放大目标费用', () => {
  const wood = { ...axis[16], produce: { 木: 1 } };
  const r = run(4, [axis[12], wood, axis[15]]);
  expect(r.production).toEqual({ 木: 1 });
  expect(r.paid).toEqual({ 木: 3, 风: 2 });
  expect(r.rows.at(-1)?.after).toEqual({ 木: 2, 风: 2 });
});
