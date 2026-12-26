import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { bindContactFrames } from '../../src/combat/formulas/contacts';
import { buildCastPlans, paymentVariants } from '../../src/rotation/casts';
import { createRotationRunner, simulateRotation } from '../../src/rotation/engine';
import { componentDuration, contactSchedule } from '../../src/rotation/contacts';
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
    const timing=data.skills[d.nativeSkillId??s.id];
    const ms=timing ? componentDuration(d,timing) : 1000;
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

it('红宝石四秒检查强化普攻起手，后摇不占用前置窗口，单发弹药不能连用',()=>{
  const {plans,input}=setup('103002');
  const get=(key:string)=>paymentVariants(plans.find(p=>p.segment.component.key===key)!)[0];
  const reload=get('10300201:reload'),first=get('10300201:burst:1'),second=get('10300201:burst:2');
  const run=(delayMs:number)=>simulateRotation({...input,segments:[reload,{...first,delayMs},second]}).rows;
  expect(run(3999).slice(1,4).every(r=>r.damage>0)).toBe(true);
  expect(run(3999).at(-1)?.skipped).toContain('弹药');
  expect(run(4000)[1].skipped).toContain('4秒');
});

it('末音追击后可只接第四段，按第53帧支付，璀璨第10帧起算，不能借第五段的雷',()=>{
  const {plans,input,cast,skills,meta}=setup('109001');
  const chase=paymentVariants(plans.find(p=>p.kind==='追击'&&p.skillId==='10900112')!)[0];
  const [full,fourth,paid]=paymentVariants(plans.find(p=>p.kind==='普攻')!);
  const give={...cast,parts:cast.parts!.map((p,i)=>i?p:{...p,produce:{雷:1}})};
  const run=(segments:RotationSegment[])=>simulateRotation({...input,segments,strict:true});
  expect(run([give,fourth]).completed).toBe(false);
  expect(run([cast,chase,paid]).completed).toBe(false);
  expect(run([cast,chase,full]).rows.at(-1)?.marks.雷).toBe(1);
  const sequence=[give,chase,paid];
  const result=run(sequence);
  const from=cast.durationMs+3833;
  expect(result.rows.slice(-8).map(r=>r.timeMs-from)).toEqual([117,183,250,483,750,817,883,883]);
  expect(result.rows.at(-1)).toMatchObject({type:'overload',marksBefore:{雷:1}});
  expect(result.killTimeMs).toBe(from+4167);
  const axis=solutionToAxis({segments:sequence},'fourth');
  const restored=assembleAxis(JSON.parse(JSON.stringify(axis)),skills,meta,indexCastParts(plans));
  expect(run(restored.segments)).toMatchObject({completed:true,killTimeMs:result.killTimeMs,totalDamage:result.totalDamage});
  const limit=8000+167-3833-883;
  expect(run([give,chase,{...paid,delayMs:limit-1}]).completed).toBe(true);
  expect(run([give,chase,{...paid,delayMs:limit}]).completed).toBe(false);
});

it('佩佩星鸣从第0帧聚气，星决从第193帧聚气，第四段只校验起手',()=>{
  const {input,cast,plans}=setup('101008');
  const ult=paymentVariants(plans.find(p=>p.kind==='星决技')!)[0];
  const stages=plans.filter(p=>p.segment.component.balanceStage).map(p=>paymentVariants(p)[0]);
  const run=(first:RotationSegment)=>simulateRotation({...input,segments:[first,...stages],strict:true});
  expect(run(cast).invalidReason).toContain('聚气');
  expect(run(ult)).toMatchObject({completed:true,killTimeMs:5500+4050+2883+5283+5417});
});

it('勇气之灵第180帧生成，本体192帧付款，降临195帧产冰，搜索能在后摇内击杀',async()=>{
  const {plans,input}=setup('108002');
  const variants=paymentVariants(plans.find(p=>p.kind==='星决技')!);
  const [ult]=variants;
  const result=simulateRotation({...input,segments:[ult]});
  expect(result.rows.slice(0,3).map(r=>r.timeMs)).toEqual([3200,3250,9067]);
  expect(result.rows[1].marks.冰).toBe(1);
  const paid=variants.find(p=>p.parts?.some(s=>s.consume.冰))!;
  expect(simulateRotation({...input,strict:true,segments:[paid]}).completed).toBe(false);
  const hp=result.rows[0].damage+1;
  const waves=[{...input.waves[0],enemies:[{...target,hp,maxHp:hp}]}];
  const solve=await solveRotation({...input,waves,auto:true,actions:[ult],segments:[],maxMs:3300});
  expect(solve.solutions[0]).toMatchObject({killTimeMs:3250,killed:true,order:[ult.id]});
});

it('米蒂第0帧启动回能，艾妮丝第128帧立即回能；全队按实际经过时间只收十次',()=>{
  for(const id of ['108003','112002']) {
    const {input,cast,plans}=setup(id);
    const skill=id==='108003'?cast:paymentVariants(plans.find(p=>p.kind==='星决技')!)[0];
    const actors=[...input.actors,{...input.actors[0],heroId:'101008',index:1}];
    const wait=(delayMs:number):RotationSegment=>({...cast,actor:-1,source:'idle',delayMs});
    const left=id==='108003'?550:16;
    const r=simulateRotation({...input,actors,segments:[skill,wait(left-1),wait(1),wait(25000)]});
    expect(r.rows[0].energy[1].hero).toBe(id==='108003'?0:1);
    expect(r.rows.slice(-3).map(row=>row.energy[1].hero)).toEqual(id==='108003'?[2,3,10]:[1,2,10]);
  }
});

it('仅双血条灵蝶用闹脾气轨道，跨线后一击才减伤、限削韧并关闭合击，15秒边界复原',()=>{
  const {input,cast}=setup('107003');
  const {panel}=input.actors[0];
  const hit=(durationMs:number,weak=1):RotationSegment=>({...cast,skillId:'test',kind:'普攻',parts:undefined,durationMs,chainMs:durationMs,
    panel:{...panel,229:0,230:100},component:{...cast.component,hits:1,ratio:100,canCrit:false,nativeSkillId:undefined,nativeElementId:weak}});
  const simulation={...input,data:{...data,weakBreak:{1:10000,2:1000000}},actors:[{...input.actors[0],panel:{...panel,229:0,230:100}}],
    segments:[hit(100),hit(500),hit(14499,2),hit(1)]};
  expect(data.enemyPhases!['400101'].rageStages.some(s=>s.rage)).toBe(false);
  for (const id of ['400065','400078','400121']) {
    const boss={...target,enemyId:id,hp:6000,maxHp:10000,toughness:800,toughnessMax:1000,canBreak:true};
    const waves=[{...input.waves[0],enemies:[boss]}];
    const result=simulateRotation({...simulation,waves});
    expect(result.rows.map(r=>r.damage)).toEqual([1000,200,200,1000]);
    expect(result.rows.map(r=>r.enemies[0].toughness)).toEqual([700,680,5,0]);
    expect(result.rows.map(r=>r.enemies[0].rageRemainingMs)).toEqual([15000,14500,1,undefined]);
    expect(result.rows.every(r=>!r.enemies[0].jointRemainingMs)).toBe(true);
    expect(result.rows[3].enemies[0].brokenRemainingMs).toBe(11000);
    expect(simulateRotation({...simulation,waves,collectRows:false}).totalDamage).toBe(result.totalDamage);
    const manual=simulateRotation({...simulation,waves,effects:[{id:'override',name:'手填',kind:'butterflyReduction',scope:'enemy',durationMs:501,value:75,stacks:1}]});
    expect(manual.rows[1].damage).toBe(250);
    expect(manual.rows[2].damage).toBe(1000);
  }
});

it('离场星携按第52帧召唤后立即启动估算，治疗六次，转交前后回能归实际主控',()=>{
  const {input,plans}=setup('108002',4);
  const carry=paymentVariants(plans.find(p=>p.skillId==='10800222' && p.kind==='星携技')!)[0];
  const owner={...input.actors[0],carries:[{phase:'leave' as const,segment:carry}]};
  const ally={...owner,index:1,heroId:'107003',carries:[]};
  const hit={...carry,parts:undefined,kind:'普攻',actor:1,skillId:'test',durationMs:1,chainMs:1};
  const times=[1317,2949,2950,4950,7033,8950,10949,10950,14000];
  const segments=times.slice(1).map((ms,i)=>({...hit,delayMs:ms-times[i]-1}));
  const result=simulateRotation({...input,actors:[owner,ally],segments});
  expect(result.rows.map(r=>r.timeMs)).toEqual(times.map(ms=>ms+250));
  expect(result.rows.map(r=>r.energy[0].hero)).toEqual([6,6,7,8,9,10,10,11,11]);
  expect(result.rows.map(r=>r.energy[1].hero)).toEqual([0,0,5,10,15,20,20,25,25]);
});
