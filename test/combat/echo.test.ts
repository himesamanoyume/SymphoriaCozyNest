import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { echoReport } from '../../src/combat/engine/echo';
import { partyPanels } from '../../src/combat/engine/partyPanels';
import { planSupports, type TeamMemberState } from '../../src/logic/teamSolve';
import type { AxisEntry } from '../../src/logic/axis';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { data, heroes, bundle, entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const member = (heroId: string, grade = 0): TeamMemberState => ({ heroId, grade, level: 100, pet: null, equipment: [] });
function setup(id: string, grade = 0) {
  const hero = data.heroes.find(h => h.id === id)!;
  const parts = compileSkills(id, heroes[id], {}, bundle, grade).flatMap(s => s.damage.filter(d => !d.reference));
  const group = (key: string): AxisEntry[] => {
    const selected = parts.filter(d => d.block === id + key || d.key === id + key);
    expect(selected.length, key).toBeGreaterThan(0);
    return selected.map(component => ({ component, hits: 5, produce: {}, consume: {} }));
  };
  const input = { data, heroSkills: heroes, hero, mainIndex: 0, petMap: {}, targetFor: () => DEFAULT_TARGET, battle: {} };
  const run = (axis: AxisEntry[], team = [member(id, grade)]) => teamReplay({ ...input, axis })(team);
  return { group, run, input };
}

it('西芙莉雅星鸣本体改用18秒，露米、合击和超限不重开冷却；多段和重放分开', () => {
  const { group, run } = setup('107001', 1);
  const first = group('12:seg:0'), second = group('12:seg:1'), lumi = group('12:seg:6');
  expect(run([...lumi, ...group('12:3')]).echo.skills).toEqual([]);
  const axis = [...first, ...group('12:mark:木'), ...lumi, ...second, ...first];
  const r = run(axis);
  expect(r.echo.skills).toMatchObject([{ member: 0, base: 3, duration: 18, seconds: 18, casts: 2, unproven: [5] }]);
  expect(r.axisResult.gained).toEqual({ 风: 2 });
  expect(r.blockedRows).toEqual([]);
});

it('星携按所选正文与实际本体分列，反击、追击、同招多组不多记，重复入场列原行号', () => {
  const { group, run } = setup('112001');
  const body = group('21:0'), counter = [...group('21:1'), ...group('21:2')];
  expect(run(counter).echo.carries).toEqual([]);
  const team = [member('112001'), member('103002'), member('107002')];
  const result = run([...body, ...counter, ...body], team);
  expect(result.echo.carries).toEqual([
    { member: 1, skill: '10300221', phase: 'enter', level: 12, cooldownSeconds: 16, rows: [0] },
    { member: 2, skill: '10700222', phase: 'leave', level: 12, cooldownSeconds: 24, rows: [0] },
    { member: 0, skill: '11200121', phase: 'enter', level: 12, cooldownSeconds: 24, rows: [1, body.length + counter.length + 1] },
  ]);
  const leave = setup('107002');
  expect(leave.run(leave.group('22:cast')).echo.carries).toMatchObject([{ phase: 'leave', rows: [1] }]);
  const wing = setup('111001');
  expect(wing.run([...wing.group('21:0'), ...wing.group('01:chase:1')]).echo.carries).toMatchObject([{ rows: [1] }]);
  expect(run([], team).echo.carries).toEqual([]);
});

it('星鸣冷却从548毫秒开始，18秒整恢复，不产生等待零秒仍不可用的记录',()=>{
  const {group,run}=setup('107001');
  const first=group('12:seg:0')[0];
  for(const delayMs of [17999,18000,18001]){
    const report=run([{...first,delayMs:548},{...first,delayMs}]).echo.skills[0];
    expect(report.unproven).toEqual(delayMs<18000?[2]:[]);
    expect(report.waits??[]).toEqual(delayMs<18000?[{row:2,seconds:.001}]:[]);
  }
});

it('双充能只认本体，末音刷新不推断恢复几次，枫糖第二段不是第二份充能', () => {
  for (const [id, grade, charges] of [['101003', 1, 1], ['101003', 2, 2], ['108002', 0, 2], ['109001', 0, 2]] as const) {
    const { group, run } = setup(id, grade);
    const echo = group('12:0')[0];
    const r = run([echo, echo, echo]);
    expect(r.echo.skills[0]).toMatchObject({ charges, casts: 3, unproven: charges === 1 ? [2, 3] : [3] });
  }
  const { group, run } = setup('109001');
  const r = run([...group('12:0'), ...group('12:1'), ...group('13:0')]);
  expect(r.echo.changes).toMatchObject([{ change: 'refresh', targets: [0] }]);
  expect(r.echo.skills[0].casts).toBe(1);
  const maple = setup('199008', 2);
  const follow = maple.group('12:seg:0');
  expect(maple.run(follow).echo.skills).toEqual([]);
  expect(maple.run([...maple.group('01:seg:7'), ...maple.group('12:cast'), ...follow, ...follow]).echo.skills)
    .toMatchObject([{ casts: 1, follows: 1, unproven: [] }]);
});

it('疾转用实际携带者合并词条，艾妮丝一定弦单列，加算只作冷却估值', () => {
  const { run, group } = setup('112002', 1);
  const light = member('112002', 1);
  light.equipment = [{ id: '1469011', level: 1, star: 6, quality: 1 }];
  const r = run(group('12:0'), [light, member('107002')]);
  expect(r.echo.skills).toMatchObject([{ member: 1, seconds: 24, panelBp: 0 },
    { member: 0, base: 24, seconds: 19.56, panelBp: 250, gradeBp: 1600 }]);
  expect(r.stats.totals['118']).toBe(250);
});

it('绿野风吟的通用冷却只算在携带者身上，印记效率使用折后秒数', () => {
  const { run, group } = setup('112002', 1);
  const ally = member('107002');
  ally.equipment = [null, null, null, null, { id: '1461611', level: 15, star: 0, quality: 5 }];
  const result = run(group('12:0'), [member('112002', 1), ally]);
  expect(result.echo.skills).toMatchObject([{ member: 1, seconds: 21.6, generalBp: 1000, panelBp: 0 },
    { member: 0, seconds: 20.16, generalBp: 0, gradeBp: 1600 }]);
  expect(result.supply.find(r => r.element === '风')!.sources.find(s => s.skill === '10700212')!.perMinute).toBeCloseTo(60 / 21.6);
});

it('卡塔露护盾只影响已施放对象，不预付未来冷却；不同技能盾共享10秒限制', () => {
  const { run, group } = setup('108005');
  const r = run([...group('13:0'), ...group('12:0'), ...group('01:2'), ...group('13:0')]);
  expect(r.shields.map(s => s.kind)).toEqual(['ultimate', 'heavy', 'ultimate']);
  expect(r.echo.changes.map(c => [c.change, c.targets, c.uncertain])).toEqual([[1, [], false], [1, [], true], [1, [], true]]);
  const main = setup('107001');
  for (const order of [['107002', '108005'], ['108005', '107002']]) {
    const team = [member('107001'), ...order.map(id => member(id))], axis = entries(corrected);
    // 常规星鸣先放，替代路线星决先放；后一条不能将减秒留给自己的星鸣。
    const standard = teamReplay({ ...main.input, axis, preparation: { alternate: false } })(team);
    expect(standard.echo.changes[0].targets).toEqual(order[0] === '108005' ? [1] : [1, 2]);
    const paid = main.run(axis, team);
    expect(paid.ctx.support!.payments.some(p => p.skill === '10800512')).toBe(true);
    expect(paid.echo.changes[0].targets).toEqual(order[0] === '108005' ? [] : [1]);
  }
});

it('姬瑟贝露满蓄释放首击减秒，怪力在后续攻击框授予；未付款也生效，同一状态不叠加', () => {
  const { run, group } = setup('112001', 1);
  const echo = group('12:0'), full = group('01:2'), third = group('01:4');
  for (const attempt of [full, [...echo, ...group('01:3')], [...echo, ...group('01:5')]]) {
    const r = run(attempt);
    expect(r.echo.changes).toHaveLength(0);
    expect(r.axisResult.final!.panel['222']).toBe(0);
  }
  const first=run([...echo,full[0]]);
  expect(first.echo.changes.map(t=>t.change)).toEqual([3]);
  expect(first.axisResult.final!.panel[222]).toBe(0);
  const partial=run([...echo,full[1]]);
  expect(partial.echo.changes).toHaveLength(0);
  expect(partial.axisResult.final!.panel[222]).toBe(3000);
  const tail=run([...echo,...third]).axisResult.rows.at(-1)!;
  expect(tail.parts!.map(t=>t.snapshot.panel[222])).toEqual([...Array(11).fill(0),3000,3000]);
  const r = run([...echo, ...full, ...echo, ...third]);
  expect(r.echo.changes.map(c => c.change)).toEqual([3, 3]);
  expect(r.axisResult.rows[echo.length + 1].snapshot!.panel['222']).toBe(0);
  expect(r.axisResult.rows[echo.length + 2].snapshot!.panel['222']).toBe(3000);
  expect(r.axisResult.final!.panel['222']).toBe(3000);
  expect(r.axisResult.paid).toEqual({});
  expect(r.axisResult.final!.mods.vulnerability).toBeUndefined();
});

it('阿比星决未付款无减秒，两枚水造成一次超限；支援使用获选分支的实付账本', () => {
  const { group, run } = setup('107003', 2);
  const body = [...group('12:0'), ...group('13:0'), ...group('13:mark:水')];
  expect(run(body).echo.changes).toEqual([]);
  body[0].produce = { 水: 2 };
  expect(run(body).echo.changes).toMatchObject([{ change: 3, targets: [0], lockout: 15 }]);
  const main = setup('107001'), team = [member('107001'), member('107003', 2)], axis = entries(corrected);
  const r = main.run(axis, team), panels = partyPanels(main.input, team, r.stats);
  const branches = planSupports(axis, 0, heroes, {}, undefined, {}, { alternate: false })(team);
  expect(branches.map(p => echoReport(main.input, panels, p, r.axisResult).changes.length)).toEqual([0, 1]);
});

it('芃芃、诺诺、夏儿按实际使用的重击形态登记，不从多组、目标数或未触发的动作重复减秒', () => {
  const boxing = setup('101007'), charge = setup('199003', 4), summer = setup('109002', 4);
  const heavy = boxing.group('01:2');
  expect(boxing.run(heavy).echo.changes).toEqual([]);
  expect(boxing.run([...boxing.group('01:0'), ...heavy, ...boxing.group('12:0')]).echo.changes).toMatchObject([{ change: 1, targets: [] }]);
  expect(charge.run(charge.group('01:charge:2')).echo.changes).toEqual([]);
  expect(charge.run([...charge.group('12:0'), ...charge.group('01:charge:3')]).echo.changes).toMatchObject([{ change: 1, targets: [0] }]);
  const round = [...summer.group('12:0'), ...summer.group('01:3')];
  const r = summer.run([...round, ...round]);
  expect(r.echo.changes.map(c => c.uncertain)).toEqual([false, true]);
  expect(r.energy.knownRecovery).toBe(3);
});
