import { readFileSync } from 'node:fs';
import { combatVersion, contactFrames, equalHitGroups, heroCosts, heroGrades, petSkills } from '../../src/data/combatRules';
import { elementAdvantage } from '../../src/logic/damage';
import { sharedHash } from '../../src/rotation/version';
import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { compileAxisEffects } from '../../src/combat/rules/axisEffects';
import { buildCastPlans, paymentVariants } from '../../src/rotation/casts';
import { createRotationRunner, simulateRotation } from '../../src/rotation/engine';
import { componentDuration } from '../../src/rotation/contacts';
import { solveRotation } from '../../src/rotation/solve';
import { uniqueExtraHits, type HeroSegmentBundle } from '../../src/logic/heroSegments';
import type { HeroSkillsMap } from '../../src/logic/loadout';
import type { RotationData, RotationSegment } from '../../src/rotation/types';

const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const heroes: HeroSkillsMap = read('hero-skills');
const data: RotationData = read('rotation');
const bundle: HeroSegmentBundle = {
  local: read('hero-damage-local'), formulas: read('hero-formulas'),
  attrs: read('hero-element-attrs'), tree: read('hero-skill-tree'), names: read('hero-element-names'),
};

function character(heroId:string,grade=6) {
  const hero=heroes[heroId],panel={1:1000,3:500,5:10000,7:0,8:15000,229:100,230:10};
  const skills=compileSkills(heroId,hero,{},bundle,grade);
  const plans=buildCastPlans(0,skills,key=>({actor:0,ownerName:hero.name,source:'hero',skillId:key.split(':')[0],skillTitle:'技能',panel,heroLevel:100,
    selfMods:{},durationMs:200,chainMs:200,energyCost:0,energyPool:'hero',cooldownMs:0}),()=>({}));
  const action=(kind:string,index=0)=>paymentVariants(plans.filter(p=>p.kind===kind)[index])[0];
  const input={actors:[{index:0,name:hero.name,heroId,grade,level:100,panel,selfMods:{},energyInitial:0}],segments:[],data,effects:[],
    waves:[{id:'one',name:'一',gapMs:0,enemies:[{id:'e',name:'目标',category:'普通',elements:['无'],level:100,defense:0,hp:1e8,maxHp:1e8,
      resistance:0,elementResistance:0,canBreak:false,toughness:0,toughnessMax:0,broken:false,brokenUntil:0,enraged:false}]}]};
  function run(...segments:RotationSegment[]) {
    const result=simulateRotation({...input,segments});
    expect(simulateRotation({...input,segments,collectRows:false}).totalDamage).toBe(result.totalDamage);
    return result.rows;
  }
  return {skills,plans,action,input,run};
}

it('米砂拾取不切人、不占施放和冷却，兄弟分支独立，自动搜索可用到账的蓄能',async()=>{
  const m=character('107002');
  const echo={...m.action('星鸣技'),cooldownMs:24000,hitCooldownMs:24000};
  const pickup=m.plans.find(p=>p.auto && p.segment.component.pickup?.item==='灵木之种')!.segment;
  const flower=m.plans.find(p=>p.auto && p.segment.component.pickup?.item==='蝶生之种')!.segment;
  const mate={...m.input.actors[0],index:1,heroId:'111001',name:'法兰塔'};
  const input={...m.input,actors:[{...m.input.actors[0],skills:{starSkillId:echo.skillId}},mate]};
  const runner=createRotationRunner(input);
  runner.step(echo);
  runner.step({...m.action('重击'),actor:1});
  const fork=runner.clone(), before=runner.timeMs;
  expect(runner.step({...pickup,delayMs:100,durationMs:6000,energyCost:100}).ok).toBe(true);
  expect(runner.currentActor).toBe(1);
  expect(runner.actions).toBe(2);
  expect(runner.timeMs).toBe(before+100);
  expect(runner.step(pickup).ok).toBe(false);
  expect(fork.step(pickup).ok).toBe(true);
  const rows=runner.finish().rows;
  const pick=rows.at(-2)!;
  expect(pick).toMatchObject({componentName:'拾取4颗灵木之种',durationMs:0,targetCount:0,damage:0});
  expect(pick.energy[1].hero-rows.at(-3)!.energy[1].hero).toBeCloseTo(8);
  expect(pick.skillStates![0].starRemainingMs).toBe(24000-before-100);
  expect(m.run(m.action('普攻'),{...flower,delayMs:14999}).at(-1)?.componentName).toBe('拾取6颗蝶生之种');
  expect(m.run(m.action('普攻'),{...flower,delayMs:15000}).at(-1)?.skipped).toContain('没有可拾取');
  const finisher={...m.action('星决技'),actor:1,energyCost:8};
  const solved=await solveRotation({...input,auto:true,actions:[echo,pickup,finisher],maxMs:700});
  expect(solved.solutions.map(s=>s.order)).toContainEqual([echo.id,pickup.id,finisher.id]);
});

it('西芙莉雅绽放独立削韧并回复角色与奇波能量，多目标共用一次回复，精准防御也可触发',()=>{
  const m=character('107001',0);
  const actor={...m.input.actors[0],petEnergyMax:100,petEnergyInitial:0};
  const basic=m.action('普攻'),heavy=m.action('重击');
  const guard=m.action('精准防御');
  const foe={...m.input.waves[0].enemies[0],toughnessMax:10000,toughness:10000,canBreak:true};
  expect(data.recovery!['107001285']).toEqual([6299,24700,9999]);
  expect(data.weakBreak['107001285']).toBe(1583);
  for(const last of [heavy,guard]) {
    const parts=last.parts!.map(p=>({...p,targets:2}));
    const input={...m.input,actors:[actor],waves:[{...m.input.waves[0],enemies:[foe,foe]}],segments:[basic,basic,heavy,{...last,parts}]};
    const result=simulateRotation(input);
    const ticks=result.rows.filter(row=>row.derived==='绽放');
    expect(ticks).toHaveLength(1);
    const bloom=ticks[0],prior=result.rows[bloom.index-1];
    expect(bloom).toMatchObject({timeMs:prior.timeMs,startMs:prior.timeMs,chainMs:0,durationMs:0,targetCount:2,marks:prior.marks});
    expect(bloom.energy[0].hero-prior.energy[0].hero).toBeCloseTo(0.6299,3);
    expect(bloom.energy[0].pet-prior.energy[0].pet).toBeCloseTo(2.47,3);
    expect(prior.enemies.map((e,i)=>e.toughness-bloom.enemies[i].toughness)).toEqual([2,2]);
    expect(result.actions).toBe(4);
    expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(result.totalDamage);
  }
});

it('星临者满印触发随机后不再复制旧属性，星决末击可复制段间实际到账的印记',()=>{
  const m=character('199001');
  const echo=m.action('星鸣技');
  const supply={...m.action('跃击').parts![0],produce:{风:5}};
  const spend={...supply,consume:{风:1},produce:{}};
  expect(m.run(supply,echo,spend,echo).at(-1)?.marks.风).toBe(4);
  const ult=m.action('星决技');
  const parts=ult.parts!.map((p,i)=>i===2?{...p,produce:{雷:1}}:p);
  expect(m.run({...supply,produce:{光:1}},{...ult,parts}).at(-1)?.marks).toEqual({光:1,雷:2});
});

it('勇气之灵按四招独立计时，降临只产一次冰，换人、重召、旧轴与搜索共用同一时钟',async()=>{
  const m=character('108002'),ult=m.action('星决技');
  const plan=m.plans.find(p=>p.skillId==='10800213' && p.kind==='星决技')!;
  expect(ult.parts!.map(p=>p.component.key)).toEqual(['10800213:0']);
  const old=plan.parts.filter(p=>!p.component.mark && !p.component.markParent);
  expect(old).toHaveLength(5);
  const runner=createRotationRunner(m.input);
  expect(runner.step(ult).ok).toBe(true);
  const fork=runner.clone();
  const result=runner.finish(),rows=result.rows;
  const ticks=rows.filter(r=>r.derived==='勇气之灵');
  expect(ticks.slice(0,11).map(r=>r.timeMs)).toEqual([450,4517,6267,6267,6267,7234,12371,12491,12611,12731,12851]);
  expect(ticks.slice(1,5).map(r=>r.hit)).toEqual([1,2,3,4]);
  expect(ticks.map(r=>r.calculations![0].result.component.nativeElementId).slice(0,11))
    .toEqual([310963005,...Array(4).fill(310963001),310963003,...Array(5).fill(310963013)]);
  expect(ticks.at(-1)!.timeMs).toBeLessThan(40200);
  // 第四轮冰锥前两枚在寿命内，第三枚起已超过 40200ms。
  expect(ticks.slice(-2).map(r=>[r.timeMs,r.hit,r.hitTotal])).toEqual([[40073,1,5],[40193,2,5]]);
  expect(result.actions).toBe(1);
  expect(rows[0].marks).toEqual({});
  expect(ticks.every(r=>r.marks.冰===1 && !r.durationMs && !r.chainMs)).toBe(true);
  expect(m.run({...ult,parts:old}).map(r=>[r.timeMs,r.damage,r.marks])).toEqual(rows.map(r=>[r.timeMs,r.damage,r.marks]));
  expect(m.run(old[1])[0].skipped).toContain('勇气之灵');
  const paid=paymentVariants(plan).find(s=>s.parts?.some(p=>p.consume.冰))!;
  expect(simulateRotation({...m.input,strict:true,segments:[paid]}).completed).toBe(false);
  expect(fork.step({...paid,delayMs:3417}).ok).toBe(true);
  const replaced=fork.finish();
  expect(replaced.actions).toBe(2);
  expect(replaced.rows.filter(r=>r.derived==='勇气之灵').map(r=>r.timeMs)).toEqual([450,...ticks.map(r=>r.timeMs+3617)]);
  expect(replaced.rows.at(-1)?.marks.冰).toBe(1);
  const ally={...m.input.actors[0],index:1,heroId:'107002'};
  const energySoul={id:'1901020' as const,amount:3.2};
  const buffs={energySoul,stats:{totals:ally.panel,raw:ally.panel,bundles:[],axisSources:[]} as unknown as import('../../src/logic/stats').StatsResult};
  const input={...m.input,actors:[{...m.input.actors[0],energyInitial:100,buffs},{...ally,buffs}]};
  const step={...m.action('普攻').parts![0],actor:1,skillId:'10700201',durationMs:5000,chainMs:5000};
  const switched=createRotationRunner(input);
  switched.step({...ult,energyCost:100});
  switched.step(step);
  expect(switched.currentActor).toBe(1);
  const landing=switched.clone().finish().rows.find(r=>r.componentName.includes('降临'))!;
  // 降临在第15帧，正好是250ms换人边界；先结算该时刻的攻击，再交接主控。
  expect(landing.timeMs).toBe(450);
  expect(landing.energy[0].hero).toBe(3.2);
  expect(landing.energy[1].hero).toBe(0);
  const late=simulateRotation({...input,segments:[{...ult,energyCost:100,parts:old.map((part,i)=>i===1?{...part,delayMs:1}:part)},step]});
  const after=late.rows.find(r=>r.componentName.includes('降临'))!;
  expect(after.timeMs).toBe(451);
  expect(after.energy[1].hero).toBe(3.2);
  expect(switched.finish().rows.filter(r=>r.derived==='勇气之灵').map(r=>r.timeMs)).toEqual(ticks.map(r=>r.timeMs));
  expect(switched.currentActor).toBe(1);
  const hp=rows[0].damage+1;
  const wave={...m.input.waves[0],enemies:[{...m.input.waves[0].enemies[0],hp,maxHp:hp}]};
  const auto=await solveRotation({...input,auto:true,waves:[wave],actions:[{...ult,energyCost:100}]});
  expect(auto.solutions[0]).toMatchObject({order:[ult.id],killTimeMs:450,killed:true});
  const gap=simulateRotation({...input,segments:[ult],waves:[{...wave,gapMs:4000,enemies:[{...wave.enemies[0],hp:1}]},input.waves[0]]});
  expect(gap.rows.some(r=>r.componentName.includes('降临'))).toBe(false);
  expect(gap.rows.at(-1)?.marks.冰).toBeUndefined();
  expect(gap.rows[1].timeMs).toBe(4517);
});

it('未击杀时仍比较停手等降临与立即重召，允许延后重召保留旧召唤的攻击',async()=>{
  const m=character('108002'),ult=m.action('星决技');
  const once=simulateRotation({...m.input,segments:[ult],maxMs:450});
  const hit=once.rows[0].damage,landing=once.rows[1].damage;
  expect(landing).toBeGreaterThan(0);
  for(const maxMs of [450,649,650,651,899,900]){
    const input={...m.input,maxMs,strict:true};
    const all=[[ult],[ult,ult],[ult,ult,ult],[ult,{...ult,delayMs:50}],[ult,{...ult,delayMs:50},{...ult,delayMs:50}]].map(segments=>simulateRotation({...input,segments}));
    expect(all[0].totalDamage).toBe(hit+landing);
    expect(all[1].totalDamage).toBe(2*hit+Number(maxMs>=650)*landing);
    const best=(await solveRotation({...input,segments:[],actions:[ult],auto:true,beamWidth:4,maxResults:1})).solutions[0];
    expect(best.totalDamage,String(maxMs)).toBeGreaterThanOrEqual(Math.max(...all.filter(r=>r.completed).map(r=>r.totalDamage)));
    if(maxMs===450)expect(best).toMatchObject({order:[ult.id,`wait:50:${ult.id}`],totalDamage:hit*2+landing});
    expect(simulateRotation({...input,segments:best.segments}).totalDamage).toBe(best.totalDamage);
  }
});

it('勇气之灵降临产冰与灵子回能在同一毫秒可付，搜索不借用下一次施放的收入',async()=>{
  const m=character('108002'),ult=m.action('星决技');
  const plan=m.plans.find(p=>p.skillId==='10800213' && p.kind==='星决技')!;
  const paid=paymentVariants(plan).find(s=>s.parts?.some(p=>p.consume.冰))!;
  const actor=m.input.actors[0];
  const buffs={energySoul:{id:'1901020' as const,amount:3.2},stats:{totals:actor.panel,raw:actor.panel,bundles:[],axisSources:[]} as unknown as import('../../src/logic/stats').StatsResult};
  const input={...m.input,actors:[{...actor,buffs}],maxMs:650,strict:true};
  for (const pay of [paid,{...paid,energyCost:3.2},{...ult,id:'energy',energyCost:3.2,component:{...ult.component,ratio:1000},parts:undefined}]) {
    const order=[ult,{...pay,delayMs:250}];
    const r=simulateRotation({...input,segments:order});
    expect(r.completed).toBe(true);
    expect(simulateRotation({...input,segments:[ult,{...pay,delayMs:249}]}).completed).toBe(false);
    const result=await solveRotation({...input,auto:true,actions:[ult,pay]});
    const match=result.solutions.find(s=>s.order[1]===`wait:250:${pay.id}`);
    expect(match).toMatchObject({killTimeMs:650,totalDamage:r.totalDamage});
  }
  const owner={...actor,buffs,petResources:{speed:0,per20Seconds:2,afterCast:0,perMark:3,cooldown:0},petEnergyMax:5,petEnergyInitial:0};
  const mixed={...input,actors:[{...owner,petEnergyMax:7}],maxMs:20201};
  const spend:RotationSegment={...ult.parts![0],id:'pet',source:'pet',skillId:'pet',energyPool:'pet',energyCost:5,
    component:{...ult.component,spiritMoves:undefined},consume:{冰:1}};
  const runner=createRotationRunner(mixed);
  runner.step(ult);
  const petCost={...spend,energyCost:7};
  const delay=runner.incomeWait(petCost,20200,()=>runner.incomeEvents(20200));
  expect(delay).toBe(19801);
  expect(runner.clone().step({...petCost,delayMs:19800}).ok).toBe(false);
  expect(runner.step({...petCost,delayMs:19801}).ok).toBe(true);
  // 降临清波的这一击同时给冰和蓄能。下一次付款要等到新波可操作，预演不能消费原分支。
  const hp=m.run(ult)[0].damage+1;
  const wave={...input.waves[0],gapMs:300,enemies:[{...input.waves[0].enemies[0],hp,maxHp:hp}]};
  const cross=createRotationRunner({...input,waves:[wave,input.waves[0]],maxMs:950});
  cross.step(ult);
  const cost={...paid,energyCost:3.2};
  const waveDelay=cross.incomeWait(cost,950,()=>cross.incomeEvents(950));
  expect(waveDelay).toBe(550);
  expect(cross.timeMs).toBe(200);
  expect(cross.clone().step({...cost,delayMs:249}).ok).toBe(false);
  expect(cross.step({...cost,delayMs:waveDelay!}).ok).toBe(true);
  expect(cross.finish().rows.filter(r=>r.startMs===750).at(-1)?.marks.冰).toBe(0);
});

it('枫糖法阵分十秒结算，和木棺共享时间线；不重复产印、扣费或刷新连击',async()=>{
  const m=character('199008',2), ult=m.action('星决技');
  const runner=createRotationRunner(m.input);
  runner.step(ult);
  const branch=runner.clone();
  const result=runner.finish();
  expect(result.actions).toBe(1);
  expect(result.rows.filter(r=>r.derived==='法阵周期').map(r=>r.timeMs)).toEqual(Array.from({length:10},(_,i)=>1200+1000*i));
  expect(result.rows.filter(r=>r.derived==='连击爆炸').map(r=>r.timeMs)).toEqual([1117,1167,1217,1267,11117,11167,11217,11267]);
  expect(result.rows.at(-1)?.marks).toEqual({光:2,木:1});
  const firstOnly={...ult,parts:ult.parts!.slice(0,1)};
  expect(m.run(firstOnly).filter(r=>r.derived==='法阵周期')).toHaveLength(10);
  branch.step({...ult,delayMs:3000});
  expect(branch.finish().rows.filter(r=>r.derived==='法阵周期')).toHaveLength(13);
  expect(runner.finish()).toEqual(result);
  const hp=result.rows.filter(r=>r.timeMs===200).reduce((n,r)=>n+r.damage,0)+1;
  const waves=[{...m.input.waves[0],enemies:[{...m.input.waves[0].enemies[0],hp,maxHp:hp}]}];
  const auto=await solveRotation({...m.input,auto:true,actions:[{...ult,cooldownMs:24000,hitCooldownMs:24000}],waves});
  expect(auto.solutions[0]).toMatchObject({order:[ult.id],killTimeMs:1117,killed:true});
  const coffin=character('101014',0),echo=coffin.action('星鸣技');
  const input={...m.input,actors:[...m.input.actors,{...coffin.input.actors[0],index:1}],
    segments:[ult,{...echo,actor:1,parts:echo.parts!.map(p=>({...p,actor:1}))}]};
  const mixed=simulateRotation(input);
  expect(mixed.actions).toBe(2);
  expect(mixed.rows.filter(r=>r.derived==='法阵周期')).toHaveLength(10);
  expect(mixed.rows.filter(r=>r.derived==='木棺周期')).toHaveLength(18);
  expect(mixed.rows.every((r,i)=>!i || r.timeMs>=mixed.rows[i-1].timeMs)).toBe(true);
  expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(mixed.totalDamage);
});

it('枫糖继承连击逐击跟随，固定攻击取枫糖面板，爆炸共用十秒冷却并归枫糖',()=>{
  const m=character('199008',2), heavy=m.action('重击');
  const panel={1:3000,7:0,8:10000};
  const ally={...m.input.actors[0],name:'队友',heroId:'111001',index:1,panel,buffs:{stats:{raw:panel,totals:panel,whiteTotals:panel,effects:[],equipment:[],sets:[],affixLevels:{},axisSources:[],bundles:[],selfMods:{}}}};
  const part=character('111001').action('普攻').parts![0];
  const hit={...part,actor:1,panel,component:{...part.component,hits:2}};
  const input={...m.input,actors:[...m.input.actors,ally],segments:[heavy,hit,{...hit,delayMs:9350},{...hit,delayMs:13800}]};
  const runner=createRotationRunner(input);
  runner.step(heavy);
  const inherited=runner.beforeWait(hit);
  expect(inherited.triggerBoundary(1,'mapleBurst')).toBe(10200);
  expect(runner.triggerBoundary(0,'mapleBurst')).toBe(10200);
  expect(inherited.triggerBoundary(1,'abby')).toBeUndefined();
  const result=simulateRotation(input);
  const attacks=result.rows.filter(r=>r.actor===1);
  expect(attacks.map(r=>r.derived)).toEqual([undefined,'继承连击',undefined,'继承连击',undefined,'继承连击',undefined,'继承连击',undefined,undefined]);
  expect(attacks.map(r=>r.calculations![0].panel['1'])).toEqual([...Array(8).fill(3080),3000,3000]);
  const bursts=result.rows.filter(r=>r.derived==='连击爆炸');
  expect(bursts.map(r=>r.timeMs)).toEqual([1117,1167,1217,1267,11117,11167,11217,11267]);
  expect(bursts.every(r=>r.actor===0 && r.calculations![0].panel['1']<1200)).toBe(true);
  expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(result.totalDamage);
});

it('枫糖跟随真伤沿用命中前的暴击装备及自定义分支，首击不能预付下一层',()=>{
  const m=character('199008',1),heavy=m.action('重击'),basic=m.action('普攻');
  const panel={1:3000,7:5000,8:10000,229:0};
  const stats={raw:panel,totals:panel,whiteTotals:panel,effects:[],equipment:[],sets:[],affixLevels:{},
    axisSources:[{id:'1025',level:1,label:'暴击套装',text:''}],bundles:[],selfMods:{}};
  const actor={...m.input.actors[0],panel,buffs:{stats}};
  const effect={id:'attack',name:'暴击加攻',kind:'attack' as const,scope:'team' as const,value:20,stacks:3,durationMs:15000,
    trigger:{event:'critical' as const,action:'普攻' as const}};
  for(const effects of [[],[effect]]){
    const input={...m.input,actors:[actor],segments:[heavy,basic],effects};
    const r=simulateRotation(input);
    const hits=r.rows.filter(t=>t.segmentId===basic.parts![0].id||t.segmentId===basic.id).filter(t=>t.derived==='喵喵连击');
    // 真伤为3000×3%=90；一次暴击后3030×3%=90.9，自定义再加600得108.9。
    expect(hits.slice(0,2).map(h=>h.damage)).toEqual([90,effects.length?100:91]);
    expect(hits[1].calculations![0].outcomes!.map(o=>[o.probability,o.result.expected])).toEqual([[.5,90],[.5,effects.length?109:91]]);
    expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(r.totalDamage);
  }
});

it('卡塔露只有持盾后才能在末击实付，星鸣自身产地不能倒借',()=>{
  const {plans,action,run}=character('108005',0);
  const echo=plans.find(p=>p.kind==='星鸣技')!;
  const cost=paymentVariants(echo).find(s=>s.parts?.some(p=>p.consume.地))!;
  expect(cost).toBeDefined();
  const noShield=run(cost,cost);
  expect(noShield.filter(r=>r.type==='overload'&&!r.skipped)).toHaveLength(0);
  expect(noShield.at(-1)?.marks.地).toBe(2);
  const rows=run(action('重击'),cost,cost);
  expect(rows.filter(r=>r.type==='overload'&&!r.skipped)).toHaveLength(1);
  expect(rows.at(-1)?.marks.地).toBe(1);
});

it('米蒂三类闪电球均在两秒内逐次放电，可重叠、跨动作和独立击杀，不转移到下一波',async()=>{
  const m=character('108003',0);
  const full=m.action('重击',2);
  for(const [cast,count] of [[m.action('重击',1),6],[full,12],[m.action('精准防御'),12]] as const) {
    const [arrow,ball]=cast.parts!;
    const runner=createRotationRunner(m.input);
    runner.step(cast);
    const fork=runner.clone();
    const result=runner.finish();
    expect(result.actions).toBe(1);
    const ticks=result.rows.filter(r=>r.category==='闪电球');
    expect(ticks.map(r=>r.timeMs)).toEqual(Array.from({length:count},(_,i)=>200+Math.round(2000*(i+1)/count)));
    expect(ticks.map(r=>r.hit)).toEqual(Array.from({length:count},(_,i)=>i+1));
    expect(ticks.every(r=>r.segmentId===ball.id && r.durationMs===0 && r.hitTotal===count)).toBe(true);
    expect(m.run({...cast,parts:[arrow]}).map(r=>r.damage)).toEqual(result.rows.map(r=>r.damage));
    expect(m.run(ball)[0].skipped).toContain('闪电球');
    const delayed=m.run({...cast,parts:[arrow,{...ball,delayMs:750,produce:{雷:3}}]});
    expect(delayed.at(-1)).toMatchObject({timeMs:2950,marks:result.rows[0].marks});
    fork.step(cast);
    expect(fork.finish().rows.filter(r=>r.category==='闪电球')).toHaveLength(count*2);
    expect(runner.finish()).toEqual(result);
  }
  const [arrow]=m.run(full);
  const hp=arrow.damage+1;
  const one={...m.input.waves[0],enemies:[{...m.input.waves[0].enemies[0],hp,maxHp:hp}]};
  const solved=await solveRotation({...m.input,auto:true,actions:[{...full,cooldownMs:10000,hitCooldownMs:10000}],waves:[one]});
  expect(solved.solutions[0]).toMatchObject({order:[full.id],killTimeMs:367,totalDamage:hp});
  const two=simulateRotation({...m.input,segments:[full],waves:[one,...m.input.waves]});
  expect(two.totalDamage).toBe(hp);
  expect(two.rows).toHaveLength(2);
  const expiring=simulateRotation({...m.input,segments:[full],effects:[{id:'a',name:'增伤',kind:'damage',scope:'team',durationMs:1201,stacks:1,value:100}]});
  expect(expiring.rows[6].timeMs).toBe(1200);
  expect(expiring.rows[6].damage).toBeGreaterThan(expiring.rows[7].damage);
});

it('米蒂旧手填短轴缺少释放时钟，保留行末产印，放电不重复叠层',()=>{
  const m=character('108003',1), actor=m.input.actors[0];
  const program=compileAxisEffects([{id:'1900400',level:5,label:'飞行试验',text:''}]);
  const stats={raw:actor.panel,totals:actor.panel,whiteTotals:actor.panel,effects:[],equipment:[],sets:[],affixLevels:{},axisSources:[],bundles:[],selfMods:{}};
  const echo=m.action('星鸣技');
  const full=m.action('重击',2);
  for(const 雷 of [1,2]) {
    const start={...echo,parts:echo.parts!.map((part,i)=>({...part,produce:{雷:i===0?雷:0}}))};
    const result=simulateRotation({...m.input,actors:[{...actor,buffs:{stats,program}}],segments:[start,full]});
    const ticks=result.rows.filter(r=>r.category==='闪电球');
    expect(result.actions).toBe(2);
    expect(ticks).toHaveLength(36);
    expect(ticks.map(r=>r.timeMs)).toEqual(Array.from({length:36},(_,i)=>400+Math.round(2000*(1+Math.floor(i/3))/12)));
    expect(ticks.every(r=>(r.calculations![0].panel['58']??0)===(雷===2?1680:0))).toBe(true);
    expect(ticks.at(-1)?.marks.雷).toBe(雷+1);
  }
});

it('米蒂蓄电只消耗一次，枫糖跟随真伤不回流，寒悠悠焰火只在命中后的窗口内引爆',()=>{
  const m=character('108003');
  const full=m.action('重击',2);
  const electric=m.run(m.action('星鸣技'),full,full);
  expect(electric.filter(r=>r.category==='闪电球')).toHaveLength(48);
  expect(electric.at(-1)?.marks.雷).toBe(2);
  const maple=character('199008');
  const combo=maple.run(maple.action('重击'),maple.action('普攻'));
  expect(combo.filter(r=>r.derived==='连击爆炸')).toHaveLength(4);
  expect(combo.filter(r=>r.derived==='喵喵连击')).toHaveLength(combo.filter(r=>r.type==='normal').length);
  const fire=character('101003');
  const heavy=fire.action('重击');
  const detonations=fire.run(heavy,fire.action('星鸣技'),heavy,{...heavy,delayMs:10000});
  expect(detonations.filter(r=>r.derived==='焰火引爆')).toHaveLength(5);
});

it('红宝石实耗弹药，源千代鬼手实耗业火，分支不会互相扣费',()=>{
  const ruby=character('103002',0);
  const first=ruby.action('普攻',1),reload=ruby.action('重击');
  expect(ruby.run(first)[0].skipped).toContain('弹药');
  const runner=createRotationRunner(ruby.input);
  runner.step(reload);
  const fork=runner.clone();
  expect(runner.step(first).ok).toBe(true);
  expect(runner.step(ruby.action('普攻',2)).ok).toBe(false);
  expect(fork.step(first).ok).toBe(true);
  const ghost=character('104001',0);
  const basic=ghost.action('普攻');
  const hands=(rows:ReturnType<typeof ghost.run>)=>rows.filter(r=>r.componentName.includes('鬼手') && !r.skipped);
  expect(hands(ghost.run(basic))).toHaveLength(0);
  expect(hands(ghost.run(ghost.action('星鸣技'),basic))).toHaveLength(7);
  const third=basic.parts!.findIndex(p=>p.component.ghostHand==='third');
  const repeated={...basic,parts:[...basic.parts!.slice(0,third),...Array(5).fill(basic.parts![third])]};
  const rows=ghost.run(ghost.action('星决技'),repeated);
  expect(hands(rows)[0].marksBefore?.暗).toBe(2);
  expect(hands(rows).map(r=>r.calculations![0].result.component.nativeElementId)).toEqual([104001586,104001609,104001610,104001589,104001622,104001622]);
  expect(rows.filter(r=>r.skipped?.includes('连按'))).toHaveLength(1);
});

it('佩佩四段强化使用独立播放器，施放前持有两枚同属性印记才引爆，切换后不能跳段',()=>{
  const m=character('101008',0);
  const full=4550+3383+5783+5917;
  const durations=new Map(m.skills.flatMap(s=>s.damage.filter(d=>d.balanceStage).map(d=>[d.key,componentDuration(d,data.skills['10100843'])])));
  const plans=buildCastPlans(0,m.skills,key=>({actor:0,ownerName:'佩佩',source:'hero',skillId:key.split(':')[0],skillTitle:'技能',panel:m.input.actors[0].panel,
    heroLevel:100,selfMods:{},durationMs:durations.get(key)??200,chainMs:durations.get(key)??200,energyCost:0,energyPool:'hero',cooldownMs:0}),()=>({}));
  const stages=plans.filter(p=>p.segment.component.balanceStage).map(p=>p.segment);
  expect(stages.map(p=>p.durationMs)).toEqual([4550,3383,5783,5917]);
  expect(stages.reduce((n,p)=>n+p.chainMs!,0)).toBeCloseTo(full);
  const echo=m.action('星鸣技');
  const rows=m.run(echo,echo,...stages);
  expect(rows.at(-1)?.timeMs).toBe(400+917+917+1517+500+1417);
  expect(rows.filter(r=>r.componentName.includes('引爆'))).toHaveLength(4);
  expect(rows.at(-1)?.marks.地).toBe(2);
  expect(m.run(echo,m.action('星决技')).filter(r=>r.componentName.includes('引爆'))).toHaveLength(1);
  expect(m.run(echo,{...stages[0],delayMs:15000}).at(-1)?.skipped).toContain('阴阳聚气');
  const ally={...m.input.actors[0],index:1,heroId:'111001'};
  const result=simulateRotation({...m.input,actors:[...m.input.actors,ally],segments:[echo,stages[0],{...m.action('跃击').parts![0],actor:1},stages[1],stages[0]]});
  expect(result.rows.filter(r=>r.skipped).map(r=>r.skipped)).toEqual(['强化重击需按顺序续接']);
  expect(result.rows.at(-1)?.damage).toBeGreaterThan(0);
});

it('法兰塔星鸣从末次命中计时，二、三段各自支付，一定弦最多两轮',()=>{
  const m=character('111001',0), echo=m.action('星鸣技');
  const parts=echo.parts!.map((p,i,rows)=>i===rows.length-1?{...p,delayMs:2500}:p);
  const attacks=m.plans.filter(p=>p.kind==='追击').map(p=>paymentVariants(p));
  const chase=attacks.map(list=>list.find(a=>a.parts!.some(p=>p.consume.风))??list[0]);
  const rows=m.run({...echo,parts},...chase,chase[0]);
  expect(rows.filter(r=>r.type==='overload' && !r.skipped)).toHaveLength(2);
  expect(rows.at(-1)?.marks.风).toBe(0);
  expect(rows.at(-1)?.skipped).toContain('追击需要');
  expect(m.run({...echo,parts},{...chase[0],delayMs:2000}).at(-1)?.skipped).toContain('追击需要');
  const upgraded=character('111001',1);
  const cycle=[0,1,2].map(i=>upgraded.action('追击',i));
  expect(upgraded.run(upgraded.action('星决技'),...cycle,...cycle,cycle[0]).filter(r=>r.skipped)).toHaveLength(1);
});

it('法兰塔追击必须顺序衔接，涂山小玉强化普攻受结缘窗口限制',()=>{
  const wing=character('111001',0);
  const chase=[0,1,2].map(i=>wing.action('追击',i));
  expect(wing.run(chase[1])[0].skipped).toBeTruthy();
  expect(wing.run(wing.action('普攻'),...chase).some(r=>r.skipped)).toBe(false);
  const bond=character('101010');
  const enhanced=bond.action('普攻',1);
  expect(bond.run(enhanced).some(r=>r.damage)).toBe(false);
  expect(bond.run(bond.action('星决技'),enhanced).at(-1)?.damage).toBeGreaterThan(0);
});

it('兰香子木棺每三秒一轮，升级不刷新时钟，分支与原始施放互不修改', async () => {
  const hero = heroes['101014'], panel = {1:1000,7:0,8:10000};
  const parsed = compileSkills('101014',hero,{},bundle,2);
  const plans = buildCastPlans(0,parsed,key => ({actor:0,ownerName:hero.name,source:'hero',skillId:key.split(':')[0],skillTitle:hero.name,
    durationMs:1000,chainMs:1000,panel,heroLevel:100,selfMods:{},energyCost:0,cooldownMs:0,energyPool:'hero'}),() => ({}));
  const echo = plans.find(p => p.kind === '星鸣技')!.segment, ult = plans.find(p => p.kind === '星决技')!.segment;
  expect(echo.parts!.every(p => p.component.summonCast)).toBe(true);
  const before = JSON.stringify(ult);
  const input = {segments:[echo],actors:[{index:0,heroId:'101014',name:hero.name,grade:2,level:100,panel,selfMods:{},energyInitial:0}],
    effects:[],data,waves:[{id:'w',name:'测试',gapMs:0,enemies:[{id:'e',name:'目标',category:'普通',elements:['无'],level:100,hp:1e8,maxHp:1e8,
      defense:0,resistance:0,elementResistance:0,toughness:0,toughnessMax:0,canBreak:false,broken:false,brokenUntil:0,enraged:false}]}]};
  const runner = createRotationRunner(input);
  runner.step(echo);
  const branch = runner.clone();
  branch.step({...ult,delayMs:3000});
  const base = runner.finish(), upgraded = branch.finish();
  const ticks = base.rows.filter(r => r.derived === '木棺周期');
  expect(ticks).toHaveLength(18);
  expect([...new Set(ticks.map(r => r.timeMs))]).toEqual([4000,7000,10000,13000,16000,19000]);
  expect(base.actions).toBe(1);
  expect(base.rows.filter(r => r.derived === '木棺冲击')).toHaveLength(2);
  expect(upgraded.actions).toBe(2);
  expect(upgraded.rows.at(-1)?.timeMs).toBe(19000);
  expect(upgraded.rows.filter(r => r.derived === '木棺周期')).toHaveLength(3+5*14);
  expect(upgraded.rows.at(-1)?.energy[0].hero).toBe(12);
  expect(upgraded.rows.at(-1)?.marks.冰).toBe(4);
  expect(upgraded.rows.some(r => r.componentName.includes('星决召唤'))).toBe(false);
  expect(JSON.stringify(ult)).toBe(before);
  expect(simulateRotation({...input,segments:[echo,{...ult,delayMs:3000}],collectRows:false}).totalDamage).toBe(upgraded.totalDamage);
  const hit = {...echo.parts![0],id:'hit',skillId:'other',kind:'普攻',produce:{},consume:{},component:{...echo.parts![0].component,
    key:'other',category:'普攻',name:'普通攻击',summon:false,summonCast:false,coffinCycles:undefined,coffinWave:undefined,hits:1}};
  const delayed = simulateRotation({...input,segments:[echo,ult,{...hit,parts:[hit,{...hit,delayMs:6500}]}]});
  const direct = delayed.rows.filter(row=>row.segmentId==='hit');
  expect(direct.map(row=>row.timeMs)).toEqual([3000,9500]);
  expect(direct[1].marksBefore?.冰).toBe((direct[0].marks.冰??0)+1);
  expect(delayed.rows.filter(r=>r.derived==='木棺周期')).toHaveLength(6*14);
  expect(delayed.rows.every((r,i,rows)=>i===0 || rows[i-1].timeMs<=r.timeMs)).toBe(true);
  const hp = base.rows.filter(r=>r.timeMs===1000).reduce((n,r)=>n+r.damage,0)+1;
  const waves = [{...input.waves[0],gapMs:4000,enemies:[{...input.waves[0].enemies[0],hp,maxHp:hp}]}];
  const gap = simulateRotation({...input,waves:[...waves,input.waves[0]]});
  expect([...new Set(gap.rows.filter(r=>r.derived==='木棺周期').map(r=>r.timeMs))]).toEqual([4000,10000,13000,16000,19000]);
  const auto = await solveRotation({...input,auto:true,segments:[],actors:[{...input.actors[0],energyInitial:100}],actions:[{...echo,energyCost:100}],waves});
  expect(auto.solutions[0]).toMatchObject({killed:true,killTimeMs:4000,order:[echo.id],totalDamage:hp});
  expect(runner.finish()).toEqual(base);
});

it('逐角色核对排轴技能目录：每档可编译、键不重复，合击独立，不使用外部命中轨道', () => {
  const errors: string[] = [];
  for (const [id, hero] of Object.entries(heroes)) for (const level of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    try {
      const levels = Object.fromEntries(hero.skills.map(s => [s.id, Math.min(level, s.levels.length)]));
      const parsed = compileSkills(id, hero, levels, bundle, level % 2 ? 0 : 6);
      const rows = parsed.flatMap(s => s.damage);
      const byKey = new Map(rows.map(d => [d.key, d]));
      if (byKey.size !== rows.length) throw Error('重复动作键');
      for (const d of rows) {
        if (!Number.isFinite(d.ratio) || !Number.isFinite(d.hits)) throw Error('非法数值');
        if(d.nativeHits) {
          expect(d.hitFrames).toEqual(d.nativeHits.map(h=>h[0]));
          expect(d.hits).toBe(d.nativeHits.length);
          expect(d.nativeHits.reduce((n,h)=>n+h[2],0)).toBeCloseTo(d.ratio*d.hits,7);
          for(const [,el] of d.nativeHits) {
            if(d.key==='10800212:0') {
              expect(bundle.formulas!.elements[el].weakBreak).toBe(0);
              expect(data.weakBreak[el]??0).toBe(0);
            } else expect(data.weakBreak[el]).toBeGreaterThan(0);
          }
        } else if (d.finalElement) {
          expect(d.hitFrames).toBeUndefined();
          expect(d.hitEvidence).toBe('ratio');
          expect(d.hitPlayer).toBe(d.hits===8?0:1);
          expect(d.finalElement.formula.baseRatio).toBe(d.formula?.baseRatio);
        } else if (d.hitPlayer !== undefined) {
          expect(d.hitFrames).toHaveLength(d.hits);
          expect(d.hitEvidence).toBe('windows');
          expect(d.hitFrames!.every(f=>f>0 && f<=data.skills[d.nativeSkillId!].frames)).toBe(true);
        } else if (d.hitFrames || d.hitEvidence==='windows') {
          const expected=contactFrames[d.nativeSkillId!]?.[d.nativeElementId!]?.frames;
          if (!expected || expected!==d.hitFrames || expected.length!==d.hits || d.hitEvidence!=='windows') throw Error(`轨道与组件不符 ${d.key}`);
        }
      }
      for (const [key, group] of Object.entries(equalHitGroups)) if (key.startsWith(id)) {
        const parts = rows.filter(d => d.block === key);
        expect(parts.map(d => d.nativeElementId)).toEqual(group.elements);
        expect(parts.reduce((n, d) => n + d.hits, 0)).toBe(9);
        expect(parts.every(d => d.hitEvidence === 'windows' && d.sourceText.includes('判定起始帧'))).toBe(true);
        expect(parts.map(d=>d.hits)).toEqual(key==='10700312:0'?[5,1,3]:[5,4]);
      }
      if (id === '101007' || id === '101010') expect(rows.filter(d => d.block === `${id}01:0`).every(d => d.hits < 30)).toBe(true);
      const plans = buildCastPlans(0, parsed, key => {
        const component = byKey.get(key)!;
        const skillId = key.split(':')[0];
        const durationMs = (data.skills[component.nativeSkillId ?? skillId]?.seconds ?? 1) * 1000;
        return { actor: 0, ownerName: hero.name, source: 'hero', skillId, skillTitle: hero.name,
          durationMs, chainMs: durationMs, panel: {}, heroLevel: 100, selfMods: {}, energyCost: 0, cooldownMs: 0, energyPool: 'hero' };
      }, skill => ({cooldownSeconds:heroCosts[skill.id]?.cooldownMs/1000,energyCost:heroCosts[skill.id]?.energyCost,heals:skill.heal.length>0}));
      if (!plans.some(p => p.auto && p.kind === '普攻')) throw Error('无普攻');
      const carry=hero.skills.find(s=>s.kind==='星携技')!;
      const page=plans.filter(p=>p.skillId===carry.id);
      for(const kind of ['极限反击',carry.levels[0].description.includes('【精准防御】')?'精准防御':'完美招架']) {
        const actions=page.filter(p=>p.kind===kind);
        if(!actions.length || actions.some(p=>p.cooldownMs || p.hitCooldownMs || p.energyCost || p.segment.heals || p.auto)) {
          throw Error(`${kind} 费用或归属不符：${page.map(p=>p.kind)}`);
        }
      }
      if(page.some(p=>p.kind==='星携技' && p.cooldownMs!==heroCosts[carry.id].cooldownMs)) throw Error('星携冷却被覆盖');
      for(const row of rows) if(row.mark && !plans.some(p=>p.parts.some(part=>part.componentKey===row.key))) throw Error(`没有施放动作可使用 ${row.key}`);
      const joints = plans.filter(p => p.kind === '星结合击');
      if (joints.length !== 1 || joints[0].skillId !== `${id}26`) throw Error(`合击归属 ${joints.map(p => p.skillId)}`);
      for (const plan of plans) if (plan.parts.some(p => p.component.mark && p.component.category !== plan.kind)) throw Error('印记挂错动作');
    } catch (error) { errors.push(`${id} Lv${level}: ${error}`); break; }
  }
  expect(errors).toEqual([]);
}, 30000);

it('差额可由多组混合补齐时不擅自放大单段；仅接受唯一整数解', () => {
  expect(uniqueExtraHits([3, 5, 10, 20], 243)).toBeUndefined();
  expect(uniqueExtraHits([8, 10, 16, 20], 264)).toBeUndefined();
  expect(uniqueExtraHits([6, 10], 16)).toEqual([1, 1]);
  expect(uniqueExtraHits([6, 10], 30)).toBeUndefined();
  expect(uniqueExtraHits([6, 10], 13)).toBeUndefined();
  expect(uniqueExtraHits([31.5], 126.5)).toEqual([4]);
});

it('按 4.2.1 校验共用技能、定弦与克制方向', () => {
  expect(combatVersion).toBe('4.2.1');
  expect(data.source).toMatchObject({ exportVersion: combatVersion, sharedHash });
  expect(Object.keys(heroCosts)).toHaveLength(144);
  expect(heroCosts['10700113']).toEqual({ cooldownMs: 0, energyCost: 100 });
  expect(heroGrades['107001'][4].description).toContain('消耗1枚木印记');
  expect(heroGrades['107001'][3].attributes).toEqual({ 53: 600, 229: 40 });
  expect(elementAdvantage('风', ['冰', '地'])).toBe(2);
  expect(elementAdvantage('风', ['木', '木'])).toBe(-1);
  expect(elementAdvantage('光', ['暗'])).toBe(1);
  expect(elementAdvantage('暗', ['光'])).toBe(1);
});

it('按图鉴物种读取特技与合击槽，共用技能保留各自升级表', () => {
  expect(data.petEnergy!['50000102'].cooldownMs).toBe(18000);
  expect(Object.keys(data.joint!.pets)).toHaveLength(216);
  expect(data.joint!.pets['500297']).toMatchObject({ skillId: '50002305', techniqueId: '50002304' });
  expect(data.joint!.pets['500298']).toMatchObject({ skillId: '50002415', techniqueId: '50002404' });
  expect(data.joint!.pets['500544'].levels).toEqual([1]);
  for (const [id, pet] of Object.entries(data.joint!.pets)) {
    expect(petSkills[id]).toMatchObject({ technique: pet.techniqueId, joint: pet.skillId });
    expect(data.petTechniques![pet.techniqueId]).toHaveLength(5);
    expect(data.petEnergy![pet.techniqueId].max).toBeGreaterThan(0);
  }
  expect(Object.keys(data.joint!.skills)).toHaveLength(214);
  expect(data.oneBreak).toHaveLength(238);
  for (const spec of Object.values(data.joint!.skills)) expect(data.oneBreak).toContain(spec.elementId);
  expect(data.oneBreak).toContain(107001148);
  expect(data.oneBreak).not.toContain(107001244);
  expect(Object.values(data.petTechniques!).flat()).toHaveLength(1070);
  for (const tiers of Object.values(data.petTechniques!)) for (const { parts } of tiers) for (const p of parts) {
    expect(p.ratio).toBeGreaterThan(0);
    expect(Number.isInteger(p.hits) && p.hits > 0).toBe(true);
  }
  expect(data.petTechniques!['50000102'][4].parts[0]).toMatchObject({ hits: 18, ratio: 116.3, nativeElementId: 500001032 });
  expect(data.weakBreak['500001032']).toBe(580);
  expect(data.petTechniques!['50000702'][4].parts[0]).toMatchObject({ hits: 3, ratio: 618.5 });
  expect(data.petTechniques!['50003801'][4].parts.map(p => [p.hits, p.ratio])).toEqual([[2, 324.2], [1, 972.5]]);
  expect(data.petTechniques!['50000202'][4]).toMatchObject({ parts: [], gain: { 水: 1 } });
  expect(heroCosts['10400121'].cooldownMs).toBe(24000);
  expect(data.enemyPhases!['400121']).toMatchObject({ breakDurationMs: 11000, joint: { points: [7000], toughnessRate: 8000 } });
  expect(data.enemyPhases!['400084'].breakDurationMs).toBe(19000);
  expect(data.enemyPhases!['400094'].joint).toEqual(data.enemyPhases!['400084'].joint);
  expect(data.enemyPhases!['400093'].joint?.points).toEqual([6000]);
  expect(data.enemyPhases!['400068'].joint).toBeUndefined();
  expect(data.enemyPhases!['400121'].rageStages[0].description).not.toContain('吸血');
});
