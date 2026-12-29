import { expect, it } from 'vitest';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { axisFacts, mainLedger } from '../../src/combat/engine/axisFacts';
import { compileTimeline, timelineCache } from '../../src/combat/engine/timeline';
import { computeStats } from '../../src/logic/stats';
import { bundle, data, heroes } from './fixtures/data';

it('用本地普攻第五段交错判定验证暴击叠层，连击复用父击，反序或手填产印不跨行', () => {
  const hero = data.heroes.find(h => h.id === '102001')!;
  const axis = compileSkills(hero.id, heroes[hero.id], {}, bundle, 0).flatMap(s => s.damage)
    .filter(d => d.nativeSkillId === '10200105' ).map(component => ({ component, consume: {}, produce: {} }));
  expect(axis.map(row=>row.component.hitFrames)).toEqual([[20,28,32,36],[24]]);
  const stats = computeStats(data, hero, { level: 100, grade: 0, favorability: 1, equipment: [] });
  stats.totals['7'] = 10000;
  stats.axisSources.push({ id: '1901050', label: '暴击叠层', level: 5, text: '' });
  const run = timelineCache();
  const plan = mainLedger(axis, {}, hero.id, 0, undefined, undefined, { member: 1, grade: 1 });
  const result = run(plan, stats, {});
  const levels = result.rows.map(group => group.flatMap(p => Array(p.component.hits).fill(p.snapshot.bonuses.find(b => b.sourceId === '1901050')?.stacks ?? 0)));
  expect(levels).toEqual([[0, 2, 3, 3], [0, 2, 3, 3], [1], [1]]);
  expect(run(plan, stats, {}).rows).toEqual(result.rows);
  for (const rows of [[...axis].reverse(), [axis[0]], [{ ...axis[0], produce: { 风: 1 } }, axis[1]]]) {
    expect(run(mainLedger(rows, {}, hero.id, 0), stats, {}).interleaved).toBeUndefined();
  }
  expect(axis.map(e => e.component.hits)).toEqual([4, 1]);
});

it('四对跨属性攻击按实际元素触发，佩佩首击后获得地印，手填收支仍保留原行',()=>{
  for(const [id,first,second,expected] of [
    ['109001',109001280,109001134,'风雷风雷风雷风雷风'],['109001',109001313,109001285,'雷风雷风雷'],
    ['101008',101008027,101008041,'地光地光地地光'],['101008',101008125,101008117,'光地光地光'],
  ] as const){
    const all=compileSkills(id,heroes[id],{},bundle,0).flatMap(s=>s.damage.filter(d=>!d.reference));
    const prefix=first===101008125?[all.find(d=>d.nativeElementId===101008027)!,...all.filter(d=>d.balanceStage&&d.balanceStage<4)]:[];
    const entries=[...prefix,...all.filter(d=>d.nativeElementId===first||d.nativeElementId===second)]
      .map(component=>({component,consume:{},produce:component.nativeElementId===101008027?{地:1}:{}}));
    const run=(manual:boolean)=>{
      const seen:string[]=[];
      const plan=mainLedger(entries.map(e=>manual&&e.component.nativeElementId===second?{...e,produce:{水:1}}:e),{},id,0);
      const track=compileTimeline(plan,{bonuses:[],triggers:[{id:'each',on:{kind:'hit'},actions:[]},{id:'gain',on:{kind:'gain'},actions:[]}]},
        {trace:({event})=>seen.push(event.kind==='hit'?event.element!:'+')});
      return {seen:seen.join(''),track};
    };
    const {seen,track}=run(false);
    expect(seen.endsWith(first===101008027?'地+光地光地地光':expected),`${first}: ${seen}`).toBe(true);
    expect(track.interleaved?.size).toBe(2);
    expect(run(true).track.interleaved).toBeUndefined();
  }
});

it('星临者普通重击的三组暴击快照按16、33、39帧分回旧行，继承连击不重复推进',()=>{
  const id='199001',hero=data.heroes.find(h=>h.id===id)!;
  const axis=compileSkills(id,heroes[id],{},bundle,0).flatMap(s=>s.damage).filter(d=>!d.reference&&d.block==='19900101:1')
    .map(component=>({component,consume:{},produce:{}}));
  const stats=computeStats(data,hero,{level:100,grade:0,favorability:1,equipment:[]});
  stats.totals[7]=10000;
  stats.axisSources.push({id:'1901050',label:'暴击叠层',level:5,text:''});
  const r=timelineCache()(mainLedger(axis,{},id,0,undefined,undefined,{member:1,grade:1}),stats,{});
  expect(r.rows.map(g=>g[0].snapshot.bonuses.find(b=>b.sourceId==='1901050')?.stacks??0)).toEqual([2,2,0,0,1,1]);
});

it('同级倍率分组保留旧键、原始自定义顺序和单次施放，仅逐击匹配才使用帧窗', () => {
  for (const [id, part, order] of [
    ['10100821', 1, [[2, 101008160, 1], [3, 101008163, 2]]],
    ['10700321', 1, [[2, 107003200, 3], [3, 107003259, 1]]],
    ['10800112', 0, [[1, 108001062, 4], [0, 108001026, 1], [2, 108001178, 4]]],
    ['11200121', 2, [[6, 112001234, 4], [7, 112001236, 1], [9, 112001237, 1], [8, 112001239, 2]]],
  ] as const) for (let level = 1; level <= 12; level++) {
    const hero = id.slice(0, 6);
    const skills = compileSkills(hero, heroes[hero], { [id]: level }, bundle, 0);
    const damage = skills.find(s => s.id === id)!.damage, block = `${id}:${part}`;
    const rows = damage.filter(d => d.block === block);
    expect(rows.map(d => [Number(d.key.split(':').at(-1)), d.nativeElementId, d.hits])).toEqual(order);
    if (id==='10800112') expect(rows.map(d=>d.hitFrames)).toEqual([[19,23,27,31],[52],[57,62,67,72]]);
    expect(rows.every(d => d.hitFrames ? d.hitEvidence==='windows' && d.hitFrames.length===d.hits : d.hitEvidence==='ratio')).toBe(true);
    expect(axisFacts(rows.map(component => ({ component }))).casts).toBe(1);
    expect(Math.abs(rows.reduce((v, r) => v + r.ratio * r.hits, 0) - damage.find(d => d.key === block)!.ratio)).toBeLessThanOrEqual(0.501);
    const legacy = [...order].sort(([a], [b]) => a - b);
    const old = legacy.map(([i]) => ({ id: String(i), componentKey: `${id}:seg:${i}`, groupId: null, hits: 1, produce: {}, consume: {} }));
    const { axisEntries, unresolvedAxis } = resolveAxis(old, skills);
    expect(unresolvedAxis).toEqual([]);
    expect(axisEntries.map(e => e.component.nativeElementId)).toEqual(legacy.map(([, el]) => el));
  }
});
