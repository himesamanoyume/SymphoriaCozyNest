import { it, expect } from 'vitest';
import { parseAxisShare, type AxisEntry } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { teamReplay } from '../../src/combat/replayTeam';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { data, bundle, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const member = (heroId: string, grade = 0) => ({ heroId, level: 100, grade, equipment: [], pet: null });
function setup(id: string, grade = 0) {
  const hero = data.heroes.find(h => h.id === id)!;
  const skills = compileSkills(id, heroes[id], {}, bundle, grade);
  const input = { data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, soulData: read('soulessence'), battle: {}, targetFor: () => DEFAULT_TARGET };
  function row(key: string, beforeAction?: AxisEntry['beforeAction'], delayMs?: number): AxisEntry {
    const component = skills.flatMap(s => s.damage).find(d => !d.reference && (d.key === id + key || d.block === id + key))!;
    expect(component, key).toBeDefined();
    return { component, beforeAction, delayMs, produce: {}, consume: {} };
  }
  return { row, input, skills, actor: member(id, grade) };
}

it('行前生命按角色继承，主控低血开关不能代替逐人记录；已发生治疗不读取后续变化', () => {
  const { row, input, actor } = setup('112002');
  const axis = [row('13:0', { hp: { '112002': 50, '102001': 49.9 } }), row('01:seg:0', { hp: { '102001': 80 } }, 2000),
    row('01:seg:0', { hp: { '112002': 25 } }, 2000), row('01:seg:0', undefined, 2000)];
  const r = teamReplay({ ...input, axis })([actor, member('102001')]);
  const ticks = r.healing.filter(h => h.skill === '11200213');
  expect(ticks.map(t=>t.time)).toEqual([0,2,4,6]);
  expect(ticks.map(t => t.recipients.map(p => p.talentBp ?? 0))).toEqual([[0, 3000], [0, 3000], [0, 0], [3000, 0]]);
  const hp = r.stats.totals['5'];
  expect(ticks[0].recipients.map(p => p.unit)).toEqual([Math.round(hp * 0.02), Math.round(hp * 0.026)]);
});

it('高生命在80%边界使用本行值，受击和击杀按指定时刻发出，非行前事件不重复触发', () => {
  const { row, input, actor } = setup('108001', 1);
  const axis = [row('01:seg:0'), row('01:seg:0', { hp: { '108001': 79.9 }, hurt: true }), row('01:seg:0', { hp: { '108001': 80 }, kill: true })];
  const r = teamReplay({ ...input, axis, battle: { highHp: true } })([{ ...actor, soul: { id: '10063', level: 100, star: 5 } }]);
  expect(r.axisResult.rows.map(t => t.snapshot!.panel['1001'])).toEqual([1200, 0, 1200]);
  expect(r.healing).toMatchObject([{ skill: '1900880', row: 3, count: 1 }]);
  const hurt = teamReplay({ ...input, axis })([{ ...actor, soul: { id: '10217', level: 100, star: 5 } }]);
  expect(hurt.axisResult.rows.map(t => t.snapshot!.panel['24'])).toEqual([0, 1000, 1000]);
});

it('永久技能盾也会因显式破裂结束，破盾后不授权星鸣实付；继承盾与离场定时攻击分开', () => {
  const tank = setup('108005', 4);
  const byElement = (n: number) => tank.skills.flatMap(s => s.damage).find(d => d.nativeElementId === n)!;
  const axis: AxisEntry[] = [{ component: byElement(108005152), consume: {}, produce: { 地: 1 } },
    { component: byElement(108005129), consume: {}, produce: {}, beforeAction: { shieldLost: true } }, tank.row('12:mark:地')];
  const result = teamReplay({ ...tank.input, axis })([tank.actor]);
  expect(result.blockedRows.map(b => b.line)).toEqual([3]);
  expect(result.axisResult.rows.map(t => t.snapshot?.panel['21'])).toEqual([1000, 0, undefined]);
  const { actor, row, input } = setup('107002');
  const passed = teamReplay({ ...input, axis: [row('01:seg:0'), row('01:seg:0', { shieldLost: true })] })([actor, tank.actor]);
  expect(passed.axisResult.rows.map(t => t.snapshot!.panel['21'])).toEqual([1000, 0]);
  expect(passed.axisResult.final!.panel['2001']).toBeGreaterThan(0);
});

it('行前事实随分享轴还原，非法生命比例与非布尔输入不能进入求解', () => {
  const { skills } = setup(corrected.heroId);
  const load = (beforeAction: unknown) => parseAxisShare({ ...corrected, segments: [{ ...corrected.segments[0], beforeAction }] });
  const facts = { hp: { [corrected.heroId]: 50 }, dodge: true, hurt: true };
  expect(resolveAxis(load(facts)!.segments, skills).axisEntries[0].beforeAction).toEqual(facts);
  for (const f of [null, { hurt: 1 }, { hp: { '107001': -1 } }, { hp: { '107001': 101 } }, { hp: { x: 25 } }, { other: true }]) expect(load(f)).toBeNull();
});
