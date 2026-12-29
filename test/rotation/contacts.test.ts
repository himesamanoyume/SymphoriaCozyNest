import { expect, it } from 'vitest';
import { startPulse, healingPulses, pulseGains, type ActorEnergy } from '../../src/rotation/energy';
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
  const hero=heroes[id]??read('hero-skills')[id], skills=compileSkills(id,hero,{},bundle,grade);
  const meta=new Map(skills.flatMap(s=>s.damage.map(d=>{
    const timing=data.skills[d.summonCast && s.id==='10101412'?s.id:d.nativeSkillId??s.id];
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

it('默认反序的四招反击和星临者三组重击按判定帧结算，旧轴保留各自原行和手填等待',()=>{
  for(const [hero,owner,frames,indices] of [
    ['101008','10100825',[10,13,16],[1,1,0]],
    ['107003','10700325',[22,27,32,37],[1,0,0,0]],
    ['107003','10700349',[28,33,38,43],[1,0,0,0]],
    ['111001','11100149',[15,20,25,30,35],[1,0,0,0,0]],
    ['199001','19900110',[16,33,39],[1,2,0]],
  ] as const){
    const {plans,input,meta,skills}=setup(hero);
    const plan=plans.find(p=>p.parts[0].component.nativeSkillId===owner)!;
    const axis=solutionToAxis({segments:[plan.segment]},'old');
    const {segments}=assembleAxis(axis,skills,meta,indexCastParts(plans));
    expect(segments).toHaveLength(1);
    const r=simulateRotation({...input,segments});
    expect(r.rows.map(t=>t.timeMs),owner).toEqual(frames.map(f=>Math.round(f*1000/60)));
    expect(r.rows.map(t=>t.segmentId)).toEqual(indices.map(i=>axis[i].id));
    expect(simulateRotation({...input,segments,maxMs:r.rows[0].timeMs}).rows).toHaveLength(1);
    for(const manual of [{delayMs:1},{produce:{水:1}},{consume:{水:1}}]){
      const parts=segments[0].parts!.map((p,i)=>({part:i===1?{...p,...manual}:p}));
      expect(contactSchedule(parts,data.skills,plan.durationMs)).toBeUndefined();
    }
  }
});

it('旧版星携和派生重击行序仍属一次施放，按所选播放器命中并保留旧行号',()=>{
  for(const [id,skill,keys,frames] of [
    ['112001','11200121',[0,1,2,3],[7,15,24,33,42,51,73,86,93,100]],
    ['101007','10100701',[8,12,15],[22,41,45,49,53]],
  ] as const) {
    const {skills,meta,input,plans}=setup(id);
    const saved=keys.map((k,i)=>({id:String(i),componentKey:`${skill}:seg:${k}`,hits:1,groupId:null,consume:{},produce:{}}));
    const restored=assembleAxis(saved,skills,meta,indexCastParts(plans));
    expect(restored.segments).toHaveLength(1);
    const [action]=restored.segments;
    expect(action.parts!.map(p=>p.id)).toEqual(saved.map(p=>p.id));
    expect(action.prerequisiteMissing).toBeUndefined();
    const segments=id==='101007'?[plans.find(p=>p.kind==='普攻')!.segment,action]:[action];
    const rows=simulateRotation({...input,segments}).rows.filter(r=>r.category===action.kind);
    expect(rows.map(r=>r.timeMs-r.startMs)).toEqual(frames.map(f=>Math.round(f*1000/60)));
  }
});

it('源千代旧星决顺序只扣一次费用，按默认播放器逐击回放，参考行不可执行',()=>{
  const {skills,plans,meta,input}=setup('104001');
  const index=indexCastParts(plans);
  const saved=[95,572,11,14].map((el,i)=>({id:String(i),componentKey:`10400113:0:hit:${el}`,hits:1,groupId:null,consume:{},produce:{}}));
  const old=assembleAxis(saved,skills,meta,index);
  expect(old.resolved.unresolvedAxis).toEqual([]);
  expect(old.segments).toHaveLength(1);
  expect(old.segments[0].parts?.map(p=>p.id)).toEqual(['0','1','2','3']);
  const actors=[{...input.actors[0],energyInitial:100,energyMax:100}];
  const actual=simulateRotation({...input,actors,segments:[{...old.segments[0],energyCost:60}]});
  const current=simulateRotation({...input,actors,segments:[{...plans.find(p=>p.kind==='星决技')!.segment,energyCost:60}]});
  for(const result of [actual,current]) {
    expect(result.rows.map(r=>r.timeMs)).toEqual([1667,1833,2017,2200,2400,3533,4667]);
    expect(result.rows.at(-1)!.energy[0].hero).toBeCloseTo(40);
    expect(result.rows.map(r=>r.calculations![0].result.component.nativeElementId)).toEqual([104001095,104001095,104001095,104001095,104001014,104001572,104001011]);
  }
  expect(actual.totalDamage).toBe(current.totalDamage);
  const bad=assembleAxis([{...saved[0],componentKey:'10400113:0'}],skills,meta,index);
  expect(bad.resolved.unresolvedAxis).toHaveLength(1);
  expect(bad.segments).toHaveLength(0);
});

it('涂山小玉特殊重击仅占一行，普通与强化分别按旧键结算，末击不再复用前段元素',()=>{
  const {input,plans}=setup('101010');
  const actors=[{...input.actors[0],energyInitial:100,energyMax:100}];
  for(const [start,key,count,body,last] of [['星鸣技','10101001:4',8,101010130,101010157],['星决技','10101001:5',12,101010155,101010156]] as const) {
    const before=plans.find(p=>p.kind===start)!.segment;
    const action=plans.find(p=>p.segment.component.key===key)!.segment;
    const result=simulateRotation({...input,actors,segments:[before,action]});
    const hits=result.rows.filter(r=>r.segmentId===action.parts![0].id && !r.skipped);
    expect(hits.map(r=>r.calculations![0].result.component.nativeElementId)).toEqual([...Array(count-1).fill(body),last]);
    expect(new Set(hits.map(r=>r.timeMs)).size).toBe(1);
  }
});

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

it('星鸣第二击对齐狂暴结束比整招推迟更快，搜索与逐毫秒穷举一致',async()=>{
  const {input,cast}=setup('199001',1);
  const profile={hpBars:[1,1],rageStages:[{id:'bar',trigger:'bar' as const,barIndex:1,name:'转场',description:'',temporaryReduction:true,
    rage:{skill:'test',durationMs:400,resistance:8000,breakFloor:50,breakRate:2000}}]};
  const damage=simulateRotation(input).rows;
  const hp=Math.round(damage[0].damage*0.2)+damage[1].damage-1;
  const waves=[{...input.waves[0],enemies:[{...target,enemyId:'boss',hp,maxHp:hp*2}]}];
  const sample={...input,waves,maxMs:500,data:{...data,enemyPhases:{boss:profile}}};
  const brute=Array.from({length:134},(_,delayMs)=>simulateRotation({...sample,segments:[{...cast,delayMs}]})).filter(r=>r.killed);
  expect(Math.min(...brute.map(r=>r.killTimeMs))).toBe(400);
  const best=(await solveRotation({...sample,auto:true,actions:[cast],segments:[]})).solutions[0];
  expect(best).toMatchObject({killed:true,killTimeMs:400,order:[`wait:33:${cast.id}`]});
});

it('阿比第五击后限时增益到期，第六击额外恢复一点，其他各半点，行间手填延迟优先',()=>{
  const {input,cast}=setup('107003');
  const base=simulateRotation(input);
  expect(base.rows.map(r=>r.timeMs)).toEqual([350,583,733,917,1050,1567,1633,1717,1800]);
  expect(base.rows.map(r=>r.hitTotal??1)).toEqual([5,5,5,5,5,1,3,3,3]);
  // 三组攻击各自首击还恢复0.46，不能把它并进同槽的五点额外恢复。
  expect(base.rows.map(r=>r.energy[0].hero)).toEqual([.96,1.46,1.96,2.46,2.96,4.42,5.38,5.88,6.38]);
  expect(simulateRotation({...input,maxMs:1566}).rows.at(-1)?.energy[0].hero).toBe(2.96);
  const result=simulateRotation({...input,effects:[{id:'window',name:'增伤',scope:'team',kind:'damage',value:100,stacks:1,durationMs:1567}]});
  expect(result.rows.map((r,i)=>r.damage>base.rows[i].damage)).toEqual([true,true,true,true,true,false,false,false,false]);
  const parts=cast.parts!.map((p,i)=>i===1?{...p,delayMs:500}:p);
  expect(simulateRotation({...input,segments:[{...cast,parts}]}).rows.map(r=>r.timeMs)).toEqual([...Array(5).fill(5133),...Array(4).fill(5633)]);
});

it('阿比、法兰塔的费用在各自消费包判定后结算，只执行一份同倍率本体',()=>{
  for (const [id,element,frame,normal,paid] of [['107003','水',227,107003150,107003424],['111001','风',212,111001333,111001334]] as const) {
    const {plans,input,cast}=setup(id);
    const give={...cast,parts:cast.parts!.map((p,i)=>i?p:{...p,produce:{[element]:2}})};
    const variants=paymentVariants(plans.find(p=>p.kind==='星决技')!);
    for(const pay of [false,true]) {
      const ult=variants.find(v=>pay?v.parts!.some(p=>p.component.mark&&p.component.element===element):!v.requirePayment)!;
      const rows=simulateRotation({...input,segments:[give,ult]}).rows.filter(r=>r.skillId===ult.skillId);
      const at=rows.filter(r=>r.timeMs-r.startMs===Math.round(frame*1000/60));
      expect(at.map(r=>r.calculations?.[0].result.component.nativeElementId),id).toEqual(pay?[paid,undefined]:[normal]);
      expect(at.at(-1)?.marks[element]??0).toBe(pay?0:2);
    }
  }
});

it('阿比一次付两枚、璐璐卡付一枚，水共鸣只从超限后的攻击开始减防',()=>{
  for(const [id,n] of [['107003',2],['108002',1]] as const){
    const {plans,input,cast}=setup(id);
    const give={...cast,parts:cast.parts!.map((p,i)=>({...p,produce:i?{}:{水:n}}))};
    const ult=paymentVariants(plans.find(p=>p.kind==='星决技')!).find(v=>v.parts!.some(p=>p.consume.水))!;
    const result=simulateRotation({...input,segments:[give,ult,cast],strict:true});
    expect(result.completed,result.invalidReason).toBe(true);
    const paid=result.rows.find(r=>r.type==='overload'&&r.element==='水')!;
    expect(paid.buffs.some(b=>b.id==='waterResonance')).toBe(false);
    expect(result.rows.find(r=>r.timeMs>paid.timeMs&&r.skillId===cast.skillId)?.buffs.find(b=>b.id==='waterResonance')).toMatchObject({stacks:n,value:n/2});
  }
});

it('姬瑟贝露两次消费按234、240帧分开，未付分支不套用引爆削韧',()=>{
  const {plans,input,cast}=setup('112001');
  const choices=paymentVariants(plans.find(p=>p.kind==='星决技')!);
  for(const n of [0,1,2]) {
    const give={...cast,parts:cast.parts!.map((p,i)=>i?p:{...p,produce:{雷:2}})};
    const ult=n?choices.find(v=>v.parts!.some(p=>p.consume.雷===n))!:choices[0];
    const rows=simulateRotation({...input,segments:[give,ult],strict:true}).rows.filter(r=>r.skillId==='11200113');
    expect(rows.filter(r=>r.type==='overload').map(r=>[r.timeMs-r.startMs,r.marks.雷])).toEqual([[3900,1],[4000,0]].slice(0,n));
    const body=rows.filter(r=>r.type==='normal');
    expect(body.map(r=>r.timeMs-r.startMs)).toEqual([2917,3033,3150,3900,4000,4100,4217,4317]);
    expect(body.slice(3,5).map(r=>r.calculations![0].result.component.nativeElementId)).toEqual([0,1].map(i=>i<n?112001261:112001265));
  }
});

it('行内时限只计已命中的前缀，未击杀也可回填，不能预收第227帧费用',async()=>{
  const {plans,input,skills,meta}=setup('107003');
  const ult=paymentVariants(plans.find(p=>p.kind==='星决技')!)[0];
  const maxMs=3633;
  const result=await solveRotation({...input,auto:true,actions:[ult],segments:[],maxMs});
  const best=result.solutions[0];
  expect(best).toMatchObject({order:[ult.id],killed:false,killTimeMs:maxMs});
  const {segments}=assembleAxis(solutionToAxis(best,'partial'),skills,meta,indexCastParts(plans));
  const replay=simulateRotation({...input,segments,maxMs});
  expect(replay.rows).toHaveLength(11);
  expect(replay.rows.at(-1)?.timeMs).toBe(3633);
  expect(replay.totalDamage).toBe(best.totalDamage);
  expect(replay.totalDamage).toBe(11*replay.rows[0].damage);
  expect(simulateRotation({...input,segments,maxMs:2516}).completed).toBe(false);
});

it('第三型满蓄一行可含不同倍率，缴费改对应击削韧，不复制整组',()=>{
  for(const [id,el,ms,variant] of [['107003','水',3450,107003423],['112001','雷',2183,112001270]] as const){
    const {plans,input}=setup(id);
    const basic=paymentVariants(plans.find(p=>p.kind==='普攻')!)[0];
    const give={...basic,parts:basic.parts!.map((p,i)=>i?p:{...p,produce:{[el]:2}})};
    const choices=plans.filter(p=>p.kind==='重击').flatMap(paymentVariants);
    const heavy=choices.find(a=>a.parts!.some(p=>p.consume[el]===2))!;
    const result=simulateRotation({...input,segments:[give,heavy],strict:true});
    expect(result.completed,result.invalidReason).toBe(true);
    const rows=result.rows.filter(r=>r.startMs>0);
    const normal=rows.filter(r=>r.type==='normal');
    expect(normal).toHaveLength(id==='107003'?20:13);
    expect(normal.filter(r=>r.calculations![0].result.component.nativeElementId===variant)).toHaveLength(id==='107003'?1:2);
    const costs=rows.filter(r=>r.type==='overload');
    expect(costs.map(r=>[r.timeMs-r.startMs,r.marks[el]])).toEqual(id==='107003'?[[ms,0]]:[[ms,1],[2300,0]]);
  }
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
  expect(run(3999).slice(1,4).map(r=>r.timeMs-r.startMs)).toEqual([283,350,433]);
  expect(run(3999).at(-1)?.skipped).toContain('弹药');
  expect(run(4000)[1].skipped).toContain('4秒');
});

it('完整普攻按子动作连续输入，末段保留完整时长，分享回放与首击击杀不借未来判定',()=>{
  for(const [id,hits,first,last,end] of [
    ['102001',23,6,169,426],['107003',14,9,124,290],['108001',25,11,214,430],['109001',32,12,251,500],
    ['111001',18,8,148,334],['112001',17,8,223,352],['199001',20,9,180,367],['199002',20,10,180,372],
    ['109002',23,5,231,439],['101008',14,11,186,399],['199003',18,11,198,347],['199008',25,12,155,266],
    ['108003',9,12,143,287],['112002',12,7,112,290],['103002',4,11,61,298],
    ['101003',14,13,222,319],['101014',17,12,142,337],['101010',27,12,205,372],['108002',14,16,137,202],['107001',6,12,110,309],
  ] as const){
    const {plans,input,skills,meta}=setup(id);
    const action=paymentVariants(plans.find(p=>p.kind==='普攻'&&p.segment.component.block!=='10101001:1')!)[0];
    const ms=(f:number)=>Math.round(f*1000/60);
    const run=(segments:RotationSegment[])=>simulateRotation({...input,segments,strict:true});
    const result=run([action]);
    expect([action.durationMs,result.rows.length,result.rows[0]?.timeMs,result.rows.at(-1)?.timeMs,result.killTimeMs],id)
      .toEqual([ms(end),hits,ms(first),ms(last),ms(end)]);
    const axis=solutionToAxis({segments:[action]},'chain');
    const restore=assembleAxis(axis,skills,meta,indexCastParts(plans));
    expect(run(restore.segments).rows.map(r=>[r.timeMs,r.damage])).toEqual(result.rows.map(r=>[r.timeMs,r.damage]));
    const kill=simulateRotation({...input,segments:[action],waves:[{...input.waves[0],enemies:[{...target,hp:1,maxHp:1}]}]});
    expect(kill.killTimeMs,id).toBe(ms(first));
    expect(kill.rows).toHaveLength(1);
    const delayed=action.parts!.map((part,i)=>i===1?{...part,delayMs:300}:part);
    expect(contactSchedule(delayed.map(part=>({part})),data.skills,action.durationMs)).toBeUndefined();
  }
});

it('直接产印逐次在同槽命中后到账，提前击杀和手填不会获得未来的默认合计',()=>{
  for(const [id,kind,element,frames] of [
    ['101003','星决技','火',[193,207,223]],['104001','星决技','暗',[100,110]],['101007','星决技','地',[157,171,240,261]],
    ['109002','星决技','光',[156]],['107003','星鸣技','水',[21,94]],['101003','星携技','火',[57]],['109002','普攻','水',[206]],
  ] as const){
    const {input,plans}=setup(id,6);
    const action=paymentVariants(plans.find(p=>p.kind===kind)!)[0];
    const gain=(a:RotationSegment,hp=1e8)=>simulateRotation({...input,segments:[a],waves:[{...input.waves[0],enemies:[{...target,hp,maxHp:hp}]}]}).rows
      .filter(r=>(r.marks[element]??0)>(r.marksBefore?.[element]??0)).map(r=>[r.timeMs,r.marks[element]]);
    expect(gain(action),id+kind).toEqual(frames.map((f,i)=>[Math.round(f*1000/60),i+1]));
    expect(gain(action,1),id).toHaveLength(['104001','101007','107003'].includes(id)?1:0);
    if(kind==='普攻')expect(gain({...action,parts:action.parts!.map((p,i,all)=>i===all.length-1?{...p,produce:{水:2}}:p)})).toEqual([[3517,2]]);
  }
});

it('夏儿投枪按54帧库存和技能强化期限选档，连击后从偏移8进入普五，分享保留前置',()=>{
  for(const grade of [0,1]){
    const {input,plans,skills,meta,cast}=setup('109002',grade);
    const echo={...cast,parts:cast.parts!.map((p,i)=>i?p:{...p,produce:{水:2}})};
    const spear=paymentVariants(plans.find(p=>p.segment.component.block==='10900201:3')!)[0];
    const [,tail]=paymentVariants(plans.find(p=>p.kind==='普攻')!);
    const run=(segments:RotationSegment[])=>simulateRotation({...input,segments,strict:true});
    expect(run([tail]).completed).toBe(false);
    const order=[echo,spear,tail];
    for(const segments of [order,assembleAxis(solutionToAxis({segments:order},'summer'),skills,meta,indexCastParts(plans)).segments]){
      const result=run(segments);
      const throws=result.rows.filter(r=>r.category==='重击'||r.derived==='投枪连击');
      expect(throws.map(r=>r.timeMs-r.startMs)).toEqual([6,49,54,59,64,69,...grade?[94,99,104,109,114]:[]].map(f=>Math.round(f*1000/60)));
      expect(throws[2].calculations![0].result.component.nativeElementId).toBe(109002439);
      const fifth=result.rows.find(r=>r.category==='普攻')!;
      expect([fifth.startMs-throws[0].startMs,fifth.timeMs-fifth.startMs]).toEqual([grade?2467:1717,150]);
    }
    for(const delayMs of [2099,2100]){
      const r=run([echo,{...spear,delayMs}]);
      expect(r.rows.filter(t=>t.category==='重击')[2].calculations![0].result.component.nativeElementId).toBe(delayMs===2099?109002439:109002394);
    }
    expect(run([echo,{...spear,delayMs:3000}]).completed).toBe(false);
  }
});

it('夏儿投枪四定弦回能与减秒共用起手十秒，首击跨过冷却也不补发，预检不能借本次回能',()=>{
  const {input,cast,plans}=setup('109002',4);
  const actors=[{...input.actors[0],skills:{starSkillId:'10900212'}}];
  const echo={...cast,cooldownMs:8000,hitCooldownMs:8000};
  const spear=paymentVariants(plans.find(p=>p.segment.component.block==='10900201:3')!)[0];
  const run=(segments:RotationSegment[])=>simulateRotation({...input,actors,segments});
  // 手填非零等待以保留完整后摇；零等待允许走输入窗口，不能用同一个时间差推算。
  const once=run([echo,spear,echo,{...spear,delayMs:1}]);
  const starts=[...new Set(once.rows.filter(r=>r.category==='重击').map(r=>r.startMs))];
  expect(starts).toHaveLength(2);
  const gap=starts[1]-starts[0]-1;
  expect(gap).toBeLessThan(9999);
  for(const ms of [9999,10000]){
    const result=run([echo,spear,echo,{...spear,delayMs:ms-gap}]);
    const first=result.rows.find(r=>r.category==='重击'&&r.startMs>starts[0])!;
    expect(first.startMs-starts[0]).toBe(ms);
    expect(first.timeMs-first.startMs).toBe(100);
    const previous=result.rows[first.index-1];
    expect(first.energy[0].hero-previous.energy[0].hero).toBeCloseTo(.6899+(ms===10000?3:0),3);
    expect(first.skillStates![0].starRemainingMs+first.timeMs-previous.startMs).toBe(ms===10000?7000:8000);
  }
  const before=run([echo]).rows.at(-1)!.energy[0].hero;
  const denied=run([echo,{...spear,energyCost:before+1},spear]);
  expect(denied.rows.find(r=>r.skipped)?.skipped).toContain('星决能量不足');
  expect(denied.rows.find(r=>r.category==='重击'&&!r.skipped)?.energy[0].hero).toBeCloseTo(before+3.6899,3);
});

it('西芙莉雅分帧普攻跨越风息期限时，从到期后的第一发重新累计，实收风印只记在第十击',()=>{
  const {input,plans}=setup('107001');
  const basic=paymentVariants(plans.find(p=>p.kind==='普攻')!)[0];
  const run=(segments:RotationSegment[])=>simulateRotation({...input,segments,strict:true}).rows;
  const rows=run(Array(7).fill(basic));
  // 第五套前三击在 21.983 秒以前，仍处于风息。末三击、下一套六击和第七套首击才是十次。
  expect(rows.filter(r=>(r.marks.风??0)>(r.marksBefore?.风??0)).map(r=>r.index)).toEqual([9,36]);
  expect(rows[9].timeMs).toBe(5150+1833);
});

it('芃芃精准防御可跳过前两段，手填跳段须满足前置，法兰塔连按等当前段全中',()=>{
  const {input,plans,skills,meta}=setup('101007');
  const basic=plans.find(p=>p.kind==='普攻')!.segment;
  const guard=plans.find(p=>p.kind==='精准防御')!.segment;
  const tail={...basic,parts:basic.parts!.slice(3)};
  const restore=(order:RotationSegment[])=>assembleAxis(solutionToAxis({segments:order},'quick'),skills,meta,indexCastParts(plans)).segments;
  expect(simulateRotation({...input,segments:restore([tail]),strict:true}).completed).toBe(false);
  const result=simulateRotation({...input,segments:restore([guard,tail]),strict:true});
  expect(result.rows.slice(0,4).map(r=>r.timeMs)).toEqual([317,400,500,600]);
  expect(result.rows[4]).toMatchObject({startMs:717,timeMs:950});
  expect(result.rows).toHaveLength(35);
  const wing=setup('111001');
  const chase=wing.plans.filter(p=>p.kind==='追击').map(p=>paymentVariants(p)[0]);
  const seq=simulateRotation({...wing.input,segments:[wing.plans.find(p=>p.kind==='普攻')!.segment,...chase],strict:true});
  const times=[...new Set(seq.rows.filter(r=>r.calculations?.[0].result.component.nativeSkillId==='11100105').map(r=>r.startMs))];
  expect(times.map(t=>t-times[0])).toEqual([0,583,2166]);
});

it('法兰塔零定弦星鸣两秒限制首段，后两段连续输入可跨过两秒，不能等完后摇再续',()=>{
  const {input,plans,cast,skills,meta}=setup('111001');
  const chase=plans.filter(p=>p.kind==='追击').map(p=>paymentVariants(p)[0]);
  const run=(segments:RotationSegment[])=>simulateRotation({...input,segments,strict:true});
  const order=[cast,...chase];
  for(const seq of [order,assembleAxis(solutionToAxis({segments:order},'wing'),skills,meta,indexCastParts(plans)).segments]){
    const result=run(seq);
    expect(result.completed).toBe(true);
    const rows=result.rows.filter(r=>r.calculations?.[0].result.component.nativeSkillId==='11100105');
    expect([...new Set(rows.map(r=>r.startMs))]).toEqual([1667,2250,3833]);
    expect(rows).toHaveLength(20);
  }
  for(let i=1;i<=3;i++)expect(run(order.map((a,j)=>i===j?{...a,delayMs:1}:a)).completed).toBe(false);
  const high=setup('111001',1);
  const one=high.plans.find(p=>p.kind==='追击')!.segment;
  for(const ms of [19999,20000])expect(simulateRotation({...high.input,strict:true,segments:[high.cast,{...one,delayMs:ms-high.cast.durationMs}]}).completed).toBe(ms===19999);
});

it('忒拉拉普五实付后才可派生，长按的第153帧消费包先命中后支付，三次收尾不重扣',()=>{
  const {plans,input}=setup('108001');
  const [basic,paid]=paymentVariants(plans.find(p=>p.kind==='普攻')!);
  const [heavy,cost]=paymentVariants(plans.find(p=>p.segment.component.block==='10800101:2')!);
  const give={...paid,parts:paid.parts!.map((p,i)=>i?p:{...p,produce:{火:2}})};
  const run=(segments:RotationSegment[])=>simulateRotation({...input,segments,strict:true});
  expect(run([basic,heavy]).completed).toBe(false);
  expect(run([paid]).completed).toBe(false);
  const result=run([give,cost]);
  expect(result.completed).toBe(true);
  const rows=result.rows.filter(r=>!r.derived);
  expect(rows.filter(r=>r.type==='overload').map(r=>[r.startMs,r.timeMs-r.startMs,r.marks.火])).toEqual([[0,3567,1],[3867,2550,0]]);
  const strikes=rows.filter(r=>r.category==='重击'&&r.type==='normal');
  expect(strikes.map(r=>r.timeMs-r.startMs)).toEqual([19,28,37,46,55,64,73,82,91,100,109,118,153,159,163,167].map(f=>Math.round(f*1000/60)));
  expect(strikes[12].calculations![0].result.component.nativeElementId).toBe(108001186);
  expect(run([give,heavy]).rows.filter(r=>r.category==='重击'&&r.type==='normal')).toHaveLength(16);
});

it('末音整套普四付款与普五收印分开核对璀璨，手填库存和回放不变',()=>{
  const {plans,input,cast,skills,meta}=setup('109001');
  const chase=paymentVariants(plans.find(p=>p.kind==='追击'&&p.skillId==='10900112')!)[0];
  const [full,,,paid]=paymentVariants(plans.find(p=>p.kind==='普攻')!);
  const give={...cast,parts:cast.parts!.map((p,i)=>i?p:{...p,produce:{雷:1}})};
  const run=(segments:RotationSegment[])=>simulateRotation({...input,segments,strict:true});
  expect(run([full]).rows.at(-1)?.marks.雷??0).toBe(0);
  expect(run([give,paid]).completed).toBe(false);
  expect(run([cast,chase,paid]).completed).toBe(false);
  const sequence=[give,chase,paid];
  const result=run(sequence);
  expect(result.completed).toBe(true);
  const rows=result.rows.filter(r=>r.skillId==='10900101');
  expect(rows.filter(r=>r.type==='overload').map(r=>[r.timeMs-r.startMs,r.marks.雷])).toEqual([[2417,0]]);
  expect(rows.filter(r=>r.marks.雷>(r.marksBefore?.雷??0)).map(r=>r.timeMs-r.startMs)).toEqual([3783]);
  const pursuit=simulateRotation({...input,segments:sequence,effects:[{id:'chase',name:'追击增伤',kind:'damage',value:10,scope:'team',stacks:3,durationMs:0,trigger:{event:'chase'}}]});
  expect(pursuit.rows.at(-1)?.buffs.find(b=>b.id==='chase')?.stacks).toBe(1);
  const axis=solutionToAxis({segments:sequence},'paid');
  const restored=assembleAxis(axis,skills,meta,indexCastParts(plans));
  expect(run(restored.segments)).toMatchObject({completed:true,totalDamage:result.totalDamage,killTimeMs:result.killTimeMs});
  const bound=8000+167-3833-3783;
  expect(run([give,chase,{...paid,delayMs:bound-1}]).rows.at(-1)?.marks.雷).toBe(1);
  expect(run([give,chase,{...paid,delayMs:bound}]).rows.at(-1)?.marks.雷).toBe(0);
});

it('末音第40帧接追击，追击第33帧派生普四，各在13和29帧支付，不能借第五段的雷',()=>{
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
  const from=667+550;
  expect(result.rows.slice(-8).map(r=>r.timeMs-from)).toEqual([117,183,250,483,483,750,817,883]);
  expect(result.rows.at(-4)).toMatchObject({type:'overload',marksBefore:{雷:1},marks:{雷:0}});
  expect(result.rows.at(-1)?.marks.雷).toBe(0);
  const paidChase=paymentVariants(plans.find(p=>p.kind==='追击'&&p.skillId==='10900112')!)[1];
  expect(run([give,paidChase]).rows.find(r=>r.type==='overload')).toMatchObject({timeMs:667+217,marks:{雷:0}});
  expect(run([give,paidChase,paid]).completed).toBe(false);
  expect(result.killTimeMs).toBe(from+4167);
  const axis=solutionToAxis({segments:sequence},'fourth');
  const restored=assembleAxis(JSON.parse(JSON.stringify(axis)),skills,meta,indexCastParts(plans));
  expect(run(restored.segments)).toMatchObject({completed:true,killTimeMs:result.killTimeMs,totalDamage:result.totalDamage});
  const limit=8000+167-3833-483;
  expect(run([give,chase,{...paid,delayMs:limit-1}]).completed).toBe(true);
  expect(run([give,chase,{...paid,delayMs:limit}]).completed).toBe(false);
});

it('佩佩每段蓄力30帧，选择下一段才走连段分支，星鸣与星决均可接完四段',()=>{
  const {input,cast,plans}=setup('101008');
  const ult=paymentVariants(plans.find(p=>p.kind==='星决技')!)[0];
  const stages=plans.filter(p=>p.segment.component.balanceStage).map(p=>paymentVariants(p)[0]);
  const run=(first:RotationSegment)=>simulateRotation({...input,segments:[first,...stages],strict:true});
  const echo=run(cast);
  expect(echo).toMatchObject({completed:true,killTimeMs:1667+917+917+1517+5917});
  expect(run(ult)).toMatchObject({completed:true,killTimeMs:3917+917+917+1517+5917});
  const afterEcho=simulateRotation({...input,segments:[cast,ult]}).rows.filter(r=>r.category==='星决技');
  expect(afterEcho.map(r=>r.timeMs-r.startMs)).toEqual([...Array(7).fill(2333),3467,3567,3667,3767]);
  expect(afterEcho.map(r=>r.marks.地)).toEqual([...Array(7).fill(1),2,2,2,2]);
  expect(afterEcho[8].calculations![0].result.component.nativeElementId).toBe(101008190);
  const attacks=echo.rows.filter(r=>r.startMs>0);
  expect(attacks.map(r=>r.timeMs-r.startMs)).toEqual([17,23,16,22,13,25,50,54,58,24,35,41,47,53,59,77,81,85].map(f=>500+Math.round(f*1000/60)));
  const one=simulateRotation({...input,segments:[cast,stages[0]]});
  expect(one.killTimeMs).toBe(1667+4550);
  expect(one.rows.at(-1)?.chainMs).toBe(4550);
});

it('只用相符的打断输入和播放器，后摇保留给单招、跨角色、手动等待与冷却未好的动作',()=>{
  const {input,cast,plans}=setup('107003');
  const heavy=plans.filter(p=>p.kind==='重击').map(p=>paymentVariants(p)[0]);
  const runner=createRotationRunner(input);
  runner.step(cast);
  const fork=runner.clone();
  fork.step(heavy[1]);
  const chain=fork.finish();
  expect(chain.rows[0].chainMs).toBe(1850);
  expect(chain.rows[9]).toMatchObject({startMs:1850,timeMs:2317});
  expect(runner.clone().finish().rows[0].chainMs).toBe(5133);
  runner.step(heavy[0]);
  expect(runner.finish().rows[9].startMs).toBe(5133);
  const star=setup('199001',1);
  const next=(cooldownMs:number,delayMs=0)=>simulateRotation({...star.input,segments:[{...star.cast,cooldownMs,hitCooldownMs:cooldownMs},{...star.cast,delayMs}]}).rows[9];
  expect(next(0).startMs).toBe(1383);
  expect(next(1950).startMs).toBe(1950);
  expect(next(5000).startMs).toBe(5000);
  expect(next(0,10).startMs).toBe(3177);
  const ally={...star.input.actors[0],index:1};
  const incoming={...star.cast,actor:1,parts:star.cast.parts!.map(p=>({...p,actor:1}))};
  expect(simulateRotation({...star.input,actors:[...star.input.actors,ally],segments:[star.cast,incoming]}).rows[9].startMs).toBe(3417);
});

it('完整后摇超过时限也能从合法窗口击杀，搜索、克隆和回填一致',async()=>{
  const {input,cast,plans,skills,meta}=setup('109001');
  const chase=paymentVariants(plans.find(p=>p.kind==='追击'&&p.skillId==='10900112')!)[0];
  const hp=simulateRotation(input).totalDamage+1;
  const waves=[{...input.waves[0],enemies:[{...target,hp,maxHp:hp}]}];
  const search=await solveRotation({...input,waves,auto:true,actions:[cast,chase],segments:[],maxMs:900});
  expect(search.solutions[0]).toMatchObject({killed:true,killTimeMs:884,order:[cast.id,chase.id]});
  const manual=await solveRotation({...input,waves,segments:[chase,cast],maxMs:900});
  expect(manual.solutions[0]).toMatchObject({killed:true,killTimeMs:884,order:[cast.id,chase.id]});
  const unfinished=await solveRotation({...input,auto:true,actions:[cast],segments:[],maxMs:900});
  expect(unfinished.solutions[0]).toMatchObject({killed:false,killTimeMs:900,order:[cast.id],totalDamage:hp-1});
  const {segments}=assembleAxis(solutionToAxis(search.solutions[0],'bridge'),skills,meta,indexCastParts(plans));
  expect(simulateRotation({...input,waves,segments})).toMatchObject({killed:true,killTimeMs:884,totalDamage:hp});
});

it('卡塔露星鸣按第86帧持盾实付，第101帧才产地，火超限保留六跳',()=>{
  const {input,cast,plans}=setup('108005');
  const ult=paymentVariants(plans.find(p=>p.kind==='星决技')!)[0];
  const variants=paymentVariants(plans.find(p=>p.kind==='星鸣技')!);
  for (const el of ['地','火']) {
    const paid=variants.find(a=>a.parts?.some(p=>p.consume[el]))!;
    const give={...ult,parts:ult.parts!.map((p,i)=>i?p:{...p,produce:{[el]:1}})};
    const result=simulateRotation({...input,segments:[give,paid],strict:true});
    const rows=result.rows.filter(r=>r.skillId===cast.skillId);
    expect(result.completed).toBe(true);
    const cost=rows.find(r=>r.type==='overload')!;
    expect(cost.timeMs-cost.startMs).toBe(1433);
    expect(cost.marks[el]).toBe(0);
    expect(rows.find(r=>r.timeMs-r.startMs===1683)?.marks.地).toBe(1);
    if (el==='火') expect(rows.filter(r=>r.type==='overload').map(r=>r.timeMs-cost.timeMs)).toEqual([0,1000,2000,3000,4000,5000,6000]);
  }
});

it('星决在对应攻击帧付印，末音双属性同帧各一次，后续命中不重复扣款',()=>{
  for (const [id,at,paid] of [['107002',2383,1],['108002',3200,1],['109001',3050,2],['112002',2733,1]] as const) {
    const {input,plans,cast}=setup(id);
    const choices=paymentVariants(plans.find(p=>p.kind==='星决技')!);
    const ult=choices.find(a=>a.requirePayment && a.parts?.filter(p=>p.component.mark).length===paid)!;
    const give={...cast,parts:cast.parts!.map((p,i)=>i?p:{...p,produce:{雷:2,风:2,水:1,光:1,地:1}})};
    const result=simulateRotation({...input,segments:id==='107002'?[ult]:[give,ult],strict:true});
    const costs=result.rows.filter(r=>r.skillId===ult.skillId && r.type==='overload');
    expect(result.completed,id).toBe(true);
    expect(costs.map(r=>r.timeMs-r.startMs),id).toEqual(Array(paid).fill(at));
    if (id==='109001') expect(result.rows.at(-1)?.marks).toMatchObject({雷:0,风:0});
  }
});

it('消费包中的首击按两分支择一，星决实付逐属性落在对应判定，提前截止不扣后续印记',()=>{
  for(const [id,expected,frames] of [
    ['108001',[98,128,138,148,158,168,178,188,198],[98,128]],
    ['103002',[117,125,133,141,149,157,165,173,181,189,197,205,213,221,229,237,261,284,288,292,300,307,313,319,325],[173,300]],
    ['101010',[136,145,151,157,163,219,225,231,237,272,278,284],[219,225,231,272,278,284]],
  ] as const){
    const {input,plans,cast,meta,skills}=setup(id);
    const variants=paymentVariants(plans.find(p=>p.kind==='星决技')!);
    const paid=variants.at(-1)!;
    const give={...cast,parts:cast.parts!.map((p,i)=>i?p:{...p,produce:{风:3,光:3,火:2,雷:1}})};
    const ms=(f:number)=>Math.round(f*1000/60);
    const restored=assembleAxis(solutionToAxis({segments:[paid]},'paid'),skills,meta,indexCastParts(plans)).segments[0];
    for(const ult of [variants[0],paid,restored]) {
      const segments=[give,ult];
      const result=simulateRotation({...input,segments,strict:true});
      expect(result.completed,result.invalidReason).toBe(true);
      const rows=result.rows.filter(r=>r.skillId===ult.skillId);
      expect(rows.filter(r=>r.type==='normal').map(r=>r.timeMs-r.startMs),id).toEqual(expected.map(ms));
      const costs=rows.filter(r=>r.type==='overload'&&!r.derived);
      if(ult===variants[0]) {expect(costs).toHaveLength(0);continue;}
      expect(costs.map(r=>r.timeMs-r.startMs),id).toEqual(frames.map(ms));
      if(id==='101010') {
        expect(rows.filter(r=>r.type==='true').map(r=>r.timeMs-r.startMs)).toEqual([272,278,284].map(ms));
        expect(costs.map(r=>r.marks[r.element])).toEqual([2,1,0,2,1,0]);
      } else {
        const fire=costs.find(r=>r.element==='火')!;
        expect(rows.filter(r=>r.derived&&r.type==='overload').map(r=>r.timeMs-fire.timeMs)).toEqual([1000,2000,3000,4000,5000,6000]);
      }
      const short=simulateRotation({...input,segments,maxMs:costs[1].timeMs-1});
      expect(short.rows.filter(r=>r.skillId===ult.skillId&&r.type==='overload'&&!r.derived)).toHaveLength(1);
    }
  }
});

it('勇气之灵第180帧生成，本体192帧付款，降临195帧产冰，搜索能在后摇内击杀',async()=>{
  const {plans,input}=setup('108002');
  const variants=paymentVariants(plans.find(p=>p.kind==='星决技')!);
  const [ult]=variants;
  const result=simulateRotation({...input,segments:[ult]});
  expect(result.rows.slice(0,6).map(r=>r.timeMs)).toEqual([3200,3250,7317,9067,9067,9067]);
  const biteHp=result.rows[0].damage+result.rows[1].damage+1;
  const next=simulateRotation({...input,segments:[ult],waves:[{...input.waves[0],enemies:[{...target,hp:biteHp,maxHp:biteHp}]},input.waves[0]]});
  expect(next.rows[2].timeMs).toBe(7317);
  expect(next.rows[3].componentName).toContain('撕裂');
  expect(result.rows[1].marks.冰).toBe(1);
  const paid=variants.find(p=>p.parts?.some(s=>s.consume.冰))!;
  expect(simulateRotation({...input,strict:true,segments:[paid]}).completed).toBe(false);
  const hp=result.rows[0].damage+1;
  const waves=[{...input.waves[0],enemies:[{...target,hp,maxHp:hp}]}];
  const solve=await solveRotation({...input,waves,auto:true,actions:[ult],segments:[],maxMs:3300});
  expect(solve.solutions[0]).toMatchObject({killTimeMs:3250,killed:true,order:[ult.id]});
});

it('勇气之灵降临在本体清波后独立选敌；间隔不因截止时间缩短，后摇不吞掉有效命中',async()=>{
  const {plans,input}=setup('108002');
  const ult=paymentVariants(plans.find(p=>p.kind==='星决技')!)[0];
  for(const gapMs of [0,49,50,51,2000])for(const maxMs of [3250,3300,7000]){
    const wave={...input.waves[0],enemies:[{...target,hp:1,maxHp:1}]};
    const config={...input,waves:[{...wave,gapMs},{...wave,id:'next'}],maxMs,strict:true};
    const segments=[{...ult,cooldownMs:30000,hitCooldownMs:30000}];
    const expected=gapMs<=50;
    const r=simulateRotation({...config,segments});
    expect(r.rows.map(t=>[t.timeMs,t.calculations?.[0].wave]),`${gapMs}/${maxMs}`).toEqual(expected?[[3200,0],[3250,1]]:[[3200,0]]);
    expect(r.killed).toBe(expected);
    if(expected)expect(r.killTimeMs).toBe(3250);
    const best=(await solveRotation({...config,segments:[],auto:true,actions:segments})).solutions[0];
    expect(best).toMatchObject({killed:expected,killTimeMs:r.killTimeMs,totalDamage:expected?2:1});
  }
});

it('重召替换早于本体命中；等到旧灵最后一次攻击已来不及命中时，应保留停手候选',async()=>{
  const {plans,input}=setup('108002');
  const first=paymentVariants(plans.find(p=>p.kind==='星决技')!)[0];
  // 新灵在第180帧替换，本体192帧命中。弱化第二次施放面板，隔离重召损失。
  const panel={1:1,3:1,5:1};
  const weak={...first,id:'weak',panel,parts:first.parts!.map(p=>({...p,panel})),consume:{冰:1}};
  weak.parts[0].consume={冰:1};
  const only={...first,energyCost:1};
  const config={...input,actors:[{...input.actors[0],energyInitial:1}],maxMs:10034,strict:true};
  const wait=simulateRotation({...config,segments:[only]});
  const replace=simulateRotation({...config,segments:[only,weak]});
  expect(replace.completed).toBe(true);
  expect(wait.rows.at(-1)?.timeMs).toBe(10034);
  expect(wait.totalDamage).toBeGreaterThan(replace.totalDamage);
  const best=(await solveRotation({...config,segments:[],auto:true,actions:[only,weak],maxResults:1})).solutions[0];
  expect(best).toMatchObject({order:[only.id],totalDamage:wait.totalDamage});
});

it('闪击与反击按同一播放器的逐发时差分开，末发锚定动作结束，跨波不转移',()=>{
  for (const [id,kind,times] of [['107002','闪击',[2267,2292,2317]],['108003','闪击',[1917,1942,1967]],
    ['112002','极限反击',[4243,4303,4363,4423,4483]],['112002','精准防御',[4075,4150,4225,4300]]] as const) {
    const {input,plans}=setup(id);
    const segment=paymentVariants(plans.find(p=>p.kind===kind)!)[0];
    const result=simulateRotation({...input,segments:[segment]});
    expect(result.rows.map(r=>r.timeMs),id).toEqual(times);
    const kill=simulateRotation({...input,segments:[segment],waves:[{...input.waves[0],enemies:[{...target,hp:1}]}]});
    expect(kill.killTimeMs).toBe(times[0]);
    expect(result.rows.at(-1)?.energy[0].hero).toBe(result.rows[0].energy[0].hero);
  }
});

it('兰香子第5帧召唤，星决第252帧检查已有木棺，独立二定弦冲击只结算一次',()=>{
  const {input,cast,plans}=setup('101014',2);
  const ult=paymentVariants(plans.find(p=>p.kind==='星决技')!)[0];
  const run=(...segments:RotationSegment[])=>simulateRotation({...input,segments,strict:true});
  const echo=run(cast),alone=run(ult),chain=run(cast,ult);
  expect(echo.rows.slice(0,6).map(r=>r.timeMs)).toEqual([350,433,517,600,1367,1550]);
  expect(echo.rows[0].marks.冰).toBe(1);
  expect(echo.rows[5].energy[0].hero).toBe(2);
  const pulses=echo.rows.filter(r=>r.derived==='木棺周期');
  expect(pulses).toHaveLength(18);
  expect(pulses.slice(0,3).map(r=>r.timeMs)).toEqual([3933,4000,4083]);
  expect(pulses.at(-1)?.timeMs).toBe(19083);
  expect(alone.rows.slice(0,13).map(r=>r.timeMs)).toEqual([196,200,205,210,215,220,225,230,235,241,246,251,256].map(f=>Math.round(f*1000/60)));
  expect(alone.rows.slice(13,19).map(r=>r.timeMs)).toEqual([4583,4700,4817,4933,6250,6433]);
  expect(chain.rows.filter(r=>r.derived==='木棺冲击')).toHaveLength(2);
  expect(chain.rows[0].chainMs).toBe(1550);
  expect(chain.rows.filter(r=>r.derived==='木棺周期')).toHaveLength(3+5*14);
  const shock=chain.rows.filter(r=>r.derived==='木棺周期'&&r.componentName.includes('冲击'));
  expect(shock.slice(0,2).map(r=>r.timeMs)).toEqual([6583,6766]);
  expect(shock[1].energy[0].hero).toBe(shock[0].energy[0].hero);
  expect(chain.rows.at(-1)?.marks.冰).toBe(4);
  expect(chain.rows.some(r=>r.componentName.includes('星决召唤'))).toBe(false);
  expect(chain.rows.every((r,i)=>!i||chain.rows[i-1].timeMs<=r.timeMs)).toBe(true);
  const base=setup('101014');
  const basic=paymentVariants(base.plans.find(p=>p.kind==='普攻')!)[0];
  const linked=simulateRotation({...base.input,segments:[base.cast,basic]});
  expect(linked.rows[0].chainMs).toBe(1000);
  const beforeExpiry=18083-cast.durationMs-4200;
  expect(run(cast,{...ult,delayMs:beforeExpiry-1}).rows.some(r=>r.componentName.includes('星决召唤'))).toBe(false);
  expect(run(cast,{...ult,delayMs:beforeExpiry}).rows.some(r=>r.componentName.includes('星决召唤'))).toBe(true);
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
    // 狂暴中 112.5000076 × 0.2 得 22.5000019，15 秒整恢复普通扣减。
    const edge=simulateRotation({...simulation,waves,data:{...data,weakBreak:{1:10000,2:1500}},
      segments:[hit(100),...([14999,1].map(ms=>({...hit(ms,2),panel:{...panel,229:0,230:750}})))]});
    expect(edge.rows.map(r=>r.enemies[0].toughness)).toEqual([700,677,564]);
    const fractional=simulateRotation({...simulation,waves:[{...waves[0],enemies:[{...boss,toughnessMax:1040}]}]});
    expect(fractional.rows[2].enemies[0].toughness).toBe(5); // 5.2，不向上抬到6
    expect(result.rows.map(r=>r.enemies[0].rageRemainingMs)).toEqual([15000,14500,1,undefined]);
    expect(result.rows.every(r=>!r.enemies[0].jointRemainingMs)).toBe(true);
    expect(result.rows[3].enemies[0].brokenRemainingMs).toBe(11000+1000);
    expect(simulateRotation({...simulation,waves,collectRows:false}).totalDamage).toBe(result.totalDamage);
    const manual=simulateRotation({...simulation,waves,effects:[{id:'override',name:'手填',kind:'butterflyReduction',scope:'enemy',durationMs:501,value:75,stacks:1}]});
    expect(manual.rows[1].damage).toBe(250);
    expect(manual.rows[2].damage).toBe(1000);
  }
});

it('活力之灵重召时，治疗和能量预览同在第52帧替换，分叉不改原时钟',()=>{
  const {input}=setup('108002',4);
  const old:ActorEnergy={hero:0,heroMax:100,pet:0,petMax:0};
  startPulse(old,'10800222','星携技',0,true);
  for(const delay of [2083,2084]) {
    const branch={...old},pools=new Map([[0,branch]]);
    startPulse(branch,'10800222','星携技',delay,true);
    const times=healingPulses(pools,delay,delay+3000).map(t=>t.time);
    expect(times).toEqual([...delay===2084?[2950]:[],delay+1083,delay+2950]);
    expect(pulseGains(input.actors,pools,0,delay,delay+3000)?.[0]).toBe(times.length*6);
    expect(old.pulse?.since).toBe(0);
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

it('诺诺星决实付0至3地，首击替换且两秒内只加基础效率，固定效率不随地印放大',()=>{
  const {input,plans,cast}=setup('199003');
  const choices=paymentVariants(plans.find(p=>p.kind==='星决技')!);
  const stats={...panel,222:2500,230:1000};
  const enemy={...target,canBreak:true,toughness:1e7,toughnessMax:1e7};
  const give={...cast,parts:cast.parts!.map((p,i)=>i?p:{...p,produce:{地:3}})};
  for(const n of [0,1,2,3])for(const edge of [false,true]){
    const ult=n?choices.find(v=>v.parts!.some(p=>p.consume.地===n))!:choices[0];
    const parts=ult.parts!.map(p=>{
      const d=p.component;
      // 变更最后三击做负对照：无标签、到期前一帧、恰好到期。
      const component=edge&&d.nativeElementId===199003058?{...d,hitPlayer:0,hitFrames:[104,113,143,156,213]}:
        edge&&d.nativeElementId===199003063?{...d,hitPlayer:0,hitFrames:[214]}:
        edge&&d.nativeElementId===199003061?{...d,hitPlayer:0,nativeElementId:108003129}:d;
      return {...p,component,panel:stats};
    });
    const result=simulateRotation({...input,actors:[{...input.actors[0],panel:stats}],data:{...data,weakBreak:{...data.weakBreak,108003129:2145}},
      segments:[give,{...ult,parts,panel:stats}],waves:[{...input.waves[0],enemies:[enemy]}],strict:true});
    expect(result.completed,result.invalidReason).toBe(true);
    const rows=result.rows.filter(r=>r.skillId==='19900313'&&r.type==='normal');
    expect(rows.map(r=>r.timeMs-r.startMs)).toEqual((edge?[94,104,113,127,143,156,213,214]:[94,104,113,127,143,156,162,203]).map(f=>Math.round(f*1000/60)));
    expect(rows[0].calculations![0].result.component.nativeElementId).toBe(n?199003424:199003423);
    for(const [i,r] of rows.entries()){
      const base=i===0&&n?3093.1:214.5;
      const rate=1.25+(edge&&(i===3||i===7)?0:n*0.2);
      const targetRate=i?1+n*0.002:1;
      expect(result.rows[r.index-1].enemies[0].toughness-r.enemies[0].toughness,`${n}/${edge}/${i}`).toBe(Math.round(base*rate*targetRate));
    }
  }
});

it('雷木按本次消费包刷新自身，地共鸣作用于目标，冰冻记录估计窗口',()=>{
  for(const [id,el,n] of [['112001','雷',2],['107003','木',2],['199003','地',3],['108002','冰',1]] as const){
    const {input,plans,cast}=setup(id);
    const give={...cast,parts:cast.parts!.map((p,i)=>({...p,produce:i?{}:{[el]:n}}))};
    const ult=paymentVariants(plans.find(p=>p.kind==='星决技')!).find(v=>v.parts!.some(p=>p.consume[el]===n))!;
    const run={...input,segments:[give,ult,cast],strict:true};
    const result=simulateRotation(run);
    expect(result.completed,id).toBe(true);
    const paid=result.rows.filter(r=>r.type==='overload'&&r.element===el);
    expect(paid.length,id).toBe(el==='雷'?2:1);
    if(el==='冰'){
      expect(paid[0].enemies[0].freezeRemainingMs).toBe(500);
      const later=result.rows.find(r=>r.timeMs>=paid[0].timeMs+500);
      expect(later).toBeDefined();
      expect(later!.enemies[0].freezeRemainingMs).toBeUndefined();
      continue;
    }
    const buff=(r:typeof paid[number])=>r.buffs.find(b=>b.name.startsWith(el+'共鸣'));
    expect(buff(paid[0])).toBeUndefined();
    const next=result.rows.find(r=>r.timeMs>paid.at(-1)!.timeMs&&r.skillId===cast.skillId)!;
    expect(buff(next)?.value,id).toBeCloseTo(el==='雷'?0.3:el==='木'?1.2:0.6);
    const late=simulateRotation({...run,segments:[give,ult,{...cast,delayMs:15000}]});
    expect(late.completed,late.invalidReason).toBe(true);
    expect(buff(late.rows.at(-1)!)).toBeUndefined();
    if(el==='地') {
      const enemy={...target,canBreak:true,toughness:1e7,toughnessMax:1e7};
      const probe={...cast,panel:{...panel,230:1000},parts:cast.parts!.map(p=>({...p,panel:{...panel,230:1000}}))};
      const weakBreak={...data.weakBreak};
      for(const p of probe.parts)if(p.component.nativeElementId)weakBreak[p.component.nativeElementId]=10000;
      const actors=[{...input.actors[0],panel:{...panel,230:1000}}];
      const test=simulateRotation({...run,actors,data:{...data,weakBreak},waves:[{...input.waves[0],enemies:[enemy]}],segments:[give,ult,probe]});
      const i=test.rows.findIndex(r=>r.timeMs>paid.at(-1)!.timeMs&&r.skillId===cast.skillId&&r.type==='normal');
      expect(i).toBeGreaterThan(0);
      expect(test.rows[i-1].enemies[0].toughness-test.rows[i].enemies[0].toughness).toBe(1006);
    }
    expect(simulateRotation({...run,collectRows:false}).totalDamage).toBe(result.totalDamage);
  }
});

it('暗印记超限按枚结算后再叠暗属性残响，雷印记和未支付都不触发',()=>{
  const {plans,input,cast}=setup('112001');
  const choices=paymentVariants(plans.find(p=>p.kind==='星决技')!);
  for(const el of ['暗','雷']) for(const n of [0,1,2]){
    const give={...cast,parts:cast.parts!.map((p,i)=>i?p:{...p,produce:{[el]:2}})};
    const ult=n?choices.find(v=>v.parts!.some(p=>p.consume[el]===n))!:choices[0];
    const simulation=simulateRotation({...input,segments:[give,ult],strict:true});
    expect(simulation.completed,simulation.invalidReason).toBe(true);
    expect(simulateRotation({...input,segments:[give,ult],strict:true,collectRows:false}).totalDamage).toBe(simulation.totalDamage);
    const rows=simulation.rows.filter(r=>r.skillId==='11200113');
    const overload=rows.filter(r=>r.type==='overload');
    if(el==='雷'||!n){
      expect(rows.every(r=>r.buffs.every(b=>b.id!=='darkResidue'))).toBe(true);
      expect(overload.map(r=>r.calculations![0].result.breakdown.element)).toEqual(overload.map(()=>1));
      continue;
    }
    expect(overload.map(r=>r.calculations![0].result.breakdown.element)).toEqual(n===1?[1]:[1,1.004]);
    expect(overload[0].buffs.some(b=>b.id==='darkResidue')).toBe(false);
    if(n===2) expect(overload[1].buffs.find(b=>b.id==='darkResidue')?.stacks).toBe(1);
    const end=overload.at(-1)!.timeMs;
    const after=rows.filter(r=>r.type==='normal'&&r.timeMs>end);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every(r=>Math.abs(r.calculations![0].result.breakdown.element-(1+0.004*n))<1e-8)).toBe(true);
    const buff=after[0].buffs.find(b=>b.id==='darkResidue')!;
    expect(buff.stacks).toBe(n);
    expect(buff.value).toBeCloseTo(0.4*n,8);
    expect(buff.remainingMs).toBeGreaterThan(0);
    expect(buff.remainingMs).toBeLessThanOrEqual(15000);
  }
});

it('姬瑟贝露两套满蓄重击消耗暗印记同样先结算超限再叠残响',()=>{
  const {plans,input,cast}=setup('112001');
  const basic=paymentVariants(plans.find(p=>p.kind==='普攻')!)[0];
  const choices=plans.filter(p=>p.kind==='重击').flatMap(paymentVariants);
  const give=(source:typeof basic)=>({...source,parts:source.parts!.map((p,i)=>i?p:{...p,produce:{暗:2}})});
  for(const [n,source] of [[1,cast],[2,basic]] as const){
    const heavy=choices.find(a=>a.parts!.some(p=>p.consume.暗===n))!;
    const segments=[give(source),heavy];
    if(n===2) segments.push({...basic,delayMs:1000});
    const simulation=simulateRotation({...input,segments,strict:true});
    expect(simulation.completed,simulation.invalidReason).toBe(true);
    const overload=simulation.rows.filter(r=>r.type==='overload'&&r.element==='暗');
    expect(overload.map(r=>r.calculations![0].result.breakdown.element)).toEqual(n===1?[1]:[1,1.004]);
    expect(overload[0].buffs.some(b=>b.id==='darkResidue')).toBe(false);
    const tail=simulation.rows.filter(r=>r.timeMs>overload.at(-1)!.timeMs&&r.type==='normal');
    expect(tail.length).toBeGreaterThan(0);
    expect(tail.every(r=>Math.abs(r.calculations![0].result.breakdown.element-(1+0.004*n))<1e-8)).toBe(true);
    expect(tail[0].buffs.find(b=>b.id==='darkResidue')?.stacks).toBe(n);
  }
});

it('姬瑟贝露同招两次付款相隔100毫秒，两层残响分别在第十五秒到期',()=>{
  const {plans,input,cast}=setup('112001');
  const give={...cast,parts:cast.parts!.map((p,i)=>i?p:{...p,produce:{暗:2}})};
  const ult=paymentVariants(plans.find(p=>p.kind==='星决技')!).find(v=>v.parts!.some(p=>p.consume.暗===2))!;
  const probe={...cast,parts:cast.parts!.map(p=>({...p,produce:{},consume:{}}))};
  const segments=[give,ult,probe];
  const rows=simulateRotation({...input,segments,strict:true}).rows;
  const paid=rows.filter(r=>r.type==='overload'),next=rows.find(r=>r.skillId===probe.skillId&&r.timeMs>paid[1].timeMs)!;
  expect(paid[1].timeMs-paid[0].timeMs).toBe(100);
  for(const [age,count] of [[14999,2],[15000,1],[15099,1],[15100,0]]){
    const delayMs=paid[0].timeMs+age-next.timeMs;
    const test={...input,segments:[give,ult,{...probe,delayMs}],strict:true};
    const r=simulateRotation(test),row=r.rows[next.index];
    expect(row.timeMs-paid[0].timeMs).toBe(age);
    expect(row.buffs.find(b=>b.id==='darkResidue')?.stacks??0).toBe(count);
    expect(row.calculations![0].result.breakdown.element).toBeCloseTo(1+count*.004,8);
    expect(simulateRotation({...test,collectRows:false}).totalDamage).toBe(r.totalDamage);
  }
});

it('暗属性残响最多五层并持续十五秒，超限伤害按当前层数结算',()=>{
  const {plans,input,cast}=setup('112001');
  const choices=paymentVariants(plans.find(p=>p.kind==='星决技')!);
  const give={...cast,parts:cast.parts!.map((p,i)=>i?p:{...p,produce:{暗:2}})};
  const ult=choices.find(v=>v.parts!.some(p=>p.consume.暗===2))!;
  const simulation=simulateRotation({...input,segments:[give,ult,give,ult,give,ult],strict:true});
  expect(simulation.completed,simulation.invalidReason).toBe(true);
  const rows=simulation.rows.filter(r=>r.skillId==='11200113');
  const overload=rows.filter(r=>r.type==='overload');
  const counts=overload.map((r,i)=>overload.slice(0,i).filter(p=>p.timeMs>r.timeMs-15000).length);
  expect(counts).toEqual([0,1,2,3,2,3]);
  expect(overload.map(r=>r.calculations![0].result.breakdown.element)).toEqual(counts.map(n=>1+n*.004));
  const last=rows.at(-1)!.buffs.find(b=>b.id==='darkResidue');
  const alive=overload.filter(p=>p.timeMs>rows.at(-1)!.timeMs-15000);
  expect(last?.stacks).toBe(alive.length);
  expect(last?.value).toBeCloseTo(alive.length*.4,8);
  const probe={...cast,parts:cast.parts!.map(p=>({...p,produce:{},consume:{}}))};
  const supply={...give.parts![0],durationMs:100,chainMs:100};
  const short={...ult,chainMs:100,durationMs:100,parts:ult.parts!.map(p=>({...p,chainMs:100,durationMs:100,delayMs:p.component.mark?1:0}))};
  const rapid={...input,segments:[supply,short,supply,short,supply,short,probe],strict:true};
  const fast=simulateRotation(rapid);
  expect(fast.completed,fast.invalidReason).toBe(true);
  const payments=fast.rows.filter(r=>r.type==='overload');
  expect(payments.map(r=>r.calculations![0].result.breakdown.element)).toEqual([1,1.004,1.008,1.012,1.016,1.02]);
  expect(payments.map(r=>r.marks.暗??0)).toEqual([1,0,1,0,1,0]);
  expect(fast.rows.at(-1)!.buffs.find(b=>b.id==='darkResidue')).toMatchObject({stacks:5,value:2});
  expect(simulateRotation({...rapid,collectRows:false}).totalDamage).toBe(fast.totalDamage);
  const expiry=simulateRotation({...input,segments:[give,ult,{...probe,delayMs:15000}],strict:true});
  const ended=expiry.rows.filter(r=>r.type==='overload').at(-1)!.timeMs;
  const after=expiry.rows.filter(r=>r.skillId===cast.skillId&&r.timeMs>ended);
  expect(after.length).toBeGreaterThan(0);
  expect(after.every(r=>r.calculations![0].result.breakdown.element===1)).toBe(true);
  expect(after.every(r=>r.buffs.every(b=>b.id!=='darkResidue'))).toBe(true);
});
