import { expect, it } from 'vitest';
import { AXIS_SETS, AXIS_SOULS, compileAxisEffects } from '../../src/combat/rules/axisEffects';
import { compileTimeline } from '../../src/combat/engine/timeline';
import { createBattle } from '../../src/combat/engine/events';
import { mainSkillProgram } from '../../src/combat/rules/mainSkills';
import { prepareAxis, type AxisEntry } from '../../src/logic/axis';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';
import { targetStagger } from '../../src/combat/engine/targetStagger';
import { supportSets } from '../../src/combat/optimizer/gearSearch';
import { maxChoice } from '../../src/combat/optimizer/candidates';
import { planSupports } from '../../src/logic/teamSolve';
import { computeStats } from '../../src/logic/stats';
import type { SoulessenceData } from '../../src/logic/soulessence';

const basic = entries(corrected)[2].component;
function row(action: string, consume = {}, produce = {}, element = '风'): AxisEntry {
  return { component: { ...basic, key: `${action}:0`, category: action, nativeAction:undefined, nativeElementId:undefined, element, hits: 1, block: undefined }, consume, produce };
}
function timeline(id: string, rows: AxisEntry[], opening = {}, level = 5) {
  const program = compileAxisEffects([{ id, label: id, level, text: '' }]);
  return compileTimeline(prepareAxis(rows, opening), program);
}
const values = (id: string, rows: AxisEntry[], attr: string, opening = {}, level = 5) =>
  timeline(id, rows, opening, level).rows.map(r => r[0].state.bonuses.reduce((v, b) => v + (b.attributes[attr] ?? 0), 0));
const normal = row('普攻'), heavy = row('重击'), echo = row('星鸣技'), ult = row('星决技');

it('隙间锐影只在本人星鸣或重击直击后给目标架势效率，不叠个人面板、不靠补弹或追击触发', () => {
  const set = supportSets(data).find(items => items[0].set?.id === '14')!;
  const equipment = [null, ...set.map(maxChoice)];
  const team = ['107001', '199008'].map(heroId => ({ heroId, grade: 0, level: 100, pet: null, equipment }));
  const hero = data.heroes.find(h => h.id === team[0].heroId)!;
  const stats = computeStats(data, hero, { ...team[0], favorability: 1 }, [], null, [], { eventAxis: true });
  expect(stats.axisSources.some(s => s.id === '19998215')).toBe(false);
  const input = { data, mainIndex: 0, petMap: {} };
  const plans = planSupports([], 0, heroes, {})(team);
  const before = plans.find(p => !p.steps?.some(s => s.extension))!;
  const follow = plans.find(p => p.steps?.some(s => s.extension === 'mapleFollow'))!;
  expect(targetStagger(input, team, before, { rows: [normal] })).toEqual([]);
  expect(targetStagger(input, team, before, { rows: [normal, heavy, echo] })).toMatchObject([{ member: 0, rows: [2], percent: 35 }]);
  expect(targetStagger(input, team, follow, { rows: [normal] })).toMatchObject([{ member: 1, rows: [0], percent: 35 }]);
  expect(targetStagger(input, team, follow, { rows: [echo] }, false)).toEqual([]);
});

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
it('充能时间的第一条限定入场星携后的自身重击，第二条限定水木实付', () => {
  const enter = row('星携技'), leave = row('星携技');
  enter.component.key = '11200122:0'; // 姬瑟贝露子动作尾号不是触发阶段
  enter.component.carryPhase = 'enter';
  leave.component.key = '10700222:cast';
  leave.component.carryPhase = 'leave';
  expect(values('1900110', [row('星携技'), heavy], '222')).toEqual([0, 0]);
  expect(values('1900110', [heavy, enter, normal, heavy], '222')).toEqual([0, 0, 0, 3600]);
  expect(values('1900110', [leave, heavy], '222')).toEqual([0, 0]);
  expect(values('1900110', [row('星决技', { 水: 1 }), heavy], '21:301', { 水: 1 })).toEqual([0, 2800]);
  expect(values('1900110', [row('星决技', { 水: 1 }), heavy], '21:301')).toEqual([0, 0]);
});

it('已破架势只解锁夏儿对已破目标的加成，并不能证明破坏大王的携带者亲自破坏', () => {
  const hero = data.heroes.find(h => h.id === '109002')!;
  const skills = mainSkillProgram(hero, 100, 6, heroes[hero.id].skills);
  const program = compileAxisEffects([{ id: '1901060', level: 5, label: '', text: '' }]);
  for (const breakable of [true, false]) {
    const r = compileTimeline(prepareAxis([normal], {}), program, { skills, broken: true, breakable });
    expect(r.final.bonuses.some(b => b.sourceId === '1901060')).toBe(false);
    expect(r.final.bonuses.reduce((n, b) => n + (b.attributes['21'] ?? 0), 0)).toBe(breakable ? 4000 : 2000);
  }
  const battle = createBattle(program.triggers);
  battle.dispatch({ kind: 'break', actor: 'other', time: 0 });
  expect(battle.stacks('1901060:0')).toBe(0);
  battle.dispatch({ kind: 'break', actor: 'main', time: 1 });
  expect(battle.stacks('1901060:0')).toBe(1);
  battle.dispatch({ kind: 'second', actor: 'main', time: 25 });
  expect(battle.stacks('1901060:0')).toBe(0);
});

it('库存阈值在消费后撤销；羽夜的暴击只作用于重击', () => {
  expect(values('1900460', [row('普攻', {}, { 雷: 2 }), row('星决技', { 雷: 1 }), echo], '21:303')).toEqual([0, 2700, 0]);
  expect(values('1900650', [normal, heavy, normal], '7', { 光: 2 })).toEqual([0, 2000, 0]);
});
it('同一行交替命中与末击替换，限定暴击率只取当击重击标签',()=>{
  const mixed=row('重击');
  mixed.component={...mixed.component,nativeElementId:108003126,hits:3,nativeHits:[[0,108003129,10],[1,108003126,20],[2,108003127,30]]};
  const last=row('重击');
  last.component={...last.component,nativeElementId:108003126,hits:2,finalElement:{id:108003129,formula:{id:2,rows:[],ratio:10,baseRatio:10,gradeBonusBp:0}}};
  const result=timeline('1900650',[mixed,last],{光:2});
  expect(result.rows.map(parts=>parts.map(p=>p.state.bonuses.reduce((n,b)=>n+(b.attributes[7]??0),0)))).toEqual([[0,2000,0],[2000,0]]);
});
it('猛攻对决从首次低于三枚才计8秒，持续不足不续期，重新达标取消旧期限', () => {
  const id = '1901070';
  const program = compileAxisEffects([{ id, label: id, level: 5, text: '' }]);
  const battle = createBattle(program.triggers);
  const set = (time: number, n: number) => {
    battle.dispatch({ kind: 'inventory', actor: 'main', inventory: { 火: 1, 木: n }, time });
    return battle.stacks(id);
  };
  expect([set(0, 1), set(1, 2), set(40, 1), set(46, 0), set(47.99, 0), set(48, 0)]).toEqual([0, 1, 1, 1, 1, 0]);
  expect([set(49, 2), set(51, 1), set(55, 2), set(90, 1), set(98, 0)]).toEqual([1, 1, 1, 1, 0]);
  const rows = [row('普攻', { 木: 1 }), normal];
  expect(values(id, rows, '1229', { 风: 2, 木: 1 })).toEqual([3000, 3000]);
  expect(timeline(id, rows, { 风: 2, 木: 1 }).uncertain).toContain(`${id}:low`);
  expect(values(id, rows, '1229', { 风: 1, 木: 1 })).toEqual([0, 0]);
});

it('捕捉闪亮在受伤两秒后恢复，重复受伤刷新；无时间戳不预支', () => {
  const id = '1901120', program = compileAxisEffects([{ id, label: id, level: 5, text: '' }]);
  const battle = createBattle(program.triggers);
  const active = (kind: 'enter' | 'hurt' | 'second', time: number) => {
    battle.dispatch({ actor: 'main', kind, time });
    return battle.stacks(id) && !battle.stacks(program.bonuses[0].blockedBy!);
  };
  expect([active('enter', 0), active('hurt', 1), active('hurt', 2), active('second', 3.99), active('second', 4)])
    .toEqual([true, false, false, false, true]);
  const r = compileTimeline(prepareAxis([normal], {}), program, { hurt: true });
  expect(r.final.bonuses).toEqual([]);
  expect(r.uncertain).toContain(`${id}:pause`);
});

it('甜点时光要求本人实际格挡且五秒内获得风印记，不能借闪避、其他成员或未来事件', () => {
  const id = '1900320', program = compileAxisEffects([{ id, label: id, level: 5, text: '' }]);
  const check = (action: string, delay?: number, actor = 'main') => {
    const battle = createBattle(program.triggers);
    battle.dispatch({ kind: 'cast', actor, action, time: 0 });
    battle.dispatch({ kind: 'gain', actor: 'main', element: '风', time: delay });
    return battle.stacks(`${id}:0`);
  };
  expect([check('精准防御', 5), check('完美招架', 1), check('精准防御', 5.1), check('精准防御'), check('精准防御', 1, 'party')])
    .toEqual([1, 1, 0, 0, 0]);
  const r = compileTimeline(prepareAxis([row('普攻', {}, { 风: 1 })], {}), program, { dodge: true });
  expect(r.final.bonuses).toEqual([]);
  expect(r.uncertain).toEqual([]);
});

it('热火朝天按新增种类，迫不及待按两枚，碧空之下要先叠够威势', () => {
  expect(values('1900790', [row('普攻', {}, { 木: 1 }), row('普攻', {}, { 木: 1 }), row('普攻', {}, { 风: 1 }), normal], '1001', {}, 1)).toEqual([0, 320, 320, 640]);
  expect(values('1901110', [row('普攻', { 风: 1 }), row('普攻', { 木: 1 }), normal], '1229', { 风: 1, 木: 1 })).toEqual([0, 0, 2000]);
  expect(values('1900190', [row('重击', { 风: 1 }), normal, normal, row('重击', { 风: 1 }), normal], '1001', { 风: 2 })).toEqual([0, 0, 0, 0, 2000]);
});
it('新生要求同一次获印六秒内重击，过期、缺一方时刻或仅队友获印均不预付', () => {
  const id = '1900420', program = compileAxisEffects([{ id, label: id, level: 5, text: '' }]);
  const check = (gain: number | undefined, hit: number | undefined, actor = 'main') => {
    const battle = createBattle(program.triggers);
    battle.dispatch({ actor, kind: 'gain', element: '风', time: gain });
    battle.dispatch({ actor: 'main', kind: 'cast', action: '重击', time: hit });
    return [battle.stacks(`${id}:0`), battle.uncertain.has(program.triggers[0].id)];
  };
  expect([check(0, 6), check(0, 6.01), check(0, undefined), check(undefined, 1), check(0, 1, 'party')]).toEqual([
    [1, false], [0, false], [0, true], [0, true], [0, false],
  ]);
  const uncertain = compileTimeline(prepareAxis([row('星鸣技', {}, { 木: 1 }), heavy], {}), program);
  expect(uncertain.final.bonuses).toEqual([]);
  expect(uncertain.uncertain).toContain(program.triggers[0].id);
});

it('夜栖鸮语只消耗先前获得的直觉，不把风息或库存溢出算成印记', () => {
  expect(values('1901090', [row('星鸣技', {}, { 风: 2 }), row('星决技', {}, { 木: 2 }), ult], '231', { 风: 4 })).toEqual([0, 600, 1200]);
});
it('四件套优先正式效果正文，不用内部旧名称中的14%、18%或24秒', () => {
  const delayed = [0, 24000, 5999, 1].map(delayMs => ({ ...normal, delayMs }));
  for (const [id, cast, kind, value] of [['19998209', echo, 'allElement', 25], ['19998211', ult, 'overloadDamage', 20]] as const) {
    const rows = timeline(id, [{ ...cast, delayMs: 0 }, ...delayed], {}, 4).rows;
    expect(rows.map(r => r[0].state[kind])).toEqual([value, value, value, value, 0]);
  }
  expect(values('19998207', delayed, '1001', {}, 4)).toEqual([1200, 1200, 1200, 0]);
});

it('行旅磨锋、陷阵勇志和摧锋不能预支未发生的动作', () => {
  expect(timeline('19998209', [normal, echo], {}, 4).rows.map(g => g[0].state.allElement)).toEqual([0, 25]);
  expect(timeline('19998211', [normal, ult], {}, 4).rows.map(g => g[0].state.overloadDamage)).toEqual([0, 20]);
  expect(values('19998213', [normal, heavy, ult, heavy], '21', {}, 4)).toEqual([250, 500, 500, 750]);
});
