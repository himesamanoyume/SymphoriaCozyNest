import { expect, it } from 'vitest';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { axisFacts } from '../../src/combat/engine/axisFacts';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { prepareAxis, type AxisEntry } from '../../src/logic/axis';
import { bundle, data, heroes, read } from './fixtures/data';

function setup(id: string, grade = 0) {
  const skills = compileSkills(id, heroes[id], {}, bundle, grade);
  const main = { heroId: id, grade, level: 100, equipment: [], pet: null };
  const row = (suffix: string, delayMs?: number): AxisEntry => {
    const component = skills.flatMap(s => s.damage).find(d => d.key === id + suffix)!;
    expect(component, suffix).toBeDefined();
    return { component, delayMs, consume: {}, produce: {} };
  };
  const run = (axis: AxisEntry[], soul?: string) => teamReplay({ data, hero: data.heroes.find(h => h.id === id)!, heroSkills: heroes, mainIndex: 0,
    axis, petMap: {}, soulData: read('soulessence'), battle: {}, targetFor: () => DEFAULT_TARGET })([{ ...main, soul: soul ? { id: soul, star: 5, level: 100 } : null }]);
  return { row, run, skills };
}

it('主控动作条件不从段落里借未发生的治疗、拾取、追击、召唤或护盾', () => {
  const plain = setup('107002').row('01:seg:0');
  const component = { ...plain.component, sourceText: '入场时触发。召唤木棺。触发追击。获得护盾。治疗效果。拾取「灵木之种」。' };
  expect(axisFacts([{ component }]).kit).toEqual({ chase: 0, heal: false, pickup: false, pickupItems: [], shield: false, summon: false });
  const shield = setup('108005').skills.flatMap(s => s.damage).find(d => d.nativeElementId === 108005157)!;
  expect(axisFacts([{ component: { ...shield, sourceText: '' } }]).kit?.shield).toBe(true);
  const heal = setup('107002').row('13:seg:5');
  expect(axisFacts([{ component: { ...heal.component, sourceText: '' } }]).kit?.heal).toBe(true);
});

it('米砂主控拾取按物品分账，不会额外施放、倒借种子或重复叠加，支援六定弦和天赋分开', () => {
  const { row, run, skills } = setup('107002', 6);
  const echo = row('12:seg:0'), basic = row('01:seg:0'), one = row('12:pickup:one'), all = row('12:pickup:all');
  const axis = [one, echo, row('12:seg:1'), basic, { ...one, hits: 5, consume: { 风: 1 }, produce: { 木: 5 } }, basic, all, basic, all];
  const state = run(axis);
  expect(state.blockedRows.map(x => x.line)).toEqual([1, 9]);
  expect(state.energy.knownRecovery).toBe(8);
  expect(state.axisResult.rows.filter(r => r.seed).map(r => [r.seed!.picked, r.damage, r.targets])).toEqual([[1, 0, 1], [3, 0, 1]]);
  expect(state.axisResult.consumption).toEqual({});
  expect(state.axisResult.gained).toEqual({});
  expect(axisFacts(axis).casts).toBe(4);
  expect(state.ctx.memberLayerInputs[0]).toMatchObject({ pickups: { 灵木之种: 4 }, pickupEnergy: 8, pickupHeals: 0 });
  const stacks = (i: number) => state.axisResult.rows[i].snapshot!.bonuses.find(b => b.sourceId === '10700261')?.stacks ?? 0;
  expect([stacks(3), stacks(5), stacks(7)]).toEqual([0, 1, 4]);
  const saved = axis.map(({ component, consume, produce }, i) => ({ componentKey: component.key, id: String(i), hits: 1, groupId: null, consume, produce }));
  expect(resolveAxis(saved, skills).unresolvedAxis).toEqual([]);
});

it('米砂二定弦星决只加速下一次重击，拾取不吃许可也不改写实际间隔', () => {
  for (const grade of [1, 2]) {
    const { row, run, skills } = setup('107002', grade);
    const first = skills[0].damage.find(d => !d.reference && d.category === '重击')!;
    const heavy = row(first.key.slice(6), 2000);
    const result = run([row('13:seg:5'), row('12:pickup:all'), heavy, heavy]);
    expect(result.axisResult.rows.filter(r => r.note?.includes('快速施放')).map(r => r.time)).toEqual(grade === 2 ? [2] : []);
    expect(result.axisResult.rows.at(-1)?.time).toBe(4);
  }
});

it('星决额外种子不占六颗容量，蝶生之种按生成时间到期，治疗可触发受疗灵子但不能冒充星决', () => {
  const { row, run } = setup('107002', 6);
  const echo = row('12:seg:1'), flower = row('01:pickup:all');
  const r = run([echo, echo, row('13:seg:5'), row('12:pickup:all'), row('01:seg:2', 14000), { ...flower, delayMs: 1000 }, flower]);
  expect(r.energy.knownRecovery).toBe(18);
  expect(r.healing.filter(h => h.skill === '10700201')).toMatchObject([{ count: 6, row: 6 }]);
  expect(r.blockedRows.map(x => x.line)).toEqual([7]);
  expect(r.axisResult.final!.bonuses.find(b => b.sourceId === '10700213' && b.attributes['53'] === 2000)?.stacks).toBe(5);
  const actual = run([row('01:seg:2'), flower], '10132');
  expect(actual.healing).toMatchObject([{ label: '拾取蝶生之种', count: 6 }]);
  const wood=row('12:pickup:all');
  expect(run([row('12:seg:0'),wood]).blockedRows.map(x=>x.line)).toEqual([2]);
  expect(run([echo,{...wood,delayMs:14999}]).energy.knownRecovery).toBe(8);
  expect(run([echo,{...wood,delayMs:15000}]).blockedRows.map(x=>x.line)).toEqual([2]);
  expect(actual.axisResult.final!.bonuses.some(b => b.sourceId === '1900430')).toBe(true);
  expect(run([row('01:seg:2'), flower], '10175').axisResult.final!.bonuses.some(b => b.sourceId === '1900140')).toBe(false);
});

it('活力之灵在生成时替换，旧灵在新召唤起手后仍可治疗到生成前一毫秒',()=>{
  const {row,run}=setup('108002',4);
  const cast=row('22:cast',0),hit=(delay:number)=>row('13:0',delay);
  const state=(ms:number)=>run([cast,hit(ms)]).utility.find(e=>e.source==='10800222')!;
  expect(state(866)).toMatchObject({begins:0.867,expires:12.367,activeAtEnd:false});
  expect(state(867).activeAtEnd).toBe(true);
  expect(state(12367).activeAtEnd).toBe(false);
  for(const delay of [2083,2084]) {
    const result=run([cast,hit(100),row('22:cast',delay-100),hit(3000)]);
    expect(result.utility.find(e=>e.source==='10800222')?.endsAt).toBe((delay+867)/1000);
    const times=result.healing.filter(h=>h.skill==='10800222').map(h=>h.time);
    expect(times).toEqual([1.083,...delay===2084?[2.95]:[],(delay+1083)/1000,(delay+2950)/1000]);
  }
});

it('勇气之灵只接受真实星决，每次降临一次，后续攻击不得超出四十秒或借降临印记反付', () => {
  const { row, run } = setup('108002', 6);
  const land = { ...row('13:1'), produce: { 冰: 1 } }, cast = row('13:0'), pay = row('13:mark:冰');
  const axis = [land, cast, land, pay, land, row('13:2', 39999), row('13:4', 1), cast, pay, land];
  const actual = run(axis);
  expect(actual.blockedRows.map(x => x.line)).toEqual([1, 4, 5, 7]);
  expect(actual.axisResult.gained).toEqual({ 冰: 2 });
  expect(actual.axisResult.paid).toEqual({ 冰: 1 });
  expect(actual.energy.casts).toBe(2);
  expect(actual.utility.filter(u=>u.source==='iceResonance')).toMatchObject([{line:9,seconds:0.5,expires:40.5}]);
  expect(actual.utility.filter(u => u.effect === '嘲讽')).toMatchObject([
    { line: 2, expires: 40, activeAtEnd: false }, { line: 8, expires: 80, activeAtEnd: true },
  ]);
  expect(actual.axisResult.rows[5].damage).toBeGreaterThan(0);
  expect(actual.axisResult.rows[6].damage).toBe(0);
  expect(prepareAxis([cast, pay, land], {}).missing).toEqual({ 冰: 1 });
});

it('法兰塔零定弦从星鸣末击计入口，高定弦从起手计六次保证，护盾另计冷却', () => {
  for (const [grade, limit] of [[0, 2000], [2, 19000]]) {
    const { row, run } = setup('111001', grade);
    const r = run([row('12:seg:0'), row('12:seg:2', 1000), row('01:seg:8', limit - 1), row('01:seg:15', 1)]);
    expect(r.blockedRows.map(x => x.line)).toEqual(grade?[4]:[]);
    const late = run([row('12:seg:0'), row('12:seg:2', 1000), row('01:seg:8', limit)]);
    expect(late.blockedRows.map(x=>x.line)).toEqual([3]);
  }
  const { row, run } = setup('111001', 2);
  const r = run([row('21:seg:0'), row('12:seg:0'), row('01:seg:8', 9999), row('01:seg:15', 1)]);
  expect(r.shields.map(s => s.row)).toEqual([1, 4]);
});
