import { expect, it } from 'vitest';
import { mainSkillProgram } from '../../src/combat/rules/mainSkills';
import { createBattle } from '../../src/combat/engine/events';
import { axisFacts, mainLedger, withReceipts } from '../../src/combat/engine/axisFacts';
import { timelineCache } from '../../src/combat/engine/timeline';
import { computeStats } from '../../src/logic/stats';
import { collectSelfSkillBuffs } from '../../src/logic/selfBuffs';
import { collectTeamContext } from '../../src/logic/teamSolve';
import { compileSkills } from '../../src/combat/axisCompiler';
import type { AxisEntry } from '../../src/logic/axis';
import { data, heroes, bundle } from './fixtures/data';

function setup(id: string, grade = 0, level = 12) {
  const hero = data.heroes.find(h => h.id === id)!;
  const member = { heroId: id, grade, level: 100, pet: null, equipment: [] };
  const levels = Object.fromEntries(heroes[id].skills.map(s => [s.id, level]));
  const skills = mainSkillProgram(hero, 100, grade, heroes[id].skills, levels);
  const components = compileSkills(id, heroes[id], levels, bundle, grade).flatMap(s => s.damage);
  const action = (suffix: string, key?: string): AxisEntry => {
    const component = components.find(c => key ? c.key === `${id}${suffix}:${key}` : c.key.startsWith(`${id}${suffix}:`) && !c.reference && c.type === 'normal')!;
    expect(component, `${id}${suffix}:${key}`).toBeDefined();
    return { component, consume: {}, produce: {} };
  };
  const run = (rows: AxisEntry[], opening = {}, mods = {}) => {
    const ledger = mainLedger(rows, opening, id, grade);
    const facts = withReceipts(axisFacts(rows), ledger);
    const ctx = collectTeamContext(data, [member], {}, heroes, 0, undefined, null, {}, facts);
    expect(ctx.marks).toEqual({});
    expect(ctx.mods).toEqual({});
    const self = collectSelfSkillBuffs(heroes[id], levels, facts);
    const stats = computeStats(data, hero, { ...member, favorability: 1 }, self.bundles, null, [], facts);
    return timelineCache({ skills })(ledger, stats, mods);
  };
  return { action, run };
}

it('姬瑟贝露必须在星决本体命中后12秒内新破坏架势，缺时间不预付攻击力', () => {
  const hero = data.heroes.find(h => h.id === '112001')!;
  for (const level of [1, 12]) {
    const program = mainSkillProgram(hero, 100, 0, heroes[hero.id].skills, { '11200113': level });
    const effect = program.bonuses.find(b => b.attributes?.['1001'])!;
    expect(effect.attributes!['1001']).toBe(level === 1 ? 1500 : 3150);
    for (const delay of [undefined, 12, 12.01]) {
      const battle = createBattle(program.triggers);
      battle.dispatch({ actor: 'main', kind: 'break', time: 0 });
      expect(battle.stacks(effect.status)).toBe(0);
      battle.dispatch({ actor: 'main', kind: 'hit', skill: '11200113', action: '星决技', damageType: 'normal', time: 2 });
      battle.dispatch({ actor: 'main', kind: 'break', time: delay === undefined ? undefined : 2 + delay });
      expect(battle.stacks(effect.status)).toBe(delay === 12 ? 1 : 0);
      if (delay === undefined) expect(battle.uncertain.size).toBe(1);
    }
  }
});

it('法兰塔二定弦由入场与按键追击共用10秒护盾冷却，六定弦按元素和命中时间逐层到期', () => {
  const hero = data.heroes.find(h => h.id === '111001')!;
  const program = mainSkillProgram(hero, 100, 6, heroes[hero.id].skills);
  const procs: number[] = [];
  const battle = createBattle(program.triggers, trace => {
    if (trace.rule === '11100132:break' && trace.verdict === 'yes') procs.push(trace.event.cast!);
  });
  const hit = { actor: 'main', kind: 'hit', damageType: 'normal', skill: '11100101', action: '追击' } as const;
  battle.dispatch({ ...hit, action: '普攻', cast: 1, time: 0 });
  battle.dispatch({ ...hit, skill: '11100121', action: '完美招架', cast: 2, time: 0 });
  expect(battle.stacks('11100132')).toBe(0);
  battle.dispatch({ ...hit, skill: '11100121', action: '星携技', cast: 3, time: 1 });
  battle.dispatch({ ...hit, cast: 4, time: 10.99 });
  battle.dispatch({ ...hit, cast: 5, time: 11 });
  battle.dispatch({ ...hit, cast: 5, time: 21 });
  battle.dispatch({ ...hit, cast: 6 });
  expect(procs).toEqual([3, 5]);
  expect(battle.uncertain.has('11100132')).toBe(true);
  expect(battle.stacks('11100132')).toBe(1);
  const count = (el: string) => battle.stacks(`hero:11100113:overload:${el}`);
  for (let time = 22; time <= 28; time++) battle.dispatch({ ...hit, damageType: 'overload', element: time === 24 ? '雷' : '风', time });
  expect([count('风'), count('雷')]).toEqual([5, 1]);
  battle.dispatch({ ...hit, time: 43 });
  expect([count('风'), count('雷')]).toEqual([4, 1]);
  battle.dispatch({ ...hit, time: 44 });
  expect([count('风'), count('雷')]).toEqual([4, 0]);
});

it('阿比末击后才降低减免，不能按趁胜追击的消费层数放大', () => {
  for (const level of [1, 12]) {
    const { action, run } = setup('107003', 0, level);
    const basic = action('01'), ult = action('13'), spend = action('13', 'mark:水');
    const last=compileSkills('107003',heroes['107003'],{'10700313':level},bundle,0).flatMap(s=>s.damage).find(d=>d.nativeElementId===107003150)!;
    const result = run([basic, ult, {...ult,component:last}, spend, basic], { 水: 2 }, { breakNonOverload: 50 });
    expect(result.rows[0][0].snapshot.mods.mitigationReduction).toBeUndefined();
    expect(result.rows[1][0].snapshot.mods.mitigationReduction).toBeUndefined();
    expect(result.rows[1].map(p => p.component.hits)).toEqual([11]);
    expect(result.rows[2][0].snapshot.mods.mitigationReduction).toBeUndefined();
    expect(result.rows[3][0].snapshot.mods.mitigationReduction).toBe(level === 1 ? 15 : 31.5);
    expect(result.rows[3][0].snapshot.mods.breakNonOverload).toBe(50);
    expect(result.final.mods.breakNonOverload).toBe(60);
    expect(result.final.modifiers.find(m => m.kind === 'breakNonOverload')?.value).toBe(10);
    expect(run([spend, basic]).final.mods.breakNonOverload).toBeUndefined();
  }
});
it('红宝石普通攻击不开红温，星决按定弦获得六或九层，不重复计被动副本', () => {
  for (const grade of [0, 4]) {
    const { action, run } = setup('103002', grade);
    const [first, ult, next] = run([action('01'), action('13'), action('01')]).rows.map(r => r[0].snapshot);
    expect(first.panel['7']).toBe(500);
    expect(ult.panel['7']).toBe(500 + (grade ? 9 : 6) * 400);
    expect(next.panel['21:300']).toBe((grade ? 9 : 6) * 400);
    expect(first.panel['21'] ?? 0).toBe(0);
    expect(next.panel['21'] ?? 0).toBe(grade ? 1800 : 0);
    expect(next.panel['1001'] ?? 0).toBe(0); // 仅第一段不是星决末击
    const damage = compileSkills('103002', heroes['103002'], {}, bundle, grade).flatMap(s => s.damage);
    const result = run([103002184,103002185].map(el=>({component:damage.find(d=>d.nativeElementId===el)!,consume:{},produce:{}})));
    expect(result.rows[0][0].snapshot.panel['1001'] ?? 0).toBe(0);
    expect(result.rows[1][0].snapshot.panel['1001'] ?? 0).toBe(grade ? 1000 : 0);
  }
});
it('米砂重击第三击和普攻第四段第六击之后注入荆棘，精准防御只降抗性', () => {
  for (const level of [1, 12]) {
    const { action, run } = setup('107002', 0, level);
    const heavy = { ...action('01', 'seg:5'), hits: 5 };
    const result = run([action('01', 'seg:2'), heavy, heavy]);
    expect(result.rows[1].map(p => [p.component.hits, p.snapshot.mods.defenseReduction])).toEqual([[3, undefined], [4, level + 9]]);
    expect(result.final.mods.defenseReduction).toBe(level + 9);
    const upgraded = setup('107002', 2, level);
    const fourth = ['seg:3', 'seg:4'].map(k => upgraded.action('01', k));
    const replay = upgraded.run([...fourth, heavy, heavy]);
    expect(replay.rows[0].map(p=>[p.component.hits,p.snapshot.mods.defenseReduction])).toEqual([[5,undefined],[3,level+9]]);
    expect(replay.rows.map(parts => parts[0].snapshot.mods.defenseReduction)).toEqual([undefined,undefined,level+9,2*(level+9)]);
    expect(replay.final.mods.resistanceReduction).toEqual({ 木: 15, 风: 15 });
    expect(replay.final.mods.vulnerabilityElement).toBeUndefined();
    expect(upgraded.run(fourth.slice(0,1)).final.mods.defenseReduction).toBeUndefined();
    const counter = upgraded.run([upgraded.action('22', 'seg:2'),upgraded.action('22','seg:3')]);
    expect(counter.final.mods.defenseReduction).toBeUndefined();
    expect(counter.final.mods.resistanceReduction).toEqual({ 木: 15, 风: 15 });
  }
});

it('米砂六定弦在同帧攻击结算后逐击计治疗，五人目标不多叠，单独印记不触发', () => {
  const { action, run } = setup('107002', 6);
  const ult = { ...action('13'), hits: 5 };
  const result = run([ult, action('01')]);
  expect(result.rows[0].map(p => p.snapshot.panel['53'] ?? 0)).toEqual([0, 400, 800, 1200, 1600]);
  expect(result.rows[1][0].snapshot.panel['55']).toBe(2000);
  expect(run([ult, ult]).final.panel['53']).toBe(2400);
  expect(run([action('13', 'mark:木')]).final.panel['55'] ?? 0).toBe(0);
});

it('艾妮丝四定弦由首次治疗触发，星决注入首跳，普通攻击不能冒充第三段', () => {
  const { action, run } = setup('112002', 4);
  const early = action('01', 'seg:0'), third = action('01', 'seg:2');
  const result = run([action('13'), early, third, early]);
  expect(result.uncertain).toContain('11200213:healTime');
  expect(result.rows.map(r => r[0].snapshot.panel['21:301'] ?? 0)).toEqual([1000, 1000, 1000, 1000]);
  expect(run([early,third,early]).rows.map(r=>r[0].snapshot.panel['21:301']??0)).toEqual([0,0,1000]);
  expect(run([action('12'), early]).final.panel['21:301']).toBe(1000);
  expect(run([action('12', '1'), early]).final.panel['21:301'] ?? 0).toBe(0);
});

it('离场星携与反击分开，米砂四个治疗窗不伪造敌方命中，活力之灵不预付周期', () => {
  const misa = setup('107002', 6);
  const leave = misa.action('22', 'cast'), counter = misa.action('22', 'seg:1');
  expect(axisFacts([leave])).toMatchObject({ hits: 0, casts: 1, castsByKind: { 星携技: 1 } });
  const actual = misa.run([counter, leave, misa.action('01')]);
  expect(actual.rows[0][0].snapshot.panel['53'] ?? 0).toBe(0);
  expect(actual.rows[1]).toHaveLength(0);
  expect(actual.rows[2][0].snapshot.panel['53']).toBe(1600);
  const water = setup('108002', 6);
  expect(water.run([water.action('22', 'cast')]).uncertain).toContain('10800222:healTime');
  const light = setup('112002');
  expect(light.run([light.action('22', 'seg:1')]).final.panel['1001'] ?? 0).toBe(0);
  expect(light.run([light.action('22', 'cast')]).final.panel['1001']).toBe(0); // 离场先免疫本人
});

it('米砂只在星决付款后给风木增幅，未付与其他招式都不解锁', () => {
  const { action, run } = setup('107002');
  const spend = action('13', 'mark:木'), basic = action('01');
  expect(run([spend, basic]).final.panel['55'] ?? 0).toBe(0);
  expect(run([spend, basic], { 木: 1 }).final.panel['55'] ?? 0).toBe(0);
  const paid = run([action('13'), spend, basic], { 木: 1 });
  expect(paid.rows[1][0].snapshot.panel['55'] ?? 0).toBe(0);
  expect(paid.rows[2][0].snapshot.panel['55']).toBeCloseTo(1997.548);
  expect(run([{ ...basic, consume: { 木: 1 } }], { 木: 1 }).final.panel['55'] ?? 0).toBe(0);
});
it('星结合击不是星鸣，完美招架不是入场；法兰塔入场只发起一次追击', () => {
  const { action, run } = setup('111001');
  const carry = action('21', 'seg:0'), echo = action('12');
  const joint = action('12', '1'), counter = action('21', 'seg:7');
  expect(axisFacts([joint, counter]).castsByKind).toEqual({ 星结合击: 1, 完美招架: 1 });
  expect(run([joint, counter]).final.mods.breakDamage).toBeUndefined();
  expect(run([carry, echo]).final.mods.mitigationReduction).toBeUndefined();
  expect(run([carry,{...echo,breakAfterHit:1}]).final.mods.mitigationReduction).toBe(15);
  expect(run([carry, echo]).final.bonuses.filter(b => b.name.includes('扬翼')).map(b => b.attributes['8'])).toEqual([800]);
});
it('烙印按受击实例等待一次真实破坏，跨角色成立，已破与同名下一波不能代触发',()=>{
  const hero=data.heroes.find(h=>h.id==='111001')!;
  const program=mainSkillProgram(hero,100,0,heroes[hero.id].skills);
  const status=program.bonuses.find(b=>b.source.id==='11100112')!.status;
  const battle=createBattle(program.triggers,undefined,undefined,undefined,new Set([status]));
  battle.dispatch({kind:'hit',actor:'main',action:'星鸣技',skill:'11100112',damageType:'normal',enemies:['a','b'],time:0});
  battle.dispatch({kind:'broken',actor:'party',enemies:['a'],time:1});
  expect(battle.stacks(status,'a')).toBe(0);
  battle.dispatch({kind:'break',actor:'party',enemies:['a','c'],time:20});
  expect(['a','b','c'].map(k=>battle.stacks(status,k))).toEqual([1,0,0]);
  battle.dispatch({kind:'break',actor:'pet',enemies:['a','b','a:2'],time:34});
  battle.advance(35);
  expect(['a','b','a:2'].map(k=>battle.stacks(status,k))).toEqual([0,1,0]);
});
it('旧预览读取实际消费与到账，不预付缺口或溢出', () => {
  const { action } = setup('107002');
  const rows = [{ ...action('01'), consume: { 木: 2 }, produce: { 风: 2 } }];
  const facts = withReceipts(axisFacts(rows), mainLedger(rows, { 木: 1, 风: 5 }, '107002', 0));
  expect(facts).toMatchObject({ marksSpent: 1, marksGained: 0, spentElements: { 木: 1 } });
});
