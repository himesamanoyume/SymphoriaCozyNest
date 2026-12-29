import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { axisFacts, mainLedger } from '../../src/combat/engine/axisFacts';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { bundle, data, heroes } from './fixtures/data';
import type { AxisEntry } from '../../src/logic/axis';

function setup(id: string, grade = 0) {
  const hero = data.heroes.find(h => h.id === id)!;
  const skills = compileSkills(id, heroes[id], {}, bundle, grade);
  const all = skills.flatMap(s => s.damage.filter(d => !d.reference));
  const row = (key: string): AxisEntry => {
    const component = all.find(d => d.key === id + key) ?? skills.flatMap(s => s.legacyDamage ?? []).find(d => d.key === id + key)!;
    expect(component, key).toBeDefined();
    return { component, hits: 5, consume: {}, produce: {} };
  };
  const group = (block: string) => all.filter(d => d.block === id + block).map(d => row(d.key.slice(6)));
  const run = (axis: AxisEntry[]) => teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, axis,
    battle: {}, targetFor: () => DEFAULT_TARGET })([{ heroId: id, grade, level: 100, equipment: [], pet: null }]);
  return { row, run, group };
}

it('阿比重击按相邻普攻段或星鸣入场派生，第二型与第三型费用、回能不互借', () => {
  const { run, row, group } = setup('107003', 4);
  const second = group('01:2'), third = [row('01:charge:1'), row('01:charge:2'), row('01:3')];
  expect(third.map(r => Number((r.component.ratio*r.component.hits).toFixed(1)))).toEqual([277.2, 415.8, 739.2]);
  expect(second.map(r => r.component.ratio)).toEqual([92.4, 92.4]);
  const water = row('01:mark:水');
  const start = { ...row('01:seg:1'), produce: { 水: 4 } };
  const attempt = run([start, ...second, water, ...second, ...third]);
  expect(attempt.axisResult.paid).toEqual({});
  expect(attempt.axisResult.rows.filter(r => r.blocked)).toHaveLength(6);
  expect(attempt.energy.knownRecovery).toBe(18);
  const last = { ...row('01:seg:3'), produce: { 水: 4 } };
  const result = run([last, ...third, water, water, start]);
  expect(result.axisResult.paid).toEqual({ 水: 2 });
  expect(result.axisResult.rows[5].blocked).toBeTruthy();
  expect(result.axisResult.rows[4].snapshot!.panel['21'] ?? 0).toBe(0);
  expect(result.axisResult.rows[6].snapshot!.panel['21']).toBe(1200);
  expect(run([last, third[0], water]).axisResult.paid).toEqual({});
  const enter = run([row('21:seg:0'), ...third]);
  expect(enter.blockedRows).toEqual([]);
  expect(enter.stagger).toMatchObject([{ source: '10700361', percent: 30, rows: [2] }]);
  expect(run(third).stagger).toEqual([]);
  expect(enter.axisResult.final!.panel['222']).toBe(2800);
  expect(enter.axisResult.final!.panel['22']).toBe(8000);
  expect(run([row('21:seg:4'), ...third]).blockedRows).toEqual([]);
  expect(run([row('21:seg:2'), ...third]).blockedRows).toHaveLength(3);
});

it('姬瑟贝露二定弦在入场、完美招架和星鸣首次命中后生效，施放帧与同招后续命中不再叠层', () => {
  const { run, row, group } = setup('112001', 2);
  const body = ['21:0', '21:2', '12:0'].map(group);
  for (const cast of body) {
    const result = run(cast).axisResult;
    expect(result.rows[0].parts!.map(p => p.snapshot.panel['58'] ?? 0)).toEqual([0, 900]);
    expect(result.rows[0].parts!.map(p => p.snapshot.panel['22'] ?? 0)).toEqual([0, 2500]);
    expect(result.final!.panel['58']).toBe(900);
  }
  const excluded = run([...group('21:1'), row('12:1'), ...group('01:1'), ...group('13:0')]);
  expect(excluded.axisResult.final!.panel['58'] ?? 0).toBe(0);
  expect(run([...body.flat(), ...body[0]]).axisResult.final!.panel['58']).toBe(2700);
});

it('姬瑟贝露提前释放不准付款，派生首击后叠一次雷伤；同次星决只允许一种属性', () => {
  const { run, row, group } = setup('112001', 2);
  const echo = { ...row('12:seg:1'), produce: { 雷: 3, 暗: 3 } };
  const second = group('01:2'), early = group('01:3'), third = row('01:4');
  const short = row('01:mark:雷'), full = row('01:cost:2:mark:雷');
  expect(run([echo, ...early, short]).axisResult.paid).toEqual({});
  expect(run([echo, ...second, full]).axisResult.paid).toEqual({});
  const ok = run([echo, ...second, short, echo, third, full]);
  expect(ok.axisResult.rows[6].parts!.map(p=>p.result.component.ratio)).toEqual([...Array(9).fill(21),84,168,84,84]);
  expect(ok.axisResult.paid).toEqual({ 雷: 3 });
  expect(ok.axisResult.rows[1].parts!.map(p => p.snapshot.panel['58'])).toEqual([900, 1800]);
  expect(ok.axisResult.rows[3].snapshot!.panel['58']).toBe(1800);
  expect(ok.axisResult.final!.panel['58']).toBe(2700);
  expect(ok.stagger).toEqual([]);
  const fourth = setup('112001', 4);
  const burst = fourth.run([echo, third, full, full, echo, third, full]);
  expect(burst.stagger).toMatchObject([{ source: '112001:4', percent: 6, seconds: 24, rows: [3, 3, 7] }]);
  expect(burst.axisResult.final!.mods.vulnerability).toBeUndefined();
  expect(fourth.run([echo, ...early, short]).stagger).toEqual([]);
  expect(setup('112001').run([echo, third]).blockedRows).toHaveLength(1);
  const ult = run([echo, ...group('13:0'), row('13:mark:雷'), row('13:mark:暗'), third, full]);
  expect(ult.blockedRows.map(b => b.line)).toEqual([7]);
  expect(ult.axisResult.paid).toEqual({ 雷: 3 });
});

it('芃芃第四段持续连按只进入一次，逐击易伤最多八层；派生回能与下一次星鸣强化各一次', () => {
  const { run, row, group } = setup('101007', 6);
  const full = group('01:0'), heavy = group('01:2'), echo = group('12:0'), ult = group('13:0');
  expect(axisFacts(full)).toMatchObject({ casts: 4, hits: 35 });
  const failure = run([full[3], ...heavy, ...echo]);
  expect(failure.blockedRows).toHaveLength(3);
  expect(failure.energy.knownRecovery).toBe(0);
  expect(failure.axisResult.gained).toEqual({});
  const first = { ...echo[0], produce: { 地: 1 } };
  const out = run([...full, ...heavy, ...heavy, row('12:1'), first, ...echo.slice(1), first]);
  expect(out.energy.knownRecovery).toBe(2);
  expect(out.blockedRows).toHaveLength(3);
  expect(out.axisResult.gained).toEqual({ 地: 3 });
  expect(first.produce).toEqual({ 地: 1 });
  const late = run([full[4], ...heavy, echo[0], { ...echo[1], produce: { 地: 1 } }]);
  expect(late.axisResult.gained).toEqual({ 地: 2 });
  expect(late.axisResult.rows[4].after).toEqual({ 地: 1 });
  expect(out.axisResult.rows[4].parts!.map(p => p.snapshot.mods.resistanceReduction?.火 ?? 0)).toEqual([0, 2]);
  expect(out.axisResult.final!.mods.resistanceReduction).toEqual({ 火: 16, 地: 16 });
  expect(out.axisResult.final!.panel['21:301']).toBe(1200);
  expect(out.axisResult.final!.panel['52']).toBe(1800);
  expect(run([...full, ...full]).axisResult.final!.panel['21:301']).toBe(1800);
  expect(run(ult.slice(0, 2)).axisResult.final!.panel['1001'] ?? 0).toBe(0);
  const last = run(ult);
  expect(last.axisResult.final!.panel['1001']).toBe(1500);
  expect(last.axisResult.gained).toEqual({ 地: 1 });
});

it('旧并列轨道插在本体前或组间不抢走强化、不拆施放、不产印也不多算星决', () => {
  for (const id of ['101007', '111001']) {
    const { run, group, row } = setup(id, 6);
    const boxing = id === '101007', suffix = boxing ? '12' : '13';
    const skill = compileSkills(id, heroes[id], {}, bundle, 6).find(s => s.id === id + suffix)!;
    const old = { component: skill.legacyDamage![0], consume: {}, produce: { 火: 3 } };
    const start = boxing ? [group('01:0')[4], ...group('01:2')] : [];
    const body = group(`${suffix}:0`);
    const axis = [...start, old, body[0], old, ...body.slice(1)];
    const result = run(axis);
    expect(result.blockedRows).toHaveLength(2);
    expect(result.axisResult.gained).toEqual(boxing ? { 地: 2 } : {});
    expect(result.energy.casts).toBe(boxing ? 0 : 1);
    if (!boxing) expect(run([old, row('13:mark:风')]).blockedRows).toHaveLength(2);
  }
});

it('法兰塔入场独立触发扬翼，三次追击按顺序授权，第二第三段分别只付一次', () => {
  const { run, row, group } = setup('111001', 6);
  const carry = { ...row('21:seg:0'), produce: { 风: 4, 雷: 2 } };
  const first = group('01:chase:1'), second = group('01:chase:2'), third = group('01:1');
  const wind = row('01:mark:风'), thunder = row('01:mark:雷');
  const wrong = run([carry, ...second, wind, ...third, thunder]);
  expect(wrong.axisResult.paid).toEqual({});
  expect(wrong.blockedRows).toHaveLength(second.length + third.length + 2);
  expect(wrong.axisResult.final!.bonuses.find(b => b.sourceId === '11100161')?.stacks).toBe(1);
  const rows = [carry, ...first, wind, ...second, wind, wind, ...third, thunder, ...first];
  const ok = run(rows);
  expect(ok.axisResult.paid).toEqual({ 风: 1, 雷: 1 });
  expect(ok.blockedRows.map(x => x.line)).toEqual([4, 9, 13, 14]);
  expect(ok.axisResult.final!.bonuses.find(b => b.sourceId === '11100161')?.stacks).toBe(4);
  expect(ok.axisResult.final!.mods.resistanceReduction).toEqual({ 风: 4, 雷: 4 });
  expect(ok.axisResult.final!.mods.breakNonOverload).toBe(20);
  expect(ok.axisResult.rows[7].snapshot!.mods.resistanceReduction).toBeUndefined();
  expect(ok.axisResult.rows[9].snapshot!.mods.resistanceReduction).toEqual({ 风: 4 });
});

it('法兰塔一定弦星鸣和星决各开二十秒六次保证追击，按三段一轮，不给入场或普攻追加窗口', () => {
  for (const grade of [0, 1]) {
    const { run, group, row } = setup('111001', grade);
    const one = group('01:chase:1')[0], two = group('01:chase:2')[0], three = group('01:1')[0];
    const cycle = [one, two, three];
    const echo = row('12:seg:0');
    expect(run([echo, ...cycle, ...cycle, one]).blockedRows.map(r => r.line)).toEqual(grade ? [8] : [5, 6, 7, 8]);
    expect(run([row('21:seg:0'), ...cycle, one]).blockedRows.map(r => r.line)).toEqual([5]);
    if (!grade) continue;
    const ult = row('13:seg:0');
    const expired = run([ult, ...cycle, { ...one, delayMs: 20000 }]);
    expect(expired.blockedRows.map(r => r.line)).toEqual([5]);
    const r = run([{ ...ult, produce: { 风: 4 } }, one, two, row('01:mark:风'), three, row('01:mark:风'),
      one, two, row('01:mark:风'), three, row('01:mark:风'), one, echo, one]);
    expect(r.axisResult.paid).toEqual({ 风: 4 });
    expect(r.blockedRows.map(r => r.line)).toEqual([12]);
    expect(r.axisResult.final!.bonuses.find(b => b.sourceId === '11100161')?.stacks).toBe(6);
  }
});

it('法兰塔两秒、二十秒追击从非整秒开启，到期当毫秒均不能使用',()=>{
  for(const [grade,start,window] of [[0,131,2000],[1,548,20000]]){
    const {run,group,row}=setup('111001',grade);
    const echo={...row('12:seg:0'),delayMs:start};
    const first=group('01:chase:1')[0];
    for(const offset of [-1,0,1])expect(run([echo,{...first,delayMs:window+offset}]).blockedRows.map(r=>r.line)).toEqual(offset<0?[]:[2]);
  }
});

it('法兰塔星鸣末击后两秒只检查首次追击；后两段分别遵守连按窗口',()=>{
  const {run,group,row}=setup('111001');
  const one=group('01:chase:1')[0],two=group('01:chase:2')[0],three=group('01:1')[0];
  const echo=row('12:seg:0');
  const attempt=(a:number,b:number,c:number)=>run([echo,{...one,delayMs:a},{...two,delayMs:b},{...three,delayMs:c}]).blockedRows.map(t=>t.line);
  expect(attempt(1999,1149,1816)).toEqual([]);
  expect(attempt(2000,0,0)).toEqual([2,3,4]);
  expect(attempt(1999,1150,0)).toEqual([3,4]);
  expect(attempt(1999,1149,1817)).toEqual([4]);
});

it('法兰塔星决两枚合一击，只叠一层六定弦；一定弦允许星决后重新开始追击', () => {
  const { run, row, group } = setup('111001', 6);
  const ult = { ...row('13:seg:0'), produce: { 风: 2, 雷: 2 } };
  const first = group('01:chase:1');
  const ok = run([ult, row('13:mark:风'), row('13:mark:雷'), ...first]);
  expect(ok.axisResult.paid).toEqual({ 风: 2 });
  expect(ok.blockedRows.map(x => x.line)).toEqual([3]);
  expect(ok.axisResult.final!.mods.resistanceReduction).toEqual({ 风: 4 });
  expect(ok.axisResult.final!.mods.breakNonOverload).toBe(20);
  expect(ok.axisResult.rows[3].snapshot!.panel['222']).toBe(5000);
  expect(ok.axisResult.final!.panel['222']).toBe(7000);
  expect(setup('111001').run([ult, ...first]).blockedRows).toHaveLength(2);
  expect(run([row('12:1'), ...first]).blockedRows).toHaveLength(2);
});

it('炽腾在星鸣第五击后、入场第四击后和星决首击前分别生效，每次只给一份',()=>{
  const {run,group,row}=setup('108001',2);
  for(const [block,expected] of [['12:0',[0,0,800]],['21:0',[0,800,800]]] as const){
    const cast=group(block),r=run(cast);
    expect(r.axisResult.rows.map(t=>t.snapshot!.panel[1001])).toEqual(expected);
    expect(r.energy.knownRecovery).toBe(3);
    expect(run([cast[0]]).axisResult.rows[0].snapshot!.panel[1001]).toBe(0);
    expect(run([cast[0]]).axisResult.final!.panel[1001]).toBe(800);
    expect(run([cast.at(-1)!]).axisResult.rows[0].snapshot!.panel[1001]).toBe(800);
  }
  expect(run([row('13:0')]).axisResult.rows[0].snapshot!.panel[1001]).toBe(800);
});

it('炽腾只授权一次派生，只有实际执行的连续戳刺回能，末段后才有穿透', () => {
  const { run, group, row } = setup('108001', 6);
  const heavy = group('01:2'), echo = group('12:0');
  expect(heavy.map(r => r.component.hits)).toEqual([6, 6, 3, 1]);
  const result = run([...echo, ...heavy, ...heavy, row('01:seg:1')]);
  expect(result.energy.knownRecovery).toBe(15);
  expect(result.axisResult.rows.filter(r => r.blocked)).toHaveLength(4);
  expect(result.axisResult.rows.filter(r => r.blocked).every(r => r.damage === 0 && !r.parts?.length)).toBe(true);
  expect(result.axisResult.rows[echo.length + 3].snapshot!.panel['29'] ?? 0).toBe(0);
  expect(result.axisResult.rows[echo.length + 2].snapshot!.panel['29']).toBe(2000);
  const delayed=run([...echo,...heavy.slice(0,3),{...heavy[3],delayMs:1}]);
  expect(delayed.axisResult.rows[echo.length+2].snapshot!.panel[29]??0).toBe(0);
  expect(result.axisResult.final!.panel['29']).toBe(2000);
  expect(result.axisResult.final!.panel['1229']).toBe(400);
  expect(result.axisResult.production).toEqual({ 风: 1 });
  expect(run([row('12:1'), ...heavy]).axisResult.rows[1].blocked).toBeTruthy();
});

it('普攻第五段后的火印记实付才给炽腾，派生后的再付款不能刷新许可', () => {
  const { run, row, group } = setup('108001');
  const fifth = row('01:seg:5'), mark = row('01:mark:火'), heavy = group('01:2');
  expect(run([fifth, mark, ...heavy]).axisResult.total).toBe(run([fifth]).axisResult.total);
  const result = run([{ ...fifth, produce: { 火: 2 } }, mark, ...heavy, mark, ...heavy]);
  expect(result.axisResult.paid).toEqual({ 火: 2 });
  expect(result.axisResult.rows.filter(r => r.blocked)).toHaveLength(heavy.length);
  expect(result.energy.knownRecovery).toBe(3);
  const rejected = run([{ ...row('01:seg:1'), produce: { 火: 2 } }, ...heavy, mark, row('01:mark:火:burn')]);
  expect(rejected.axisResult.paid).toEqual({});
  expect(rejected.axisResult.rows.slice(1).every(r => !r.damage)).toBe(true);
  const repeated = run([{ ...fifth, produce: { 火: 2 } }, mark, mark]);
  expect(repeated.axisResult.paid).toEqual({ 火: 1 });
});

it('末音五段普攻按风雷动作窗逐级对齐，双元素共用五次施放，末段只在璀璨时产一次雷', () => {
  for (let level = 1; level <= 12; level++) {
    const skill = compileSkills('109001', heroes['109001'], { '10900101': level }, bundle, 0)[0];
    const basic = skill.damage.filter(d => d.block === '10900101:0' || d.block === '10900101:1');
    expect(basic.map(d => d.hits)).toEqual([1, 1, 3, 1, 5, 4, 3, 1, 3, 3, 2, 5]);
    for (const key of ['10900101:0', '10900101:1']) {
      const actual = basic.filter(d => d.block === key).reduce((n, d) => n + d.ratio * d.hits, 0);
      expect(Math.abs(actual - skill.damage.find(d => d.key === key)!.ratio)).toBeLessThanOrEqual(0.501);
    }
    const axis = basic.map(component => ({ component, consume: {}, produce: {} }));
    expect(axisFacts(axis).casts).toBe(5);
    expect(mainLedger(axis, {}, '109001', 0).gained).toEqual({});
    const counter=compileSkills('109001',heroes['109001'],{},bundle,0).flatMap(s=>s.damage).find(d=>!d.reference&&d.nativeElementId===109001251)!;
    expect(mainLedger([{component:counter,consume:{},produce:{}},...axis], {}, '109001', 0).gained).toEqual({ 雷: 1 });
  }
});

it('末音璀璨必须来自反击或对应追击，实付才恢复蓄能并加对应属性，星决仅清空六定弦', () => {
  const { run, row, group } = setup('109001', 6);
  const chase = group('12:1')[0], mark = row('12:mark:雷');
  expect(run([chase, mark]).axisResult.rows.every(r => r.blocked)).toBe(true);
  const opening = group('12:0');
  opening[0].produce = { 雷: 3 };
  const result = run([...opening, chase, mark, mark, row('01:seg:1'), row('01:mark:雷'), ...group('13:0')]);
  expect(result.axisResult.paid).toEqual({ 雷: 2 });
  expect(result.energy.knownRecovery).toBe(6);
  const rows = result.axisResult.rows;
  expect(rows[3].snapshot!.panel['1229']).toBe(1000);
  expect(rows[4].blocked).toBeTruthy();
  expect(rows[5].snapshot!.panel['1229']).toBe(3000);
  expect(rows[5].snapshot!.panel['58'] - rows[3].snapshot!.panel['58']).toBe(2000);
  expect(rows[7].snapshot!.panel['1229']).toBe(2000);
  expect(result.axisResult.final!.mods.overloadDamage).toBe(20);
  const entry = run([...group('21:0'), row('21:1')]);
  expect(entry.axisResult.rows.at(-1)?.signal?.kind).toBe('radiance');
  expect(run([...group('21:0'), chase]).axisResult.rows.at(-1)?.blocked).toBeTruthy();
});

it('卡塔露星鸣末段有护盾才允许付款，自己的地印记后到账，空库存、失败或重复付款不触发易伤', () => {
  const { run, group, row } = setup('108005', 6);
  const echo = group('12:0'), mark = row('12:mark:地'), shield = group('13:0');
  echo[0].produce = { 地: 1 };
  const unshielded = run([...echo, mark]).axisResult;
  expect(unshielded.paid).toEqual({});
  expect(unshielded.gained).toEqual({ 地: 1 });
  expect(unshielded.final!.mods.mitigationReduction).toBeUndefined();
  const empty = run([...shield, ...echo, mark]).axisResult;
  expect(empty.rows.at(-1)?.before['地'] ?? 0).toBe(0);
  expect(empty.gained).toEqual({ 地: 1 });
  expect(empty.paid).toEqual({});
  shield[0].produce = { 地: 1 };
  const good = run([...shield, ...echo, mark, mark]).axisResult;
  expect(good.paid).toEqual({ 地: 1 });
  expect(good.gained).toEqual({ 地: 2 });
  expect(good.final!.mods.mitigationReduction).toBe(20);
  expect(good.rows.at(-1)?.blocked).toBeTruthy();
  expect(run([...shield, echo[0], mark]).axisResult.paid).toEqual({});
  expect(echo[0].produce).toEqual({ 地: 1 });
});

it('诺诺第三段蓄力命中后消费一次，手填与自动不重扣，天赋、四定弦、六定弦各用自己的时点', () => {
  const { run, group, row } = setup('199003', 6);
  const charge = group('01:charge:3'), mark = row('01:mark:地'), entry = group('21:0');
  expect(axisFacts(group('01:0')).casts).toBe(5);
  const empty = run(charge).axisResult;
  expect(empty.coverage).toBe(0);
  expect(empty.total).toBeGreaterThan(0);
  expect(empty.rows.at(-2)?.damage).toBe(0);
  expect(empty.final!.panel['1001']).toBe(1500);
  const result = run([...entry, ...charge]).axisResult;
  expect(result.rows[1].snapshot!.panel[222]-result.rows[0].snapshot!.panel[222]).toBe(2000);
  expect(result.rows.at(-2)?.derived).toBe('满蓄力超限');
  expect(result.rows.at(-3)?.snapshot!.panel['1001'] ?? 0).toBe(0);
  expect(result.rows.at(-1)?.snapshot!.panel['21:301']).toBe(1500);
  expect(result.rows.at(-2)?.snapshot!.panel['1001']).toBe(1500);
  expect(result.rows.at(-1)?.snapshot!.panel['1001']).toBe(2000);
  expect(result.final!.panel['1001']).toBe(2000);
  expect(result.paid).toEqual({ 地: 1 });
  expect(result.gained).toEqual({ 地: 2 });
  expect(result.rows.at(-1)?.targets).toBe(5);
  charge[2].consume = { 地: 1 };
  const manual = run([...entry, ...charge, mark, mark]).axisResult;
  expect(manual.total).toBe(result.total);
  expect(manual.paid).toEqual({ 地: 1 });
  expect(manual.rows.at(-1)?.blocked).toBeTruthy();
  expect(run([...entry, ...group('01:charge:2'), mark]).axisResult.paid).toEqual({});
});

it('兰香子木棺只在召唤和实际升级时叠天赋，冲击每次回能、每两次产冰，魂影命中才减防', () => {
  const { run, row, group } = setup('101014', 6);
  const echo = group('12:0'), ult = group('13:0'), first = row('12:1'), second = row('12:2');
  const soul = group('12:3'), wave = row('12:4'), fourth = group('01:0').filter(r => r.component.nativeSkillId === '10101404');
  expect(run([first, second, ...soul, wave]).blockedRows).toHaveLength(5);
  const rows = [{ ...echo[0], produce: { 冰: 1 } }, echo[1], first, second, ...fourth, ...soul, wave, wave, ...ult, ...group('13:1')];
  const r = run(rows);
  expect(r.blockedRows.map(b => b.line)).toEqual([3, 14, 15]);
  expect(r.axisResult.rows.filter(x => x.derived === '木棺冲击')).toHaveLength(1);
  expect(r.energy).toMatchObject({ casts: 1, cost: 100, knownRecovery: 6 });
  expect(r.axisResult.gained).toEqual({ 冰: 3 });
  expect(r.axisResult.rows.find(x => x.component === soul[0].component)!.parts!.map(p => p.snapshot.mods.defenseReduction ?? 0)).toEqual([0, 4, 8]);
  expect(r.axisResult.final!.mods.defenseReduction).toBe(12);
  expect(r.axisResult.final!.allElement).toBeCloseTo(2 * (15 + 288.4 / 240));
  expect(run([row('22:0')]).axisResult.final!.mods.defenseReduction).toBe(4);
  const spawn = run([...ult, ...group('13:1'), ...group('13:1')]);
  expect(spawn.blockedRows.map(b => b.line)).toEqual([6, 7]);
  expect(spawn.energy.knownRecovery).toBe(2);
});

it('艾妮丝三种合法派生只授权一次，只有二定弦星鸣派生的首击后获得光易伤', () => {
  const { run, row, group } = setup('112002', 4);
  const heavy = group('01:2'), echo = group('12:0');
  expect(heavy.map(r => r.component.hits)).toEqual([14]);
  for (const start of [row('01:seg:0'), row('01:seg:1'), row('12:1'), row('22:seg:0')]) {
    const result = run([start, ...heavy]);
    expect(result.blockedRows).toHaveLength(1);
    expect(result.axisResult.final!.panel['21:301'] ?? 0).toBe(0);
  }
  for (const start of [row('01:seg:2'), row('22:seg:1')]) {
    const result = run([start, ...heavy, ...heavy]);
    expect(result.blockedRows.map(b => b.line)).toEqual([3]);
    expect(result.axisResult.final!.panel['21:301']).toBe(1000);
    expect(result.axisResult.final!.mods.resistanceReduction).toBeUndefined();
  }
  expect(setup('112002', 1).run([...echo, ...heavy]).blockedRows).toHaveLength(1);
  const good = run([...echo, ...heavy, ...heavy]);
  expect(good.blockedRows.map(b => b.line)).toEqual([5]);
  expect(good.axisResult.rows[3].parts!.map(p => [p.result.component.hits, p.snapshot.mods.resistanceReduction?.光 ?? 0]))
    .toEqual([[1, 0], [13, 8]]);
});

it('艾妮丝光地印记互斥，星决实付后六定弦覆盖至30%，真伤不重复回能', () => {
  const { run, group, row } = setup('112002', 6);
  const ult = group('13:0'), light = row('13:mark:光'), earth = row('13:mark:地');
  const empty = run([...ult, light]);
  expect(empty.energy.knownRecovery).toBe(1);
  expect(empty.axisResult.final!.panel['21:301']).toBe(1000);
  const result = run([{ ...ult[0], produce: { 光: 1, 地: 1 } }, light, row('13:mark:光:true'), earth]);
  expect(result.axisResult.paid).toEqual({ 光: 1 });
  expect(result.axisResult.rows[2].component).toMatchObject({ type: 'true', ratio: 30 });
  expect(result.axisResult.rows[3].blocked).toBeTruthy();
  expect(result.axisResult.final!.panel['21:301']).toBe(4000);
  expect(result.energy).toMatchObject({ knownRecovery: 9, uncovered: 100 });
  expect(result.stagger.some(s=>s.source==='earthResonance')).toBe(false);
  const paid=run([{...ult[0],delayMs:0,produce:{地:1}},earth]);
  expect(paid.stagger).toMatchObject([{source:'earthResonance',percent:0.2,windows:[{row:2,start:0,end:15,stacks:1}]}]);
  const repeat=run([0,0,1000,1000,1000,1000].flatMap(delayMs=>[{...ult[0],delayMs,produce:{地:1}},earth]));
  const windows=repeat.stagger.find(s=>s.source==='earthResonance')!.windows!;
  expect(windows.map(w=>[w.start,w.end])).toEqual([[0,4],[0,15],[1,16],[2,17],[3,18],[4,19]]);
});

it('星临者派生重击只接普攻四或五，两种突刺各认自己的前置，不允许反复施放和回能', () => {
  const { row, group, run } = setup('199001', 4);
  const heavy = group('01:2'), normal = group('01:1'), echo = group('12:0');
  const thrust = row('01:3'), stab = row('12:1');
  const invalid = run([...normal, ...heavy, thrust, stab]);
  expect(invalid.blockedRows).toHaveLength(4);
  expect(invalid.energy.knownRecovery).toBe(0);
  expect(invalid.axisResult.final!.panel['29']).toBe(0);
  expect(invalid.axisResult.final!.mods.vulnerability).toBeUndefined();
  for (const stage of ['19900104', '19900105']) {
    const start = group('01:0').filter(r => r.component.nativeSkillId === stage);
    const valid = run([...start, ...heavy, thrust, thrust]);
    expect(valid.blockedRows).toHaveLength(1);
    expect(valid.energy.knownRecovery).toBe(9);
    expect(valid.axisResult.rows[start.length].snapshot!.panel['29']).toBe(1500);
    expect(valid.axisResult.rows.at(-2)?.damage).toBeGreaterThan(0);
    expect(valid.axisResult.rows.at(-1)?.damage).toBe(0);
    expect(run([...start, ...heavy, stab]).blockedRows).toHaveLength(1);
    expect(run([...start, ...normal, ...heavy]).blockedRows).toHaveLength(heavy.length);
  }
  expect(run([...echo, thrust]).blockedRows).toHaveLength(1);
  expect(run([...echo, stab, stab]).blockedRows).toHaveLength(1);
  expect(axisFacts([...echo, stab]).castsByKind).toEqual({ 星鸣技: 1, 突刺: 1 });
  expect(run([stab]).axisResult.final!.allElement).toBe(0);
});

it('星临者同库存不同到账历史不能复用；星鸣首击、星决末击与离场分别复制，同名星临时刻不翻倍', () => {
  const { row, group, run } = setup('199001', 6);
  const axis = [...group('12:0'), ...group('13:0'), row('22:cast')];
  const ledger = (last?: string) => mainLedger(axis, { 风: 1, 木: 1 }, '199001', 6, last);
  expect(ledger().gained).toEqual({});
  expect(ledger('木').gained).toEqual({ 木: 3 });
  expect(ledger('风').gained).toEqual({ 风: 3 });
  expect(axisFacts(group('01:0')).casts).toBe(5);
  const result = run([{ ...row('01:seg:1'), produce: { 雷: 1 } }, ...axis]);
  expect(result.axisResult.gained).toEqual({ 雷: 4 });
  expect(result.axisResult.final!.allElement).toBe(15);
  expect(result.axisResult.rows.at(-1)?.damage).toBe(0);
});

it('夏儿逐级核对投枪增量，一定弦只追加一次连击，二定弦同样作用于替换和追加段', () => {
  for (let lv = 1; lv <= 12; lv++) for (const grade of [0, 1, 2]) {
    const skills = compileSkills('109002', heroes['109002'], { '10900201': lv }, bundle, grade);
    const axis = skills.flatMap(s => s.damage).filter(d => d.nativeElementId === 109002045 || d.block === '10900201:3')
      .sort((a, b) => Number(b.nativeElementId === 109002045) - Number(a.nativeElementId === 109002045))
      .map(component => ({ component, consume: {}, produce: {} }));
    const run = (inventory: Record<string, number>) => mainLedger(axis, inventory, '109002', grade);
    const normal = run({ 光: 1, 水: 1 }), plus = run({ 水: 2 });
    const scale = (1 + (lv - 1) / 10) * (grade >= 2 ? 1.15 : 1);
    const sum = (result: typeof normal) => result.rows.slice(1).reduce((n, r) => n + r.component.ratio * r.component.hits, 0);
    expect(sum(normal)).toBeCloseTo((350 + (grade ? 200 : 0)) * scale);
    expect(sum(plus) - sum(normal)).toBeCloseTo(300 * scale);
    expect(plus.rows[3].component.nativeElementId).toBe(109002439);
    expect(plus.rows.filter(r => r.derived).map(r => r.component.hits)).toEqual(grade ? [4, 1] : []);
    expect(plus.paid).toEqual({});
    expect(run({ 光: 2 }).rows[3].component.type).toBe('normal');
  }
});

it('红宝石只有已执行的重击才能补充弹药与红温，耗尽后不触发命中或六定弦', () => {
  const { run, row } = setup('103002', 6);
  const reload = row('01:reload'), basic = row('01:seg:0');
  const result = run([basic, reload, basic, basic, reload, row('01:seg:1'), basic]).axisResult;
  expect(result.blockedRows.map(r => r.line)).toEqual([1, 4, 7]);
  expect(result.production).toEqual({ 火: 1 });
  expect(result.rows[1].damage).toBe(0);
  expect(result.rows[2].snapshot!.panel['21:300']).toBe(800);
  expect(result.final!.panel['21:300']).toBe(1600);
  expect(result.final!.panel['29'] - result.rows[2].snapshot!.panel['29']).toBe(120);
  expect(result.rows[2].component.hits).toBe(3);
  expect(result.rows[5].component.hits).toBe(4);
});

it('红宝石星决仅实付后进入无限窗口，一定弦从第七段起算，不能无限连段', () => {
  for (const grade of [0, 1]) {
    const { run, group, row } = setup('103002', grade);
    const ult = group('13:0'), fire = row('13:mark:火'), basic = row('01:seg:0');
    expect(run([...ult, fire, basic]).axisResult.rows.at(-1)?.blocked).toBeTruthy();
    const r = run([row('01:reload'), ...ult, fire, ...Array(13).fill(basic)]).axisResult;
    expect(r.rows.filter(x => x.blocked)).toHaveLength(grade ? 7 : 1);
    expect(r.rows.find(x => x.note?.includes('第七段')) !== undefined).toBe(grade > 0);
    expect(r.rows.at(-1)?.damage).toBe(0);
  }
});

it('夏儿星鸣末段后加攻，勇毅消耗一次，不因投枪分组或目标数重复恢复', () => {
  const { run, group, row } = setup('109002', 4);
  const ult=run(group('13:0')).axisResult.rows;
  const levels=ult.map(r=>r.parts!.flatMap(p=>Array(p.result.component.hits).fill(p.snapshot.panel[59]??0)));
  const base=levels[0][0];
  expect(levels).toEqual([Array(4).fill(base),[base],[base,...Array(5).fill(base+1000)]]);
  const echo = group('12:0'), spear = group('01:3');
  expect(spear.map(r => r.component.nativeElementId)).toEqual([109002136, 109002339, 109002377]);
  expect(run([echo[0]]).axisResult.final!.panel['1001'] ?? 0).toBe(0);
  const result = run([...echo, ...spear, ...spear]);
  expect(result.axisResult.rows[echo.length].snapshot!.panel['1001']).toBe(2000);
  expect(result.axisResult.rows.filter(r => r.skipped)).toHaveLength(3);
  expect(result.energy.knownRecovery).toBe(3);
  expect(run([row('12:1'), ...spear]).axisResult.rows[1].skipped).toBeTruthy();
});

it('涂山小玉完整重击保留编辑行，按第十三击结缘，增益落在最后的直接攻击而非风弹',()=>{
  const {run,group}=setup('101010',1),heavy=group('01:2');
  const rows=run([...heavy,...heavy]).axisResult.rows;
  expect(rows[2].parts?.map(p=>[p.result.component.hits,p.snapshot.panel[1229]??0])).toEqual([[4,0],[1,2500]]);
  expect(rows[3].snapshot!.panel[1229]??0).toBe(0);
});

it('涂山小玉极限反击按击累计缘结值，跨越阈值后才强化，不让强化重击自给前置', () => {
  const { run, group } = setup('101010', 1);
  const counter = group('21:1')[0], enhanced = group('01:3');
  expect(run([counter, ...enhanced]).axisResult.rows.at(-1)?.blocked).toBeTruthy();
  const r = run([counter, counter, counter, counter, ...enhanced]).axisResult;
  expect(r.rows[3].parts?.map(p => p.result.component.hits)).toEqual([1, 7]);
  expect(r.rows[3].parts?.map(p => p.snapshot.panel['1229'] ?? 0)).toEqual([0, 2500]);
  expect(r.rows.at(-1)?.skipped).toBeUndefined();
  expect(r.final!.panel['21']).toBe(2000);
  expect(run([...group('13:0'), ...enhanced]).axisResult.valid).toBe(true);
});

it('结缘前后两套普攻分开，六组归到三次施放；普通重击的两套接触窗不累加', () => {
  for (let level = 1; level <= 12; level++) {
    const s = compileSkills('101010', heroes['101010'], { '10101001': level }, bundle, 0)[0];
    const parts = s.damage.filter(d => d.block === '10101001:1');
    expect(parts.map(d => d.hits)).toEqual([6, 3, 2, 2, 8, 5]);
    expect(parts.reduce((n, d) => n + d.hits * d.ratio, 0)).toBeCloseTo(s.damage.find(d => d.key === '10101001:1')!.ratio);
    expect(axisFacts(parts.map(component => ({ component }))).casts).toBe(3);
    const heavy = s.damage.filter(d => d.block === '10101001:2');
    expect(heavy.map(d => d.hits)).toEqual([5, 2]);
    expect(Math.abs(heavy.reduce((sum,d) => sum + d.ratio*d.hits,0) - s.damage.find(d => d.key === '10101001:2')!.ratio)).toBeLessThanOrEqual(0.501);
    const wind = compileSkills('108001', heroes['108001'], { '10800113': level }, bundle, 0).find(s => s.id === '10800113')!;
    expect(wind.damage.filter(d => d.block === '10800113:1').map(d => d.hits)).toEqual([8]);
    expect(wind.legacyDamage?.some(d => d.nativeElementId === 108001266)).toBe(true);
  }
  const { group, run } = setup('101010');
  const normal = group('01:0'), enhanced = group('01:1');
  expect(axisFacts(normal).casts).toBe(5);
  const result = run([...enhanced, ...normal, ...group('13:0'), ...enhanced, ...normal]).axisResult;
  expect(result.rows.filter(r => r.blocked)).toHaveLength(12);
  expect(result.gained).toEqual({ 风: 1 });
});

it('完整招架和特殊重击按全中估算缘结值，只在达到阈值时产风，不中断本次普通重击剩余段', () => {
  const { group, run, row } = setup('101010');
  const parry = group('21:2'), heavy = group('01:2');
  expect(parry.map(r => r.component.nativeElementId)).toEqual([101010176, 101010175]);
  const result = run([...parry, ...group('12:0'), row('01:4'), ...heavy, ...heavy, ...group('01:3')]).axisResult;
  expect(result.rows[5].signal).toEqual({ kind: 'bond', afterHit: 4 });
  expect(result.rows.filter(r => r.blocked)).toHaveLength(2);
  expect(result.rows[6].damage).toBeGreaterThan(0);
  expect(result.production).toEqual({ 风: 2 });
  expect(run([parry[1], row('01:4')]).axisResult.rows[1].blocked).toBeTruthy();
});

it('特殊重击六定弦先付后返，单枚不返，不借同一行的手填产出，不重复付款', () => {
  const { group, row } = setup('101010', 6);
  const mark = { ...row('01:mark:风'), produce: { 风: 1 } };
  const run = (wind: number, cost = 2) => mainLedger([...group('13:0'), row('01:5'), { ...mark, consume: { 风: cost } }, mark], { 风: wind }, '101010', 6);
  expect(run(0).gained).toEqual({ 光: 1 });
  expect(run(1).gained).toEqual({ 光: 1 });
  expect(run(2, 1).paid).toEqual({ 风: 1 });
  expect(run(2, 1).gained).toEqual({ 光: 1 });
  const result = run(2);
  expect(result.paid).toEqual({ 风: 2 });
  expect(result.gained).toEqual({ 风: 1, 光: 1 });
  expect(result.rows.at(-2)?.component.ratio).toBe(80);
  expect(result.rows.at(-1)?.blocked).toBeTruthy();
});
