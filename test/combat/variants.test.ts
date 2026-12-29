import { expect, it } from 'vitest';
import { compileSkills, pinLevelKeys, resolveAxis } from '../../src/combat/axisCompiler';
import { axisFacts } from '../../src/combat/engine/axisFacts';
import { prepareAxis } from '../../src/logic/axis';
import { compileTimeline } from '../../src/combat/engine/timeline';
import { prepareSupportGear } from '../../src/combat/rules/supportGear';
import type { DamageComponent } from '../../src/logic/skills';
import { bundle, heroes } from './fixtures/data';

function compile(id: string, level = 12) {
  const hero = id.slice(0, 6);
  return compileSkills(hero, heroes[hero], { [id]: level }, bundle, 0).find(s => s.id === id)!;
}
const entry = (component: DamageComponent) => ({ component, consume: {}, produce: {} });

it('阿比、姬瑟贝露、米砂和涂山小玉各级按动作轨道核对，不能叠加两个并列形态', () => {
  for (let level = 1; level <= 12; level++) for (const [id, groups] of [
    ['19900101', { 0: [1, 1, 3, 2, 1, 1, 1, 1, 1, 1, 2, 1, 2, 2], 1: [1, 1, 1], 2: [5, 4] }],
    ['10800501', { 0: [2, 3, 2, 1, 1], 1: [4] }],
    ['19900301', { 'charge:1': [1, 3], 'charge:2': [1, 1, 3], 'charge:3': [1, 1, 3] }],
    ['10800101', { 0: [2, 2, 2, 4, 3, 4, 4, 3, 1], 1: [4, 1], 2: [6, 6, 3, 1] }], ['10900201', { 3: [1, 4, 1] }],
    ['11100101', { 0: [2, 5, 1, 1, 1, 3, 1, 4] }],
    ['10200101', { 0: [1, 2, 3, 1, 5, 1, 1, 4, 4, 1], 1: [2, 2] }],
    ['10200113', { 0: [4, 1, 7] }], ['10200122', { 0: [1, 1, 1], 1: [1, 4] }],
    ['10700313', { 0: [11, 1] }], ['11200113', { 0: [3, 3, 1, 1] }], ['10700201', { 0:[2,4,11,8,1], 1: [7] }], ['10700212',{0:[12,6]}],
    ['10700301', { 0: [1, 2, 4, 2, 2, 1, 1, 1], 1: [1, 3], 2: [1, 3] }],
    ['11200101', { 0: [1, 1, 1, 2, 1, 2, 1, 4, 1, 2, 1], 1: [2, 1, 2], 2: [2, 1, 2], 3: [3], 5: [3], 6:[1,2] }], ['10101001', { 3: [1, 4] }],
    ['10700321',{0:[1,3]}],['10700222',{1:[8,1]}],['10900121',{0:[3,1]}],
  ] as const) {
    const rows = compile(id, level).damage;
    for (const [suffix, hits] of Object.entries(groups)) {
      const key = `${id}:${suffix}`;
      const parent = rows.find(d => d.key === key)!;
      const parts = rows.filter(d => d.block === key);
      expect(parts.map(d => d.hits), `${key}@${level}`).toEqual(hits);
      expect(Math.abs(parts.reduce((n, d) => n + d.ratio * d.hits, 0) - parent.ratio)).toBeLessThanOrEqual(0.501);
    }
  }
});

it('同一段的多组交替命中共用施放，形态0以外的接触不叠加', () => {
  for (const [id, casts, hits] of [['10700301', 4, 14], ['11200101', 5, 17]] as const) {
    const basic = compile(id).damage.filter(d => d.block === `${id}:0`);
    expect(axisFacts(basic.map(entry))).toMatchObject({ castsByKind: { 普攻: casts }, hits });
    expect(basic.every(d => d.hitFrames ? d.hitEvidence==='windows' && d.hitFrames.length===d.hits : d.hitEvidence==='ratio')).toBe(true);
    if (id==='10700301') expect(basic[0].hitFrames).toEqual([9]);
    expect(basic.find(d => d.nativeElementId === (casts === 4 ? 107003132 : 112001000))?.hits).toBe(1);
  }
  const heavy = compile('11200101').damage.filter(d => d.block === '11200101:2');
  expect(heavy.map(d => d.nativeElementId)).toEqual([112001207, 112001263, 112001161]);
  expect(axisFacts(heavy.map(entry))).toMatchObject({ castsByKind: { 重击: 1 }, hits: 5 });
});

it('兰香子离场技小数不因正文取整而丢失，恢复后不挤占低等级旧反击键', () => {
  for (let level = 1; level <= 12; level++) {
    const rows = compile('10101422', level).damage;
    const leave = rows.find(d => d.key === '10101422:0')!;
    expect(leave.nativeElementId).toBe(101014097);
    expect(leave.ratio).toBeCloseTo(81 * (level + 9) / 10);
    const first = level >= 2 && level <= 5 ? 0 : 1;
    const axis = Array.from({ length: 4 }, (_, i) => ({ id: `r${i}`, hits: 2, groupId: 'g', delayMs: i * 20,
      componentKey: `10101422:seg:${first + i}`, consume: {}, produce: {} }));
    const current = [compile('10101422', level)];
    const old = resolveAxis(axis, current);
    expect(old.axisEntries.map(e => e.component.nativeElementId)).toEqual([101014055, 101014132, 101014091, 101014133]);
    expect(old.resolvedAxis.map(s => s.componentKey)).toEqual(axis.map(s => s.componentKey));
    const pinned = pinLevelKeys(axis, current);
    expect(pinned[0].componentKey).toBe('10101422:native:10101425:101014055');
    expect(pinned.every((s, i) => s.delayMs === i * 20 && s.groupId === 'g' && s.hits === 2)).toBe(true);
    for (const target of [1, 2, 5, 6, 12]) {
      const changed = resolveAxis(pinned, [compile('10101422', target)]);
      expect(changed.axisEntries.map(e => e.component.nativeElementId)).toEqual(old.axisEntries.map(e => e.component.nativeElementId));
      expect(changed.axisEntries.map(e => e.component.tag)).toEqual(['极限反击', '极限反击', '精准防御', '精准防御']);
    }
  }
});

it('法兰塔四段普攻与三次可选追击分开，每次追击只记一次扬翼触发', () => {
  for (let level = 1; level <= 12; level++) {
    const { damage } = compile('11100101', level);
    const basic = damage.filter(d => d.block === '11100101:0');
    expect(basic.map(d => d.hits)).toEqual([2, 5, 1, 1, 1, 3, 1, 4]);
    expect(axisFacts(basic.map(entry))).toMatchObject({ casts: 4, chase: 0 });
    const chase = damage.filter(d => d.tag === '追击' && !d.reference);
    expect(chase.map(d => d.hits)).toEqual([1, 4, 3, 1, 7, 1, 3]);
    expect(axisFacts(chase.map(entry))).toMatchObject({ chase: 3, casts: 3, hits: 20 });
  }
});

it('阿比第三型保留三段独立倍率与原末段键，不额外计入蓄力轨道', () => {
  const { damage } = compile('10700301');
  const rows = damage.filter(d => d.name.startsWith('重击第三型') && !d.reference);
  expect(damage.filter(d => d.name.startsWith('重击第三型') && d.reference).map(d => d.ratio)).toEqual([252, 378, 672]);
  expect(rows.map(d => d.ratio*d.hits)).toEqual([252, 378, 672]);
  expect(rows.map(d=>d.hits)).toEqual([10,6,4]);
  expect(rows[2].key).toBe('10700301:3');
  expect(axisFacts(rows.map(entry))).toMatchObject({ castsByKind: { 重击: 1 }, hits: 20 });
});

it('姬瑟贝露第二型固定付一枚，第三型可以逐枚付两枚，换元素后仍保持档位', () => {
  const { damage } = compile('11200101');
  const marks = damage.filter(d => d.mark);
  expect(marks.map(d => d.key)).toEqual(['11200101:mark:雷', '11200101:mark:暗', '11200101:cost:2:mark:雷', '11200101:cost:2:mark:暗']);
  const pay = (n: number) => {
    const rows = [damage.find(d => d.nativeSkillId === '11200102')!, ...damage.filter(d => d.block === '11200101:2'), marks[0],
      damage.find(d => d.nativeSkillId === '11200105')!, damage.find(d => d.key === '11200101:4')!, marks[2]];
    return prepareAxis(rows.map(component => component.mark ? { ...entry(component), consume: { 暗: 2 } } : entry(component)), { 暗: n })
      .rows.filter(r => r.component.mark);
  };
  expect(pay(3).map(r => r.component.hits)).toEqual([1, 2]);
  expect(pay(2)[1].component).toMatchObject({ hits: 1, ratio: 40, key: '11200101:cost:2:mark:暗' });
  expect(pay(1)[1].skipped).toBeTruthy();
  expect(compile('10101001').damage.filter(d => d.mark)).toHaveLength(1);
});

it('毕业搭配按实付逐枚叠残响，交接不重复计入主控奇波，第十五秒到期',()=>{
  const damage=compile('11200113').damage;
  const mark=damage.find(d=>d.mark&&d.element==='暗')!;
  const hit=entry(damage.find(d=>!d.mark&&d.type==='normal'&&!d.reference)!);
  const payment={skill:'50081601',element:'暗',count:1};
  const gear=prepareSupportGear({opening:{},steps:[],payments:[{member:1,skill:'11200113',element:'暗',count:2}],
    petPaid:payment,petRequests:[{member:0,main:true,...payment,payment}]},[],[]);
  expect(gear.residue).toBe(3);
  const plan=prepareAxis([hit,{...entry(mark),consume:{暗:2},delayMs:1000},{...hit,delayMs:13999},{...hit,delayMs:1},{...hit,delayMs:999},{...hit,delayMs:1}],{暗:2});
  const rows=compileTimeline(plan,{bonuses:[],triggers:[]},{},gear).rows;
  expect(rows.map(group=>group.map(p=>p.state.modifiers.find(m=>m.element==='无')?.stacks??0))).toEqual([[3],[3,4],[5],[2],[2],[0]]);
  for(const el of '无火风地木冰水雷光暗')expect(rows[2][0].state.modifiers.find(m=>m.element===el)?.value).toBe(2);
});

it('水共鸣按付款次数保留最近五份，每份的减防按本次实付枚数独立计算',()=>{
  const damage=compile('10700313').damage;
  const hit=entry(damage.find(d=>!d.mark&&d.type==='normal'&&!d.reference)!);
  const mark=damage.find(d=>d.mark&&d.element==='水')!;
  const gear=prepareSupportGear({opening:{},payments:[1,2,1,2,1].map(count=>({member:1,skill:'10700313',element:'水',count}))},[],[]);
  expect(gear.waterStacks).toBe(7);
  const plan=prepareAxis([hit,{...entry(mark),consume:{水:2},delayMs:1234},{...hit,delayMs:13765},{...hit,delayMs:1},{...hit,delayMs:1234}],{水:2});
  const rows=compileTimeline(plan,{bonuses:[],triggers:[]},{},gear).rows;
  expect(rows.map(group=>group[0].state.modifiers.find(m=>m.kind==='defenseReduction')?.value??0)).toEqual([3.5,3.5,4,1,0]);
});

it('并列轨道旧键只供定位，不能输出、获得印记或冒充施放；独立兼容动作不受影响', () => {
  const archived = Object.entries(heroes).flatMap(([id, h]) => compileSkills(id, h, {}, bundle, 0)
    .flatMap(s => s.legacyDamage ?? []));
  const variants = archived.filter(d => d.inactiveVariant);
  expect(variants.length).toBeGreaterThan(20);
  expect(archived.some(d => d.key === '10100301:1' && !d.inactiveVariant)).toBe(true);
  for (const component of variants) {
    const axis = [{ ...entry(component), produce: { 火: 2 } }];
    expect(axisFacts(axis)).toMatchObject({ casts: 0, hits: 0 });
    const result = prepareAxis(axis, {});
    expect(result.blockedRows, component.key).toHaveLength(1);
    expect(result.gained).toEqual({});
  }
});

it('旧轴合计键保留行号，但不能冒充施放、付款、产印、命中或开启后续派生', () => {
  for (const id of Object.keys(heroes)) {
    const skills = compileSkills(id, heroes[id], {}, bundle, 6);
    const refs = skills.flatMap(s => s.damage.filter(d => d.reference));
    if (!refs.length) continue;
    const saved = refs.map((d, i) => ({ id: `${i}`, componentKey: d.key, hits: 5, groupId: null, consume: { 地: 1 }, produce: { 风: 1 } }));
    const { axisEntries, unresolvedAxis } = resolveAxis(saved, skills);
    expect(unresolvedAxis).toEqual([]);
    expect(axisFacts(axisEntries), id).toMatchObject({ casts: 0, hits: 0 });
    const plan = prepareAxis(axisEntries, { 地: 5 }, { axisActor: { heroId: id, grade: 6 }, axisSources: [] });
    expect(plan.rows, id).toHaveLength(refs.length);
    expect(plan.blockedRows.map(r => r.line)).toEqual(refs.map((_, i) => i + 1));
    expect(plan.paid).toEqual({});
    expect(plan.gained).toEqual({});
    expect(plan.rows.every(r => !r.signal && r.blocked?.includes('仅作参考'))).toBe(true);
  }
});

it('旧轴仍能读取条件轨道，新建轴不重复列出相同终结段', () => {
  for (const [id, key, el] of [['10700313', 'seg:3', 107003424], ['11100101', 'seg:16', 111001250], ['11100113', 'seg:3', 111001334], ['11200101', 'seg:16', 112001304]] as const) {
    const skill = compile(id);
    expect(skill.damage.some(d => d.nativeElementId === el)).toBe(false);
    const old = { id: 'old', componentKey: `${id}:${key}`, groupId: null, consume: {}, produce: {}, hits: 1 };
    expect(resolveAxis([old], [skill]).axisEntries[0].component.nativeElementId).toBe(el);
  }
});
