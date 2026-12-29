import { it, expect } from 'vitest';
import { compileSkills, suggestedProduction } from '../../src/combat/axisCompiler';
import { axisFacts } from '../../src/combat/engine/axisFacts';
import { teamReplay } from '../../src/combat/replayTeam';
import { solveTeam } from '../../src/logic/teamSolve';
import { computeDamage, DEFAULT_TARGET } from '../../src/logic/damage';
import { evaluateAxis } from '../../src/logic/axis';
import { bundle, data, heroes } from './fixtures/data';
import { actionWitnesses } from '../../scripts/client/action-execution';

const id = '199008', hero = data.heroes.find(h => h.id === id)!;
function setup(grade: number, level = 12) {
  const skills = compileSkills(id, heroes[id], { '19900801': level }, bundle, grade);
  const get = (suffix: string) => {
    const skill = skills.find(s => s.id === id + suffix.slice(0, 2))!;
    const component = [...skill.damage, ...(skill.legacyDamage ?? [])].find(d => d.key === id + suffix)!;
    return { component, hits: 5, consume: {}, produce: suggestedProduction(skill, component, []) };
  };
  const run = (...keys: string[]) => teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, petMap: {},
    axis: keys.map(get), battle: {}, targetFor: () => DEFAULT_TARGET })([{ heroId: id, grade, level: 100, equipment: [], pet: null }]);
  return { get, run, skills };
}
const cast = '12:cast', follow = '12:seg:0', heavy = '01:seg:7', ult = '13:seg:1', field = '13:1';

it('枫糖自动与旧轴连击均取对应普攻命中前的攻击层数，不提前获得第二击增益',()=>{
  const {get,run}=setup(1);
  const panel={1:3000,7:5000,8:10000};
  const stats={...run(heavy).stats,axisSources:[{id:'1025',level:1,label:'暴击套装',text:''}],raw:panel,totals:panel,formulaBase:panel,preparedGear:undefined,combatAdjustments:undefined};
  for(const manual of [false,true]){
    const entries=[get(heavy),get('01:seg:0'),...(manual?[get('01:2')]:[])].map(row=>({...row,hits:1}));
    const r=evaluateAxis(entries,panel,100,()=>DEFAULT_TARGET,{},{},undefined,{stats});
    const combo=r.rows.at(-1)!;
    // 四击前暴击次数分别服从零到三次二项分布，每层真伤多0.9，前三层取整后分别多1、2、3。
    expect(combo.damage).toBe(90+91+91+92);
    expect(combo.parts!.slice(0,3).map(p=>[p.probability,p.snapshot.panel[1]])).toEqual([[1,3000],[.5,3000],[.5,3030]]);
    expect(combo.parts).toHaveLength(10);
  }
});

it('枫糖完整普攻四段，不拼接另一轨道；二定弦不是星携自由伤害', () => {
  for (let lv = 1; lv <= 12; lv++) {
    const { skills, get } = setup(2, lv);
    const basic = skills[0].damage.filter(d => d.block === '19900801:0');
    expect(basic.map(d => d.hits)).toEqual([2, 2, 6, 4, 2, 8, 1]);
    expect(axisFacts(basic.map(component => ({ component }))).casts).toBe(4);
    expect(skills.flatMap(s => s.damage).some(d => d.nativeElementId === 199008412)).toBe(false);
    expect(get(heavy).component.combo?.burst).toMatchObject({ hits: 4, ratio: 62.5, type: 'true', canCrit: false, element: '无' });
  }
});

it('星鸣第一段不计伤、不命中，第二段必须在连击期间先施放首段，只能跟进一次', () => {
  const { get, run } = setup(6);
  const first = run(cast);
  expect(first.axisResult.total).toBe(0);
  expect(first.axisResult.gained).toEqual({ 光: 1 });
  expect(axisFacts([get(cast)])).toMatchObject({ casts: 1, hits: 0 });
  expect(computeDamage(get(cast).component, { 1: 1000 }, 100).expected).toBe(0);
  expect(run(cast, heavy, follow).axisResult.rows.at(-1)?.blocked).toBeTruthy();
  expect(run(heavy, follow).axisResult.rows.at(-1)?.blocked).toBeTruthy();
  const r = run(heavy, cast, follow, follow).axisResult;
  expect(r.gained).toEqual({ 光: 2 });
  expect(r.rows.at(-1)?.blocked).toBeTruthy();
  expect(r.rows.filter(d => d.derived === '喵喵连击').map(d => d.component.hits)).toEqual([5, 7]);
  expect(r.rows.filter(d => d.derived === '连击爆炸')).toHaveLength(1);
  expect(r.final!.panel['1229']).toBe(1200);
  expect(r.final!.panel['1001']).toBe(500);
  expect(r.final!.panel['2001']-first.stats.totals[2001]).toBeCloseTo(first.stats.totals[1]*0.08);
  expect(r.final!.panel['59']).toBe(1200);
  expect(r.final!.panel['21']).toBe(500);
});

it('连击加攻只取枫糖自身常驻攻击，星鸣不延长二定弦，星决末击后重新取样',()=>{
  const {get}=setup(2);
  const team=[{heroId:id,level:100,grade:2,pet:null,equipment:[]}];
  const axis=[get(heavy),{...get(cast),delayMs:20000},{...get('01:seg:0'),delayMs:4000},get(ult),get('13:seg:2'),get(field)];
  const result=teamReplay({data,hero,heroSkills:heroes,mainIndex:0,petMap:{},axis,battle:{},targetFor:()=>DEFAULT_TARGET})(team);
  const first=result.axisResult.rows.filter(r=>!r.derived);
  const fixed=(i:number)=>first[i].snapshot!.panel[2001]-result.stats.totals[2001];
  const bonus=result.stats.totals[1]*.08;
  expect(fixed(0)).toBeCloseTo(bonus);
  expect(fixed(2)).toBe(0);
  expect(fixed(4)).toBe(0);
  expect(fixed(5)).toBeCloseTo(bonus);
  expect(first[5].snapshot!.panel[1001]).toBe(500);
});

it('二定弦主控批量试穿按候选各自的常驻攻击取快照，队友增攻不参与换算',async()=>{
  const {get}=setup(2);
  const axis=[get(heavy),get(cast),get(follow)];
  const input={data:{...data,heroes:[hero,...data.heroes.filter(h=>['107002','112002'].includes(h.id))],
    equipment:data.equipment.filter(e=>['1469311','1469611'].includes(e.id))},hero,heroSkills:heroes,mainIndex:0,petMap:{},axis,battle:{},targetFor:()=>DEFAULT_TARGET};
  const out=await solveTeam({...input,level:100,grade:2,target:DEFAULT_TARGET,component:axis[0].component,
    onlyMatched:false,backend:'cpu',passes:1,beamWidth:1});
  const play=teamReplay(input),values=new Set<number>();
  for(const row of out.solutions) {
    const r=play(row.team);
    const bonus=r.axisResult.final!.panel[2001]-r.stats.totals[2001];
    expect(bonus).toBeCloseTo(r.stats.formulaBase![1]*.08);
    expect(r.stats.totals[1]).toBeGreaterThan(r.stats.formulaBase![1]);
    expect(r.score).toBe(row.score);
    values.add(bonus);
  }
  expect(values.size).toBeGreaterThan(1);
});

it('枫糖首次星决本体不能提前触发连击，末击后的法阵获得天赋和连击',()=>{
  const {run,skills}=setup(0);
  expect(run(ult,cast,follow).blockedRows.map(r=>r.line)).toEqual([3]);
  expect(run(ult,'13:seg:2',cast,follow).blockedRows).toEqual([]);
  const witness=actionWitnesses(id,0,skills);
  expect(witness.problems).toEqual([]);
  expect(witness.results.find(row=>row.key===id+follow)?.before).toEqual([id+ult,id+'13:seg:2',id+cast]);
  const result=run(ult,'13:seg:2',field).axisResult;
  expect(result.rows.filter(r=>r.derived==='喵喵连击').map(r=>r.component.hits)).toEqual([10]);
  expect(result.rows[0].snapshot!.panel['59']??0).toBe(0);
  expect(result.final!.panel['59']).toBe(600);
  expect(result.final!.panel['55']).toBe(600);
});

it('计时轴持续在法阵内按第9.5秒末次检查续期，19.5秒整失效，连击仍为十秒',()=>{
  const {get}=setup(0);
  const axis=[ult,'13:seg:2','01:seg:0','01:seg:0','01:seg:0'].map((k,i)=>({...get(k),delayMs:[0,0,10000,9499,1][i]}));
  const r=teamReplay({data,hero,heroSkills:heroes,mainIndex:0,petMap:{},axis,battle:{},targetFor:()=>DEFAULT_TARGET})([{heroId:id,grade:0,level:100,equipment:[],pet:null}]).axisResult;
  expect(r.rows.filter(t=>t.component.key==='19900801:seg:0').map(t=>t.snapshot?.bonuses.some(b=>b.sourceId==='19900813'))).toEqual([true,true,false]);
  expect(r.rows.some(t=>t.derived==='喵喵连击')).toBe(false);
});

it('法阵保留十跳，旧真伤键与自动派生不叠加，不借用后续状态或预付冷却', () => {
  const { run } = setup(2);
  const automatic = run(heavy, ult, '13:seg:2', field).axisResult;
  const manual = run(heavy, '01:2', '22:seg:3', ult, '13:seg:2', field).axisResult;
  expect(manual.total).toBe(automatic.total);
  expect(manual.valid).toBe(true);
  expect(automatic.rows.filter(d => d.derived === '喵喵连击').map(d => d.component.hits)).toEqual([5, 6, 1, 10]);
  expect(automatic.rows.at(-1)?.component.ratio).toBe(3);
  expect(automatic.rows.filter(d => d.derived === '连击爆炸')).toHaveLength(1);
  expect(run(field, '01:2', '22:seg:3').axisResult.total).toBe(0);
  expect(run(ult, field, field).axisResult.rows.at(-1)?.blocked).toBeTruthy();
  expect(setup(0).run(heavy).axisResult.rows.at(-1)?.component.ratio).toBe(2);
});
