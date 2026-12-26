import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { bindContactFrames } from '../../src/combat/formulas/contacts';
import { buildCastPlans, paymentVariants } from '../../src/rotation/casts';
import { createRotationRunner, simulateRotation } from '../../src/rotation/engine';
import { contactSchedule } from '../../src/rotation/contacts';
import { assembleAxis, indexCastParts, solutionToAxis } from '../../src/rotation/replay';
import { solveRotation } from '../../src/rotation/solve';
import type { RotationData, RotationSegment } from '../../src/rotation/types';
import { bundle, heroes, read } from '../combat/fixtures/data';

const data:RotationData=read('rotation');
const panel={1:1000,3:500,5:10000,7:0,8:15000,229:100,230:10};
const target={id:'one',name:'目标',category:'普通',elements:['无'],level:100,defense:0,hp:1e8,maxHp:1e8,
  resistance:0,elementResistance:0,canBreak:false,toughness:0,toughnessMax:0,broken:false,brokenUntil:0,enraged:false};
function setup(id:string,grade=0) {
  const hero=heroes[id], skills=compileSkills(id,hero,{},bundle,grade);
  const meta=new Map(skills.flatMap(s=>s.damage.map(d=>{
    const ms=Math.round((data.skills[d.nativeSkillId??s.id]?.seconds??1)*1000);
    return [d.key,{actor:0,ownerName:hero.name,source:'hero' as const,skillId:s.id,skillTitle:s.title,panel,heroLevel:100,
      selfMods:{},durationMs:ms,chainMs:ms,energyCost:0,energyPool:'hero' as const,cooldownMs:0}] as const;
  })));
  const plans=buildCastPlans(0,skills,key=>meta.get(key),()=>({}));
  const cast=paymentVariants(plans.find(p=>p.kind==='星鸣技')!)[0];
  const input={actors:[{index:0,name:hero.name,heroId:id,grade,level:100,panel,selfMods:{},energyInitial:0}],segments:[cast],data,effects:[],
    waves:[{id:'one',name:'一',gapMs:0,enemies:[target]}]};
  return {input,cast,skills,plans,meta};
}

it('星临者星鸣按真实奇偶帧交错，致命一击截停，手填、搜索与复算使用同一时钟',async()=>{
  const {cast,input,skills,plans,meta}=setup('199001',1);
  const runner=createRotationRunner(input);
  runner.step(cast);
  expect(runner.timeMs).toBe(3167);
  const result=runner.clone().finish();
  expect(result.rows.map(r=>r.timeMs)).toEqual([267,367,467,567,667,767,867,967,1067]);
  expect(result.rows.map(r=>r.calculations![0].result.component.nativeElementId)).toEqual([
    199001013,199001218,199001013,199001218,199001013,199001218,199001013,199001218,199001013]);
  expect(result.rows.at(-1)!.energy[0].hero).toBeCloseTo(9.4);
  const hp=result.rows[0].damage+1;
  const waves=[{...input.waves[0],enemies:[{...target,hp,maxHp:hp}]}];
  const solve=await solveRotation({...input,waves,auto:true,actions:[cast],segments:[],maxMs:400});
  expect(solve.solutions[0]).toMatchObject({killTimeMs:367,totalDamage:hp,killed:true,order:[cast.id]});
  const {segments}=assembleAxis(solutionToAxis(solve.solutions[0],'test'),skills,meta,indexCastParts(plans));
  const replay=simulateRotation({...input,waves,segments});
  expect(replay.rows).toHaveLength(2);
  expect(replay.killTimeMs).toBe(367);
  expect(replay.totalDamage).toBe(hp);
  const gap=simulateRotation({...input,waves:[{...waves[0],gapMs:4000},input.waves[0]],segments:[cast,cast]});
  expect(gap.rows[2].timeMs).toBe(367+4000+267);
  expect(gap.rows[2].calculations![0].wave).toBe(1);
});

it('阿比第五击后限时增益到期，第九击才回复额外能量，行间手填延迟优先',()=>{
  const {input,cast}=setup('107003');
  const base=simulateRotation(input);
  expect(base.rows.map(r=>r.timeMs)).toEqual([350,583,733,917,1050,1567,1633,1717,1800]);
  expect(base.rows.map(r=>r.hitTotal??1)).toEqual([5,5,5,5,5,1,3,3,3]);
  expect(base.rows[8].energy[0].hero-base.rows[7].energy[0].hero).toBeCloseTo(5);
  const result=simulateRotation({...input,effects:[{id:'window',name:'增伤',scope:'team',kind:'damage',value:100,stacks:1,durationMs:1567}]});
  expect(result.rows.map((r,i)=>r.damage>base.rows[i].damage)).toEqual([true,true,true,true,true,false,false,false,false]);
  const parts=cast.parts!.map((p,i)=>i===1?{...p,delayMs:500}:p);
  expect(simulateRotation({...input,segments:[{...cast,parts}]}).rows.map(r=>r.timeMs)).toEqual([...Array(5).fill(5133),...Array(4).fill(5633)]);
});

it('火灵仔三道判定采用23、27、31帧，命中数被条件改变后保留估算',()=>{
  const {input,cast}=setup('107003');
  const component={...cast.component,nativeSkillId:'50000502',nativeElementId:500005067,hits:3,category:'奇波特技'};
  bindContactFrames(component);
  const part:RotationSegment={...cast,parts:undefined,source:'pet',component,skillId:'50000502',kind:'特技',durationMs:1667,chainMs:1667};
  const simulation=simulateRotation({...input,segments:[part]});
  expect(simulation.rows.map(r=>r.timeMs)).toEqual([383,450,517]);
  expect(simulation.killTimeMs).toBe(1667);
  expect(contactSchedule([{part:{...part,component:{...component,hits:4}}}],data.skills,1667)).toBeUndefined();
});
