import { expect, it } from 'vitest';
import { read } from '../combat/fixtures/data';
import { defaultPetBuild, type PetBuildData } from '../../src/logic/petBuild';
import { evaluatePetTechnique, petOutputPanel } from '../../src/logic/petOutput';
import { petTeamBuffs, petTechniques, type PetSkillsMap } from '../../src/logic/team';
import { techniqueParts } from '../../src/combat/rules/petHits';
import { petResourceRules } from '../../src/combat/rules/petConditions';
import { buildRotationPetBuffs } from '../../src/rotation/buffs';
import { petCombatTriggers } from '../../src/rotation/petCombat';
import { createRotationRunner, simulateRotation } from '../../src/rotation/engine';
import { buildCastPlans, paymentVariants } from '../../src/rotation/casts';
import { constructPetParsed } from '../../src/rotation/team';
import { parseAxisShare } from '../../src/logic/axis';
import { solveRotation } from '../../src/rotation/solve';
import { gateRoll, periodicStacks, remainingOutcomes, reserveNewStacks, targetTags, type TagTrial } from '../../src/rotation/periodic';
import type { RotationActorBuild, RotationData, RotationSegment } from '../../src/rotation/types';
import type { ParsedSkill } from '../../src/logic/skills';
import type { StatsResult } from '../../src/logic/stats';

const pets:PetSkillsMap=read('pet-skills'),builds:PetBuildData=read('pet-builds'),data:RotationData=read('rotation');
const foe={id:'e',name:'同一目标',category:'普通',elements:['无'],level:100,defense:1000,hp:1e9,maxHp:1e9,toughness:0,toughnessMax:0,
  canBreak:false,broken:false,brokenUntil:0,enraged:false,resistance:0,elementResistance:0};
const target={...foe,advantage:0,suppression:true,enemyCategory:foe.category,enemyElements:foe.elements};
function sample(id:string,level=100,innate:string|null=null,shinyFactor:string|null=null,learned:string[]=[]) {
  const profile=builds.pets[id], pet=pets[id];
  const build={...defaultPetBuild(profile),level,innate,shiny:!!shinyFactor,shinyFactor,learned};
  const panel=petOutputPanel(builds,id,build)!;
  const skill=petTechniques(pet,panel.level)[0];
  const damage=techniqueParts(skill);
  const parsed:ParsedSkill={id:skill.id,title:skill.title,kind:'特技',level:skill.descriptions[0].length,description:'',damage,heal:[]};
  const setup=buildRotationPetBuffs(0,{heroId:'107001',level:100,pet:id,petBuild:build,equipment:[],grade:0},pets,builds,['风'],{},parsed);
  const actor:RotationActorBuild={index:0,name:'测试',panel:{},selfMods:{},level:100,
    petCombat:{skill:skill.id,level:parsed.level,elements:pet.element.split('/'),traits:profile.traits,factors:panel.factors,
      base:panel.base,opening:{attributes:{},allElement:0}},
    buffs:{stats:{raw:{},totals:{},bundles:[]} as unknown as StatsResult,static:setup.static,
      triggers:[...setup.triggers,...petCombatTriggers(0,skill.id,profile.traits,panel.factors)]}};
  const parts=damage.map((component):RotationSegment=>({id:component.key,componentKey:component.key,skillId:skill.id,skillTitle:skill.title,actor:0,
    component,panel:panel.totals,heroLevel:panel.level,consume:{},produce:{},delayMs:0,targets:1,durationMs:1000,cooldownMs:0,source:'pet'}));
  const action={...parts[0],parts};
  const input={segments:[action],actors:[actor],waves:[{id:'w',name:'第一波',gapMs:0,enemies:[foe]}],effects:[],data};
  return {input,action,actor,build,pet,skill,panel};
}

function realCast(id:string,build:ReturnType<typeof sample>['build']){
  const {parsed,meta}=constructPetParsed(0,{heroId:'107001',grade:0,level:100,equipment:[],pet:id,petBuild:build},pets,builds,data,{});
  const [plan]=buildCastPlans(0,parsed,key=>({...meta.get(key)!,energyCost:0,cooldownMs:0}),()=>({}));
  return paymentVariants(plan);
}

it('两页逐档对照全部直伤奇波的首发期望，排轴另结算命中时已有生命差的收割',()=>{
  const mismatches:string[]=[];
  let count=0;
  for (const id of Object.keys(builds.pets)) for (const level of [1,21,41,61,81]) {
    const {input,action,build,pet}=sample(id,level);
    if (!action.parts.length) continue;
    count++;
    const expected=evaluatePetTechnique(builds,id,pet,build,()=>target,{attributes:{},allElement:0,facts:{elapsed:0}});
    const real={...input,segments:[realCast(id,build)[0]]};
    const result=simulateRotation(real);
    const actual=result.rows.filter(r=>!r.componentName.startsWith('收割')).reduce((n,r)=>n+r.damage,0);
    if (actual!==expected.total) mismatches.push(`${id}@${level}:${actual}/${expected.total}`);
    expect(simulateRotation({...real,collectRows:false}).totalDamage).toBe(result.totalDamage);
  }
  expect(count).toBe(900);
  expect(mismatches).toEqual([]);
});

it('先制之牙、机灵可爱、利落与稳健按各击时间跨过入战和入场边界',()=>{
  for(const [id,innate,start,offsets,label,active] of [
    ['500020',null,15467,[450,533,617],'先制之牙',[true,false,false]],
    ['500517',null,14000,[...Array(8).fill(650),2333],'机灵可爱',[...Array(8).fill(true),false]],
    ['500186','532056',14433,[417,450,500,533,567,600,817,883,950],'利落',[true,true,true,true,false,false,false,false,false]],
    ['500025','532062',0,[383,583,783,983,1183,1383],'稳健',[true,true,true,true,true,true]],
    ['500025','532062',9417,[383,583,783,983,1183,1383],'稳健',[false,false,true,true,true,true]],
    ['500025','532062',14017,[383,583,783,983,1183,1383],'稳健',[true,true,true,true,false,false]],
  ] as const){
    const {input,build,pet,panel}=sample(id,100,innate);
    const direct=evaluatePetTechnique(builds,id,pet,build,()=>target,{allElement:0,attributes:{},facts:{elapsed:start/1000}});
    const run=simulateRotation({...input,segments:[{...realCast(id,build)[0],delayMs:start}]});
    const hits=run.rows.filter(r=>r.type==='normal'&&!r.derived);
    expect(hits.map(h=>h.timeMs-start),id).toEqual(offsets);
    expect(direct.parts.flatMap(p=>Array(p.component.hits).fill(p.outcomes[0].labels.some(s=>s.startsWith(label)))),id).toEqual(active);
    for(const [i,r] of hits.entries()){
      const value=r.calculations![0].panel;
      if(id==='500020')expect(value[29]??0).toBe((panel.totals[29]??0)+(active[i]?4000:0));
      else expect(value[1],id).toBeCloseTo(panel.totals[1]+panel.base[1]*(active[i]?id==='500517'?.14:.05:0),6);
    }
    expect(direct.total,id).toBe(run.totalDamage);
  }
});

it('无拘无束在三秒后的首次更新赋予奇波与搭档风伤，后续每三秒续期',()=>{
  for(const id of ['500054','500055','500056']){
    const {input,build,pet,panel}=sample(id,100,'536017');
    const cast=realCast(id,build)[0];
    for(const delayMs of [0,2100,6000]){
      const rows=simulateRotation({...input,segments:[{...cast,delayMs}]}).rows.filter(t=>!t.derived&&t.type==='normal');
      const direct=evaluatePetTechnique(builds,id,pet,build,()=>target,{allElement:0,attributes:{},facts:{elapsed:delayMs/1000}});
      expect(rows.length).toBeGreaterThan(0);
      const active=rows.map(t=>t.timeMs>3000);
      expect(direct.parts.filter(p=>p.component.type==='normal'&&!p.component.secondary).flatMap(p=>Array(p.component.hits).fill(p.outcomes[0].labels.includes('无拘无束')))).toEqual(active);
      for(const [i,r] of rows.entries())expect(r.calculations![0].panel[53]??0).toBe((panel.totals[53]??0)+(active[i]?2000:0));
    }
    expect(input.actors[0].buffs?.static.find(b=>b.name.includes('无拘无束'))?.beginsMs).toBe(3001);
  }
});

it('幸运持续十秒，到期后的种子、燃烧区域与球形闪电回到无增幅分支',()=>{
  for(const [id,stop,total] of [['500819',1317,4],['500820',2417,5],['500085',2400,10],['500249',5017,40]] as const){
    const {input,pet,build}=sample(id,100,null,'533824');
    const out=evaluatePetTechnique(builds,id,pet,build,()=>target);
    const ticks=simulateRotation({...input,segments:[realCast(id,build)[0]]}).rows.filter(r=>r.derived==='奇波周期');
    const groups=out.parts.filter(p=>!p.component.secondary&&p.component.petStage===(id==='500819'||id==='500820'?0:1));
    expect(ticks).toHaveLength(total);
    const expected=ticks.map(t=>t.timeMs>=stop&&t.timeMs<stop+10000?2:1);
    expect(ticks.map(t=>t.calculations![0].outcomes?.length??1),id).toEqual(expected);
    expect(groups.flatMap(g=>Array(g.component.hits).fill(g.outcomes.length)),id).toEqual(expected);
    expect(groups.reduce((n,g)=>n+g.damage,0)).toBe(ticks.reduce((n,t)=>n+t.damage,0));
  }
});

it('宝箱怪首跳挂毒只带首层心理阴影，蒜绒和蒜鸟烟雾按末击后接触估算',()=>{
  for(const id of ['500602','500896','500897']){
    const {input,pet,build}=sample(id,100,null,null,['531019']);
    const out=evaluatePetTechnique(builds,id,pet,build,()=>target);
    const poison=out.parts.filter(p=>p.component.name==='中毒');
    expect(poison).toHaveLength(id==='500897'?3:1);
    for(const [i,part] of poison.entries())for(const {result:entry} of part.outcomes){
      expect(entry.breakdown.element).toBeCloseTo(1-(i+1)*0.005,6);
      expect(entry.breakdown.generic).toBeCloseTo(id!=='500602'&&i===poison.length-1?1.02:1,6);
    }
    const r=simulateRotation({...input,segments:[realCast(id,build)[0]]});
    expect(r.rows.filter(t=>t.componentName==='中毒').reduce((n,t)=>n+t.damage,0)).toBe(poison.reduce((n,p)=>n+p.damage,0));
    expect(r.totalDamage).toBe(out.total);
  }
});

it('逐击独立枚举首次快照、刷新前跳伤及到期，排轴保留完整时钟与时限前缀',()=>{
  for(const [id,name,times,step,ticks,chance,limit] of [
    ['500897','中毒',[2133,3017,3917],1000,30,1499/10000,9],
    ['500131','裂伤',[467,533,600,1033,1117,1483,1550,2333,2483,2533,2583],1000,30,0.5,3],
    ['500813','燃烧',[517,650,783,1000,1150,1300,1883,2000,2050,2100],1000,16,999/10000,1],
    ['500096','诅咒',Array.from({length:10},(_,i)=>333+270*i),2000,5,2999/10000,1],
    ['500096','诅咒 · 结束',Array.from({length:10},(_,i)=>333+270*i),10000,1,2999/10000,1],
  ] as const){
    const {input,build}=sample(id,100,null,null,['531019']);
    const action=realCast(id,build)[0];
    const config={...input,segments:[action]};
    if(limit===3)for(const p of action.parts??[action])p.panel={...p.panel,7:5000};
    const expected=new Map<string,number>();
    for(let mask=1;mask<2**times.length;mask++){
      const success=times.filter((_,i)=>mask&(1<<i));
      const weight=chance**success.length*(1-chance)**(times.length-success.length);
      for(const [i,start] of success.entries()){
        if((limit>1||id==='500096')&&i)break;
        const end=limit>1?success[success.length-1]+ticks*step:id==='500096'?start+ticks*step:Math.min(start+ticks*step,success[i+1]??Infinity);
        for(let at=start+step;at<=end;at+=step){
          const layer=Math.min(limit,success.filter(t=>t<at).length);
          const key=`${at}:${start}:${layer}`;
          expected.set(key,(expected.get(key)??0)+weight);
        }
      }
    }
    const result=simulateRotation(config);
    const actual=new Map<string,number>();
    for(const row of result.rows.filter(r=>r.componentName===name)){
      const calc=row.calculations![0];
      for(const o of calc.outcomes!){
        const key=`${row.timeMs}:${calc.snapshotMs}:${o.layers??1}`;
        actual.set(key,(actual.get(key)??0)+o.probability);
      }
    }
    expect([...actual.keys()].sort(),id).toEqual([...expected.keys()].sort());
    for(const [key,p] of expected)expect(actual.get(key),`${id}:${key}`).toBeCloseTo(p,10);
    for(const maxMs of [times[0]+step-1,times[0]+step,times[0]+step*ticks,times[times.length-1]+step*ticks]){
      const prefix=simulateRotation({...config,maxMs,collectRows:false});
      expect(prefix.totalDamage,id).toBe(result.rows.filter(r=>r.timeMs<=maxMs).reduce((n,r)=>n+r.damage,0));
    }
  }
});

it('钢尾满暴首跳只读一层风舞，零暴无裂伤，首跳可提前清波且不转移',async()=>{
  const {input,build,panel}=sample('500306');
  const action=realCast('500306',build)[0];
  const parts=action.parts??[action];
  for(const p of parts)p.panel={...p.panel,7:0};
  const config={...input,segments:[action]};
  expect(simulateRotation(config).rows.some(t=>t.componentName==='裂伤')).toBe(false);
  for(const p of parts)p.panel={...p.panel,7:10000};
  const result=simulateRotation(config);
  const dots=result.rows.filter(t=>t.componentName==='裂伤');
  expect(dots).toHaveLength(36);
  expect(dots[0].timeMs).toBe(1333);
  expect(dots.every(t=>t.calculations![0].snapshotMs===333&&t.calculations![0].result.component.ratio===6)).toBe(true);
  expect(dots[0].calculations![0].result.breakdown.base).toBeCloseTo((panel.totals[1]+panel.base[1]*0.012)*0.06,3);
  const hp=result.rows.filter(t=>t.timeMs<1333).reduce((n,t)=>n+t.damage,0)+1;
  const wave={...input.waves[0],enemies:[{...foe,hp,maxHp:hp}]};
  expect(simulateRotation({...config,waves:[wave,...input.waves]}).totalDamage).toBe(hp);
  const search=await solveRotation({...config,waves:[wave],maxMs:1333,auto:true,segments:[],actions:[action],maxResults:1});
  expect(search.solutions[0]).toMatchObject({killed:true,killTimeMs:1333,totalDamage:hp});
});

it.each([false,true])('特技可保留印记或实付，逐档核对两页伤害、缺印回退和分享轴重放，心理阴影：%s',shadow=>{
  let checked=0;
  const errors:string[]=[];
  for (const id of Object.keys(builds.pets)) for (const level of [1,21,41,61,81]) {
    const skill=petTechniques(pets[id],level)[0];
    const cost=data.petTechniques?.[skill?.id]?.[skill?.descriptions[0].length-1]?.spend;
    if (!cost || !['overload','critical'].includes(cost.kind)) continue;
    const {input,action,pet,build,panel}=sample(id,level,null,null,shadow?['531019']:[]);
    if(shadow)expect(panel.factors.some(f=>f.id==='531019')).toBe(true);
    // 使用排轴实际的原行和播放器，毕业搭配已拆开的逐击行不能反代排轴动作。
    const [keep,pay]=realCast(id,build);
    expect(keep.id).not.toBe(pay.id);
    const give:RotationSegment={...action.parts[0],source:'hero',skillId:'gain',produce:{[cost.element]:1},component:{...keep.component,castOnly:true}};
    expect(simulateRotation({...input,strict:true,segments:[pay]}).completed).toBe(false);
    const missed=simulateRotation({...input,segments:[pay]});
    expect(missed.totalDamage).toBe(simulateRotation({...input,segments:[keep]}).totalDamage);
    for(const segment of [keep,pay]) {
      const paid=segment===pay;
      const share=parseAxisShare({version:1,heroId:'107001',segments:segment.parts});
      expect(!!share?.segments[0].keepPetMarks).toBe(!paid);
      // 排轴在末段之后才结算收割。毕业搭配按同一时刻、同一目标的已损生命输入。
      const direct=evaluatePetTechnique(builds,id,pet,build,()=>target,{attributes:{},allElement:0,facts:{elapsed:0}});
      const expected=evaluatePetTechnique(builds,id,pet,build,()=>target,{attributes:{},allElement:0,facts:{elapsed:0,targetLostHp:direct.total},
        payment:paid?{skill:skill.id,...cost}:undefined});
      const result=simulateRotation({...input,strict:true,segments:[give,segment]});
      if(paid&&cost.kind==='overload'){
        // 按原始消费框和发射顺序单独计层，末段才扣的招式按全部直击计数。
        const before=({500037:1,500038:2,500039:2,500058:4,500067:7,500068:13,500117:4,500118:7,
          500120:1,500247:2,500248:2,500249:2,500815:9,500816:15} as Record<string,number>)[id];
        const hit=result.rows.find(r=>r.type==='overload')!;
        expect(result.rows.slice(0,hit.index).filter(r=>r.skillId===skill.id&&r.type==='normal'&&!r.derived),id).toHaveLength(before);
        if(shadow){
          const clean=evaluatePetTechnique(builds,id,pet,{...build,learned:[]},()=>target,{attributes:{},allElement:0,payment:{skill:skill.id,...cost}});
          const multiplier=(out:typeof clean)=>out.parts.find(p=>p.component.type==='overload')!.outcomes[0].result.breakdown.element;
          expect(multiplier(clean)-multiplier(expected),id).toBeCloseTo(Math.min(5,before)*0.005,8);
        }
      }
      expect(result.completed).toBe(true);
      expect(result.rows.at(-1)?.marks[cost.element]??0).toBe(paid?0:1);
      if(paid&&id==='500120') {
        const actors=[{...input.actors[0],petEnergyInitial:0,petEnergyMax:100,energyInitial:0,energyMax:100}];
        const waves=[{...input.waves[0],enemies:[foe,{...foe,id:'second'}]}];
        const both={...segment,targets:2,parts:segment.parts!.map(p=>({...p,targets:2}))};
        const multi=simulateRotation({...input,actors,waves,segments:[give,both]});
        const hit=multi.rows.find(r=>r.type==='overload')!;
        expect(hit.calculations).toHaveLength(2);
        expect(hit.energy[0].pet-multi.rows[hit.index-1].energy[0].pet).toBeCloseTo(0.3);
        expect(hit.energy[0].hero).toBe(multi.rows[hit.index-1].energy[0].hero);
      }
      if(result.totalDamage!==expected.total) errors.push(`${id}@${level}:${paid}:${result.totalDamage}/${expected.total}`);
    }
    if (cost.kind==='critical') {
      const result=simulateRotation({...input,segments:[give,pay,keep,{...keep,delayMs:14000}]});
      expect(result.rows.filter(r=>r.buffs.some(b=>b.id==='petCrit:0'))).toHaveLength(2*missed.rows.length);
    }
    checked++;
  }
  expect(checked).toBe(85);
  expect(errors).toEqual([]);
});

it('搜索能把火印记留给后续主控，奇波超限和灼烧不跳到未命中的目标',async()=>{
  const {input,action,skill,pet}=sample('500038');
  const damage=action.parts.map(p=>p.component);
  damage[0]={...damage[0],petSpend:data.petTechniques![skill.id][4].spend};
  const [plan]=buildCastPlans(0,[{id:skill.id,title:skill.title,kind:'特技',description:'',level:5,damage,heal:[]}],
    ()=>({...action,ownerName:pet.name,chainMs:1000,energyCost:0,energyPool:'pet'}),()=>({}));
  const [keep,pay]=paymentVariants(plan);
  const give:RotationSegment={...action.parts[0],id:'gain',source:'hero',skillId:'gain',produce:{火:1},component:{...damage[0],castOnly:true}};
  const spend:RotationSegment={...give,id:'end',skillId:'end',consume:{火:1},produce:{},panel:{1:1e6},component:{...damage[0],ratio:100,hits:1}};
  const solve=await solveRotation({...input,actors:[{...input.actors[0],buffs:undefined}],auto:true,actions:[give,keep,pay,spend],segments:[],maxMs:3000,beamWidth:32});
  expect(solve.solutions.map(s=>s.order)).toContainEqual(['gain',keep.id,'end']);
  expect(solve.solutions.map(s=>s.order)).not.toContainEqual(['gain',pay.id,'end']);
  const hp=simulateRotation(input).totalDamage;
  const result=simulateRotation({...input,segments:[give,pay],waves:[{...input.waves[0],enemies:[{...foe,hp,maxHp:hp},foe]}]});
  expect(result.totalDamage).toBe(hp);
  expect(result.rows.at(-1)?.marks.火??0).toBe(0);
});

it('星光每二十秒到账、最多两层，施放清空，分支和原技能不共享可变计数',()=>{
  const {input,action}=sample('500753');
  const runner=createRotationRunner(input);
  runner.step({...action,delayMs:20000});
  const branch=runner.clone();
  runner.step(action);
  branch.step({...action,delayMs:39000});
  expect(runner.finish().rows).toHaveLength(13+7);
  expect(branch.finish().rows).toHaveLength(13+19);
  expect(action.parts[0].component.hits).toBe(6);
  expect(runner.finish().rows[12].calculations![0].result.breakdown.defense).toBeCloseTo(1/1.84,9);
});

it('星云伊欧实际装配星光引力：施放后第15999毫秒仍提高自身回能，16000毫秒恢复原值',()=>{
  const {input,actor,action,panel}=sample('500220',100,'536001');
  expect(panel.factors.map(f=>f.id)).toContain('536001');
  const petResources=petResourceRules(actor.petCombat!.traits,panel.factors);
  expect(petResources).toMatchObject({afterCast:19,speed:0});
  const strike:RotationSegment={...action.parts[0],source:'hero',skillId:'10700101',durationMs:0,delayMs:0,
    component:{...action.component,nativeElementId:107001000,hits:1,category:'普攻'}};
  const pet={...action,energyCost:100,energyPool:'pet' as const};
  const runner=createRotationRunner({...input,actors:[{...actor,petResources,petEnergyMax:100,energyInitial:0}]});
  expect(runner.step(pet).ok).toBe(true);
  const branch=runner.clone();
  runner.step({...strike,delayMs:15999});
  branch.step({...strike,delayMs:16000});
  const before=runner.finish().rows.find(r=>r.skillId==='10700101')!,after=branch.finish().rows.find(r=>r.skillId==='10700101')!;
  expect(before.energy[0].pet).toBeCloseTo(2.41*1.19,3);
  expect(after.energy[0].pet).toBeCloseTo(2.41,3);
  expect(before.energy[0].hero).toBe(after.energy[0].hero);
});

it('高热只替换末段；缘聚与同伴撞击只对后续施放授权',()=>{
  const hot=sample('500295');
  const rows=simulateRotation({...hot.input,segments:[{...hot.action,delayMs:40000}]}).rows;
  expect(rows.map(r=>r.element)).toEqual(['水','水',...Array(6).fill('火')]);
  const fate=sample('500609');
  expect(simulateRotation({...fate.input,segments:Array(4).fill(fate.action)}).rows).toHaveLength(6);
  expect(simulateRotation({...fate.input,segments:[...Array(3).fill(fate.action),{...fate.action,delayMs:16000}]}).rows).toHaveLength(4);
  const follow=sample('500748');
  expect(simulateRotation({...follow.input,segments:[follow.action,follow.action]}).rows).toHaveLength(11);
  expect(simulateRotation({...follow.input,segments:Array(6).fill(follow.action)}).rows).toHaveLength(34);
});

it('缘在实际生效后计时，按受益人择强，施放前已满九层才追加，糖葫芦只给持有者后四次',()=>{
  const fox=sample('500609'),mate=sample('500610'),candy=sample('500748');
  const {action,input}=fox;
  const runner=createRotationRunner(input);
  for(let i=0;i<3;i++) runner.step(action);
  const expired=runner.clone(),early=runner.clone();
  early.step({...action,delayMs:15999});
  expired.step({...action,delayMs:16000});
  expect(early.finish().rows).toHaveLength(6);
  expect(expired.finish().rows).toHaveLength(4);
  const probe:RotationSegment={...action.parts[0],source:'idle',actor:-1,delayMs:0};
  runner.step(probe);
  expect(runner.finish().rows.at(-1)?.buffs.find(b=>b.name.includes('缘聚'))).toMatchObject({stacks:9,remainingMs:16000});
  const other=(s:ReturnType<typeof sample>)=>({...s.action,actor:1,parts:s.action.parts.map(p=>({...p,actor:1}))});
  const mateAction=other(mate);
  const ally={...mate.actor,index:1,buffs:undefined};
  const buffs=buildRotationPetBuffs(0,{heroId:'107001',level:100,pet:'500609',petBuild:fox.build,equipment:[],grade:0},pets,builds,['火'],{},undefined,1);
  const actors=[{...fox.actor,buffs:{...fox.actor.buffs!,triggers:[...fox.actor.buffs!.triggers!,...buffs.triggers]}},ally];
  const run=(n:number)=>simulateRotation({...input,actors,segments:[...Array(n).fill(action),mateAction]}).rows.filter(r=>r.actor===1);
  expect(run(2)).toHaveLength(3);
  expect(run(3)).toHaveLength(6);
  const noBuff=simulateRotation({...input,actors:[{...fox.actor,buffs:undefined}],segments:Array(4).fill(action)});
  expect(noBuff.rows).toHaveLength(4);
  const withCandy=simulateRotation({...input,actors:[candy.actor,{...candy.actor,index:1,buffs:undefined}],segments:[candy.action,other(candy),...Array(5).fill(candy.action)]});
  expect(withCandy.rows.filter(r=>r.actor===1)).toHaveLength(5);
  expect(withCandy.rows.filter(r=>r.actor===0)).toHaveLength(34);
});

it('两种飞绒风场按交接后第2、4、6秒增层，第8秒刷新到12秒，重放与搜索分叉互不覆盖',()=>{
  for(const id of ['500124','500125']) {
    const {input,skill,build,pet}=sample(id);
    const part=sample('500609').action.parts[0];
    const cast:RotationSegment={...part,skillId:skill.id,component:{...part.component,nativeElementId:undefined,castOnly:true,hits:0,ratio:0}};
    const hero:RotationSegment={...part,skillId:'probe',source:'hero',component:{...part.component,element:'风'},durationMs:0};
    const runner=createRotationRunner(input);
    runner.step(cast);
    const copy=runner.clone();
    for(const delayMs of [0,1999,1,2000,2000,2000,3999,1]) runner.step({...hero,delayMs});
    const rows=runner.finish().rows.slice(1);
    const buff=petTeamBuffs(pet,{}, {data:builds,profile:builds.pets[id],build}).find(b=>b.id===skill.id)!;
    expect(rows.map(r=>r.buffs.find(b=>b.name.includes('飞绒'))?.stacks??0)).toEqual([0,0,1,2,3,3,3,0]);
    expect(rows.map(r=>r.buffs.find(b=>b.name.includes('飞绒'))?.remainingMs??0)).toEqual([0,0,4000,4000,4000,4000,1,0]);
    for (const [i,n] of [0,0,1,2,3,3,3,0].entries()) expect(rows[i].calculations![0].panel['53']??0).toBeCloseTo(n*buff.attributes['53']);
    copy.step({...cast,delayMs:5000});
    copy.step({...hero,delayMs:2000});
    expect(copy.finish().rows.at(-1)?.buffs.find(b=>b.name.includes('飞绒'))?.stacks).toBe(1);
  }
});

it('逐击增幅、概率附伤及收割遵守受益者、上限与命中条件',()=>{
  const cat=sample('500321',100,'532040');
  const rows=simulateRotation(cat.input).rows;
  expect(rows[1].calculations![0].panel['1']-rows[0].calculations![0].panel['1']).toBeCloseTo(cat.panel.base['1']*0.005,8);
  const element=(row:typeof rows[number])=>row.calculations![0].result.breakdown.element;
  expect(element(rows[1])-element(rows[0])).toBeCloseTo(0.004,8);
  const nebula=simulateRotation(sample('500220').input).rows;
  expect(nebula[18].calculations![0].result.steps.some(s=>s.label==='目标易伤')).toBe(false);
  expect(element(nebula[19])-element(nebula[18])).toBeCloseTo(0.016,8);
  const dots=nebula.filter(r=>r.derived==='奇波附伤');
  expect(dots.map(r=>r.calculations![0].outcomes![0].probability)).toEqual(Array(60).fill(1999/40000));
  expect(dots.map(r=>r.timeMs)).toEqual(Array.from({length:60},(_,i)=>2000+Math.floor(i/2)*1000));
  const execute=simulateRotation(sample('500815').input).rows.at(-1)!;
  expect(execute.componentName).toContain('收割');
  expect(execute.calculations![0].result.component.ratio).toBeCloseTo(366.5,8);
});

it('七个定时特技逐档按时命中，只有本体花费能量和触发共鸣，雾气与球形闪电分开计时',()=>{
  const times=(count:number,step:number,hits=1)=>Array.from({length:count},(_,i)=>Array(hits).fill(1000+(i+1)*step)).flat();
  for (const [id,expected] of [
    ['500001',times(6,500,3)],['500092',times(6,500)],['500085',times(10,1000)],['500249',times(8,1250,5)],
    ['500819',[1000,6000,11000,16000]],['500820',[1000,5000,9000,13000,17000]],['500602',[...times(10,500),4500].sort((a,b)=>a-b)],
  ] as const) for (const level of [1,21,41,61,81]) {
    const {input,actor,action}=sample(id,level);
    const monster={...foe,canBreak:true,toughness:1e6,toughnessMax:1e6};
    const result=simulateRotation({...input,actors:[{...actor,energyInitial:0,petEnergyMax:100}],waves:[{...input.waves[0],enemies:[monster]}],
      segments:[{...action,energyCost:100,cooldownMs:18000}],effects:[{id:'a',scope:'team',kind:'abyss',presetId:'1010007',name:'共鸣',stacks:1,value:0,durationMs:0}]});
    const ticks=result.rows.filter(r=>r.derived==='奇波周期');
    expect(ticks.map(r=>r.timeMs),id).toEqual(expected);
    expect(ticks.every(r=>r.energy[0].hero===5 && r.energy[0].pet===0 && !r.durationMs && !r.skipped)).toBe(true);
    expect(result.actions).toBe(1);
    if (id==='500001' && level===81) expect(ticks.at(-1)!.enemies[0].toughness).toBeLessThan(ticks[0].enemies[0].toughness);
    if (id==='500602') expect(result.rows.filter(r=>r.componentName==='中毒')).toHaveLength(30);
  }
});

it('风刃、种子只命中原实例，切人、分叉、击杀时间和搜索结果一致',async()=>{
  for (const id of ['500001','500819']) {
    const {input,action,actor}=sample(id);
    const first=simulateRotation(input).rows.find(r=>r.derived==='奇波周期')!;
    const wave={...input.waves[0],enemies:[{...foe,hp:1,maxHp:1}]};
    const runner=createRotationRunner({...input,waves:[{...wave,enemies:[...wave.enemies,foe]}]});
    runner.step(action);
    expect(runner.totalDamage).toBe(0);
    const fork=runner.clone();
    const result=runner.finish();
    expect(result.totalDamage).toBe(1);
    expect(result.rows[0]).toMatchObject({timeMs:1000,damage:0,calculations:[]});
    expect(result.rows[1].timeMs).toBe(first.timeMs);
    expect(fork.finish()).toEqual(result);
    const other={...action.parts[0],skillId:'probe',source:'hero' as const,actor:1,component:{...action.component,castOnly:true,hits:0}};
    const swap=createRotationRunner({...input,actors:[actor,{...actor,index:1,buffs:undefined}]});
    swap.step(action);
    swap.step(other);
    expect(swap.finish().totalDamage).toBe(simulateRotation(input).totalDamage);
    expect(swap.currentActor).toBe(1);
    const limit=simulateRotation({...input,maxMs:first.timeMs-1});
    expect(limit.totalDamage).toBe(0);
    expect(limit.rows).toHaveLength(id==='500819'?0:1);
    if(id!=='500819')expect(limit.rows[0].componentName).toContain('施放');
    const solved=await solveRotation({...input,auto:true,waves:[wave],actions:[{...action,cooldownMs:24000}]});
    expect(solved.solutions[0]).toMatchObject({order:[action.id],killTimeMs:first.timeMs,totalDamage:1});
  }
});

it('迅狼起手零直伤时，窄束搜索也会核验首轮风刃能否在时限内击杀',async()=>{
  const {input,action}=sample('500001');
  const pet={...action,cooldownMs:24000};
  const tick=simulateRotation(input).rows.find(row=>row.derived==='奇波周期')!;
  // 一轮风刃可同帧命中多次，取首轮完整伤害设定击杀分界。
  const hp=simulateRotation({...input,maxMs:tick.timeMs}).totalDamage;
  const fillers=Array.from({length:5},(_,i):RotationSegment=>({...action.parts[0],id:`fill${i}`,skillId:`fill${i}`,source:'hero',
    durationMs:1000,cooldownMs:24000,panel:{1:100},component:{...action.component,nativeSkillId:undefined,nativeElementId:undefined,
      key:`fill${i}`,type:'normal',basis:'ATK',ratio:10+i,hits:1}}));
  const actions=[...fillers,pet];
  for(const extra of [0,1]) {
    const config={...input,waves:[{...input.waves[0],enemies:[{...foe,hp:hp+extra,maxHp:hp+extra}]}],maxMs:tick.timeMs,strict:true};
    const all=actions.map(a=>simulateRotation({...config,segments:[a]}));
    expect(all.slice(0,-1).every(r=>r.totalDamage>0 && r.totalDamage<hp)).toBe(true);
    expect(all.at(-1)).toMatchObject({totalDamage:hp,killed:!extra});
    const result=await solveRotation({...config,auto:true,segments:[],actions,beamWidth:4,maxResults:1});
    expect(result.solutions[0]).toMatchObject({order:[pet.id],killed:!extra,killTimeMs:tick.timeMs,totalDamage:Math.max(...all.map(r=>r.totalDamage))});
  }
});

it('六招五档按原始攻击槽挂裂伤，后续影舞和伺机而动只读取已施加状态，撕裂之爪保留全部直击',()=>{
  for(const [id,frame,n,hits] of [['500360',206,8,10],['500574',136,5,5],['500575',117,10,10],
    ['500599',17,1,10],['500600',23,1,12],['500601',28,3,13]] as const)for(const level of [1,21,41,61,81]){
    const bat=id<'500599',at=Math.round(frame*1000/60);
    const {input,build,pet}=sample(id,level,bat?'536019':null,null,['531019']);
    const real={...input,segments:[realCast(id,build)[0]]};
    const result=simulateRotation(real);
    const out=evaluatePetTechnique(builds,id,pet,build,()=>target);
    const rows=result.rows.filter(t=>t.componentName==='裂伤');
    expect(rows.map(t=>t.timeMs),id).toEqual(Array.from({length:30},(_,i)=>at+1000*(i+1)));
    expect(rows[0].calculations![0].snapshotMs).toBe(at);
    const snapshot=out.parts.find(p=>p.component.name==='裂伤')!.outcomes[0].result;
    for(const s of [snapshot,rows[0].calculations![0].result]){
      expect(s.breakdown.element,id).toBeCloseTo(1-0.005*Math.min(n,5));
      expect(s.breakdown.generic).toBe(1);
    }
    const direct=result.rows.filter(r=>!r.derived).map(r=>r.calculations![0].result);
    expect(direct).toHaveLength(hits);
    for(const [i,h] of direct.entries()){
      expect(h.breakdown.generic).toBeCloseTo(bat&&i>=n?1.2:1);
      expect(h.critMultiplier-direct[0].critMultiplier).toBeCloseTo(bat&&i>=n?0.22:0);
    }
    const claws=result.rows.filter(t=>t.componentName==='撕裂之爪');
    expect(claws).toHaveLength(bat?0:hits);
    if(!bat)expect(claws.map(t=>t.timeMs)).toEqual(result.rows.filter(t=>!t.derived).map(t=>t.timeMs));
    expect(result.totalDamage).toBe(out.total);
    expect(simulateRotation({...real,collectRows:false}).totalDamage).toBe(out.total);
    for(const delta of [-1,0])expect(simulateRotation({...real,maxMs:at+1000+delta}).rows.filter(t=>t.componentName==='裂伤')).toHaveLength(1+delta);
  }
});

it('羊面悍狼首跳能在后续爪击之前击杀，清波不把裂伤与后续直击转给同名目标',async()=>{
  const {input,build}=sample('500601');
  const action=realCast('500601',build)[0];
  const start=simulateRotation({...input,segments:[action],maxMs:1466});
  const hp=start.totalDamage+1;
  const wave={...input.waves[0],enemies:[{...foe,hp,maxHp:hp}]};
  const config={...input,segments:[action],waves:[wave],maxMs:1467};
  expect(simulateRotation(config)).toMatchObject({killed:true,killTimeMs:1467,totalDamage:hp});
  const search=await solveRotation({...config,auto:true,segments:[],actions:[action],maxResults:1});
  expect(search.solutions[0]).toMatchObject({killed:true,killTimeMs:1467,totalDamage:hp});
  const both=simulateRotation({...input,segments:[action],waves:[wave,...input.waves]});
  expect(both.totalDamage).toBe(hp);
  expect(both.finalEnemies[1].hp).toBe(foe.hp);
});

it('裂伤、中毒、燃烧、诅咒和结束段在各自时刻扣血，持续伤害不转移到下一波',()=>{
  for (const [id,name,interval,ticks] of [['500575','裂伤',1000,30],['500602','中毒',1000,30],['500611','燃烧',1000,16],['500095','诅咒',2000,5]] as const) {
    const {input,action}=sample(id);
    const result=simulateRotation(input);
    const dots=result.rows.filter(row=>row.componentName===name);
    const applied=id==='500602'?1500:1000;
    expect(dots.map(r=>r.timeMs)).toEqual(Array.from({length:ticks},(_,i)=>applied+(i+1)*interval));
    expect(result.actions).toBe(1);
    expect(result.rows.every((r,i)=>i===0||r.timeMs>=result.rows[i-1].timeMs)).toBe(true);
    if(name==='诅咒') expect(result.rows.at(-1)).toMatchObject({componentName:'诅咒 · 结束',timeMs:11000});
    const hp=result.rows.filter(row=>row.timeMs===1000).reduce((n,row)=>n+row.damage,0)+1;
    const wave={...input.waves[0],enemies:[{...foe,hp,maxHp:hp}]};
    const runner=createRotationRunner({...input,waves:[wave,...input.waves]});
    runner.step(action);
    expect(runner.totalDamage).toBe(hp-1);
    const branch=runner.clone();
    const hit=runner.finish();
    expect(hit.totalDamage).toBe(hp);
    expect(hit.finalEnemies[1].hp).toBe(foe.hp);
    expect(branch.finish()).toEqual(hit);
  }
});

it('非整秒的裂伤刷新保留首次时钟，末跳后到期前仍可续层，到期时重建',()=>{
  const {input,action}=sample('500575');
  const second={...action,delayMs:500}; // 2500ms 刷新至 32500ms，末跳为 32000ms
  for(const gap of [28999,29000]){
    const config={...input,segments:[action,second,{...action,delayMs:gap}]};
    const result=simulateRotation(config);
    const rows=result.rows.filter(t=>t.componentName==='裂伤'&&t.timeMs>32000);
    expect(rows[0].timeMs).toBe(gap===28999?33000:33500);
    expect(rows[0].calculations![0].result.component.ratio).toBe(gap===28999?6:2);
    expect(rows[0].calculations![0].snapshotMs).toBe(gap===28999?1000:32500);
    expect(simulateRotation({...config,collectRows:false}).totalDamage).toBe(result.totalDamage);
  }
});

it('混沌星云抽到控制也占五秒冷却，落空可重抽，恰好到期才能续层',()=>{
  const {input,action}=sample('500220');
  for(const gap of [0,3999,4000]){
  const result=simulateRotation({...input,segments:[action,{...action,delayMs:gap}]});
  for(const name of ['裂伤','中毒']){
    const rows=result.rows.filter(t=>t.componentName===name);
    const p=1999/40000,second=2000+gap;
    const mass=(snapshot:number,at:number,layer:number)=>rows.filter(r=>r.timeMs===at&&r.calculations![0].snapshotMs===snapshot)
      .flatMap(r=>r.calculations![0].outcomes!).filter(o=>o.layers===layer).reduce((s,o)=>s+o.probability,0);
    expect(mass(1000,2000,1)).toBeCloseTo(p,12);
    expect(mass(1000,7000,1)).toBeCloseTo(gap<4000?p:p*(1-p),12);
    expect(mass(1000,7000,2)).toBeCloseTo(gap<4000?0:p*p,12);
    expect(mass(second,second+1000,1)).toBeCloseTo(gap<4000?p*(1-4*p):p*(1-p),12);
    expect(mass(1000,32000,2)).toBeCloseTo(gap<4000?0:p*p,12);
    const total=rows.flatMap(r=>r.calculations![0].outcomes!).reduce((s,o)=>s+o.probability*o.result.expected,0);
    expect(rows.reduce((n,r)=>n+r.damage,0)).toBe(Math.round(total+1e-8));
  }
  }
});

it('混沌星云六次连发的层数、来源与冷却符合三路穷举，搜索分叉保持独立',()=>{
  const {input,action}=sample('500220');
  const p=1999/40000;
  const starts=[1000,2000,3000,4999,6000,8000];
  const expected=new Map<string,number>();
  function visit(i:number,ready:number,since:number,layers:number,weight:number){
    if(i===starts.length){
      const key=`${since}:${layers}`;
      if(layers)expected.set(key,(expected.get(key)??0)+weight);
      return;
    }
    const at=starts[i];
    if(at<ready)return visit(i+1,ready,since,layers,weight);
    visit(i+1,ready,since,layers,weight*(1-4*p));
    visit(i+1,at+5000,since,layers,weight*3*p);
    visit(i+1,at+5000,since||at,layers+1,weight*p);
  }
  visit(0,0,0,0,1);
  const runner=createRotationRunner(input);
  for(const [i,at] of starts.entries())runner.step({...action,delayMs:at-(starts[i-1]??0)-1000});
  const fork=runner.clone();
  runner.step(action);
  const actual=new Map<string,number>();
  for(const row of fork.finish().rows.filter(r=>r.componentName==='裂伤'&&r.timeMs>8000&&r.timeMs<=9000)){
    const c=row.calculations![0];
    for(const o of c.outcomes!){const key=`${c.snapshotMs}:${o.layers}`;actual.set(key,(actual.get(key)??0)+o.probability);}
  }
  expect([...actual.keys()].sort()).toEqual([...expected.keys()].sort());
  for(const [key,p] of expected)expect(actual.get(key),key).toBeCloseTo(p,12);
});

it('星云四选一按目标交接麻痹、中毒和裂伤，冷却共用，临界帧对照五路穷举',()=>{
  const p=1999/40000,trials:TagTrial[]=[];
  let pending:{due:number;mass:number}[]=[];
  const casts=[0,1200,5000,5001,8200,13000];
  for(const [i,at] of casts.entries()){
    const roll=gateRoll(0,at,5000,4*p,pending);pending=roll.pending;
    trials.push({at,targets:[i%2?'B':'A'],chance:4*p,bleed:false,duration:30000,gate:roll.gate});
  }
  for(const target of ['A','B'])for(const time of [13000,14499,14500,29999,30000,35000,43000]){
    let tagged=0,bleed=0;
    function walk(i:number,until:number,a:number,b:number,weight:number){
      if(i===casts.length){if(a>time)tagged+=weight;if(b>time)bleed+=weight;return;}
      const at=casts[i];
      if(until>at)return walk(i+1,until,a,b,weight);
      walk(i+1,until,a,b,weight*(1-4*p));
      for(const kind of ['麻痹','裂伤','中毒','冰冻']){
        const hit=target===(i%2?'B':'A');
        walk(i+1,at+5000,hit&&kind!=='冰冻'?Math.max(a,at+(kind==='麻痹'?9500:30000)):a,hit&&kind==='裂伤'?at+30000:b,weight*p);
      }
    }
    walk(0,0,0,0,1);
    const actual=targetTags([{trials}],target,time);
    expect(actual?.tagged??0).toBeCloseTo(tagged,12);expect(actual?.bleed??0).toBeCloseTo(bleed,12);
  }
});

it('先手概率只交接给命中目标；后手两项增益在裂伤分支同时生效，过期均撤销',()=>{
  const a=sample('500220'),b=sample('500575',100,'536019');
  const actors=[a.actor,{...b.actor,index:1,buffs:undefined}],p=1999/40000;
  for(const age of [1250,9499,9500,29999,30000]){
    const next={...b.action,actor:1,delayMs:age-1250,parts:b.action.parts.map(t=>({...t,actor:1,targets:2}))};
    const input={...a.input,actors,segments:[a.action,next],waves:[{...a.input.waves[0],enemies:[foe,{...foe,id:'b'}]}]};
    const r=simulateRotation(input),first=r.rows.find(t=>t.actor===1)!;
    expect(first.timeMs).toBe(1000+age);
    const [hit,other]=first.calculations!;
    expect(other.outcomes).toBeUndefined();
    if(age===30000)expect(hit.outcomes).toBeUndefined();
    else {
      const tagged=(age<9500?3:2)*p;
      expect(hit.outcomes!.map(t=>t.probability)).toEqual([expect.closeTo(1-tagged,10),expect.closeTo(tagged-p,10),expect.closeTo(p,10)]);
      for(const [i,t] of hit.outcomes!.entries()){
        expect(t.result.breakdown.generic).toBeCloseTo(i?1.2:1);
        expect(t.result.critMultiplier-other.result.critMultiplier).toBeCloseTo(i===2?0.22:0);
      }
    }
    expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(r.totalDamage);
  }
});

it('星云、确定裂伤、再次星云：首次快照须保留未附伤但已占用的星云冷却',()=>{
  const a=sample('500220'),b=sample('500575');
  const actors=[a.actor,{...b.actor,index:1,buffs:undefined}],p=1999/40000;
  const next={...b.action,actor:1,parts:b.action.parts.map(t=>({...t,actor:1}))};
  const r=simulateRotation({...a.input,actors,segments:[a.action,next,a.action]});
  const ticks=r.rows.filter(t=>t.componentName==='裂伤'&&t.timeMs>3500&&t.timeMs<=4500);
  const mass=(actor:number,layers:number)=>ticks.filter(t=>t.actor===actor).flatMap(t=>t.calculations![0].outcomes!).filter(o=>o.layers===layers).reduce((s,o)=>s+o.probability,0);
  expect(mass(0,2)).toBeCloseTo(p,12);
  expect(mass(1,2)).toBeCloseTo((1-4*p)*p,12);
  expect(mass(1,1)).toBeCloseTo(1-p-(1-4*p)*p,12);
});

it('植物毒素同帧三目标共用成功冷却，前面失败才继续抽；引火与撕裂按每次受击计算',()=>{
  const enemies=['甲','乙','丙'].map(name=>({...foe,id:name,name}));
  for(const [id,name,p] of [['500896','中毒',.1499],['500214','燃烧',.0999],['500490','撕裂之爪',.1999]] as const){
    const {input,build}=sample(id);
    const cast=realCast(id,build)[0];
    const both={...cast,targets:3,parts:cast.parts!.map(t=>({...t,targets:3}))};
    const config={...input,segments:[both],waves:[{...input.waves[0],enemies}]};
    const run=simulateRotation(config);
    const first=run.rows.filter(r=>r.componentName===name).slice(0,3);
    expect(first.map(r=>r.calculations![0].enemyName)).toEqual(['甲','乙','丙']);
    for(const [i,r] of first.entries()){
      const mass=r.calculations![0].outcomes!.reduce((n,o)=>n+o.probability,0);
      // 引火六击为第 40、47、52、59、71、88 帧，均早于首跳的第 100 帧。
      const surviving=id==='500214'?(1-p)**5:1;
      expect(mass,id).toBeCloseTo(p*(id==='500896'?(1-p)**i:surviving),10);
    }
    expect(simulateRotation({...config,collectRows:false}).totalDamage).toBe(run.totalDamage);
  }
});

it('植物毒素同毫秒的旧轴逐击重抽成功前的失败分支，不在冷却中追加层数',()=>{
  const a=sample('500896'),p=.1499;
  const hit={...a.action.parts[0],component:{...a.action.component,hits:3},targets:2};
  const enemies=[foe,{...foe,id:'b',name:'乙'}];
  const input={...a.input,segments:[hit],waves:[{...a.input.waves[0],enemies}]};
  const r=simulateRotation(input);
  for(const [i,enemy] of enemies.entries()){
    const first=r.rows.filter(t=>t.timeMs===2000&&t.componentName==='中毒'&&t.calculations![0].enemyName===enemy.name);
    const outcomes=first.flatMap(t=>t.calculations![0].outcomes!);
    expect(outcomes.every(o=>o.layers===1)).toBe(true);
    expect(outcomes.reduce((n,o)=>n+o.probability,0)).toBeCloseTo(p*((1-p)**i+(1-p)**(2+i)+(1-p)**(4+i)),10);
  }
  expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(r.totalDamage);
});

it('混沌星云多目标直击也只对一个目标抽取，续层与控制冷却共享',()=>{
  const a=sample('500220'),p=1999/40000;
  const both={...a.action,parts:a.action.parts.map(t=>({...t,targets:2}))};
  const input={...a.input,segments:[both,{...a.action,delayMs:4000},both],waves:[{...a.input.waves[0],enemies:[foe,{...foe,id:'b',name:'次目标'}]}]};
  const result=simulateRotation(input);
  expect(result.rows.some(t=>t.derived==='奇波附伤'&&t.calculations![0].enemyName==='次目标')).toBe(false);
  const rows=result.rows.filter(t=>t.timeMs===8000&&t.componentName==='裂伤');
  const mass=rows.flatMap(t=>t.calculations![0].outcomes!).filter(o=>o.layers===2).reduce((s,o)=>s+o.probability,0);
  expect(mass).toBeCloseTo(p*p+p*(1-4*p)*p,12);
  expect(simulateRotation({...input,collectRows:false}).totalDamage).toBe(result.totalDamage);
});

it('星云长轴跨越多次到期，末跳概率守恒，精简与详细回放逐个截止一致',()=>{
  const {input,action}=sample('500220');
  const segments=Array.from({length:32},()=>({...action,delayMs:1500}));
  const r=simulateRotation({...input,segments});
  expect(r.rows.at(-1)!.timeMs).toBe(110000);
  const dots=r.rows.filter(t=>t.componentName==='裂伤');
  for(const at of new Set(dots.map(t=>t.timeMs))){
    const prob=dots.filter(t=>t.timeMs===at).flatMap(t=>t.calculations![0].outcomes!).reduce((s,o)=>s+o.probability,0);
    expect(prob).toBeGreaterThan(0);expect(prob).toBeLessThanOrEqual(1+1e-10);
  }
  for(const maxMs of [30000,65499,110000])expect(simulateRotation({...input,segments,collectRows:false,maxMs}).totalDamage)
    .toBe(r.rows.filter(t=>t.timeMs<=maxMs).reduce((s,t)=>s+t.damage,0));
});

it('诅咒按目标保留首个成功来源，十秒到期后才可重新施加，后手只读取存活分支',()=>{
  const a=sample('500095'),b=sample('500179'),hunter=sample('500001');
  const actors=[a.actor,{...b.actor,index:1,buffs:undefined},{...hunter.actor,index:2,buffs:undefined}];
  const waves=[{...a.input.waves[0],enemies:[foe,{...foe,id:'second'}]}];
  const hit=(s:typeof a,actor:number,delayMs:number,targets=1)=>({...s.action.parts[0],actor,delayMs,targets,
    component:{...s.action.component,hits:1}});
  const p=.2999;
  for(const age of [9999,10000,10001]){
    const segments=[hit(a,0,0),hit(b,1,age-1250,2)];
    const config={...a.input,actors,waves,segments};
    const result=simulateRotation(config);
    const ends=result.rows.filter(r=>r.componentName==='诅咒 · 结束');
    expect(ends.map(r=>r.timeMs)).toEqual([11000,11000+age,11000+age]);
    expect(ends.map(r=>r.calculations![0].outcomes![0].probability)).toEqual([p,age<10000?p*(1-p):p,p]);
    expect(simulateRotation({...config,collectRows:false}).totalDamage).toBe(result.totalDamage);
    const probe=simulateRotation({...config,segments:[...segments,{...hunter.action.parts[0],actor:2,targets:2}]}).rows.find(r=>r.actor===2&&r.derived==='奇波周期')!;
    expect(probe.calculations!.map(c=>c.outcomes![1].probability)).toEqual([expect.closeTo(age<10000?p*(1-p):p,10),expect.closeTo(p,10)]);
  }
});

it('同一敌人的裂伤最多三层，独立搜索分支不共享刷新；概率诅咒只占用空闲分支',()=>{
  const {input,action}=sample('500575');
  const runner=createRotationRunner(input);
  const cast=(id:string)=>({...action,id,parts:action.parts.map((part,i)=>({...part,id:`${id}:${i}`}))});
  for(let i=0;i<3;i++) runner.step(cast(`bleed${i}`));
  const fork=runner.clone();
  runner.step(cast('bleed3'));
  const ticks=runner.finish().rows.filter(r=>r.componentName==='裂伤');
  const last=action.parts.length-1;
  expect(ticks.map(r=>r.timeMs)).toEqual(Array.from({length:33},(_,i)=>2000+i*1000));
  expect(ticks.every(r=>r.segmentId===`bleed0:${last}`&&r.calculations![0].snapshotMs===1000)).toBe(true);
  expect(ticks.map(r=>r.calculations![0].result.component.ratio)).toEqual([2,4,...Array(31).fill(6)]);
  expect(fork.finish().rows.filter(r=>r.componentName==='裂伤')).toHaveLength(32);
  const curse=sample('500095');
  const result=simulateRotation({...curse.input,segments:[curse.action,{...curse.action,id:'second'}]});
  const ends=result.rows.filter(r=>r.componentName==='诅咒 · 结束');
  const p=1-0.7001**4;
  expect(ends.map(r=>r.timeMs)).toEqual([11000,12000]);
  expect(ends[0].calculations![0].outcomes![0].probability).toBeCloseTo(p);
  expect(ends[1].calculations![0].outcomes![0].probability).toBeCloseTo(p*(1-p));
  const hit=ends[1].calculations![0].outcomes![0];
  const old=periodicStacks(3,1,[{...hit,probability:1,result:{...hit.result,component:{...hit.result.component,hits:3}}}]);
  const fresh=periodicStacks(3,1,[{...hit,probability:0.5}]);
  const left=remainingOutcomes(reserveNewStacks(reserveNewStacks(old,fresh),fresh));
  expect(left.map(o=>[o.result.component.hits,o.probability])).toEqual([[1,0.25],[2,0.5],[3,0.25]]);
});

it('特技的架势被破坏效率从下一击起只加给对应属性和命中目标',()=>{
  const {input,action}=sample('500321');
  const id=action.component.nativeElementId!;
  const enemy={...foe,toughness:10000,toughnessMax:10000,canBreak:true};
  const one={...action.parts[0],panel:{...action.panel,230:100},component:{...action.component,hits:1}};
  const two={...one,targets:2};
  const result=simulateRotation({...input,waves:[{...input.waves[0],enemies:[enemy,enemy]}],data:{...data,weakBreak:{[id]:10000}},
    segments:[one,two,{...two,component:{...two.component,element:'火'}},{...two,delayMs:16000}]});
  expect(result.rows.map(r=>r.enemies.map(e=>e.toughness))).toEqual([[9900,10000],[9775,9900],[9675,9800],[9575,9700]]);
  const boosted={...one,panel:{...one.panel,222:2000}};
  const layered=simulateRotation({...input,waves:[{...input.waves[0],enemies:[enemy,enemy]}],data:{...data,weakBreak:{[id]:10000}},
    effects:[{id:'both',kind:'efficiency',scope:'enemy',name:'受击',value:10,durationMs:15000,stacks:1}],
    segments:[boosted,{...boosted,targets:2}]});
  // 来源 1.2 × 受击 1.1 × 指定元素 1.25，仅第一只受过首击。
  expect(layered.rows.map(r=>r.enemies.map(e=>e.toughness))).toEqual([[9868,10000],[9703,9868]]);
});

it('特技后自身状态按各自时限生效，首发不预付，节能模式只认本奇波击败',()=>{
  for (const [id,attr,amount,ms] of [['500023','1',0.2,6000],['500056','53',900,8000],['500056','29',1800,16000],['500213','60',1400,15000]] as const) {
    const {input,panel,action}=sample(id);
    const runner=createRotationRunner(input);
    runner.step(action);
    const fork=runner.clone();
    runner.step({...action,delayMs:ms-1001});
    fork.step({...action,delayMs:ms-1000});
    const first=(r:typeof runner)=>r.finish().rows.filter(row=>row.timeMs>1000)[0].calculations![0].panel[attr]??0;
    const base=panel.totals[attr]??0;
    expect(first(runner)).toBeCloseTo(base+(attr==='1'?panel.base['1']*amount:amount));
    expect(first(fork)).toBeCloseTo(base);
  }
  const {input,action,panel}=sample('500023',100,null,null,['531067','531068','531069','531096']);
  expect(panel.factors).toHaveLength(4);
  const waves=[{...input.waves[0],enemies:[{...foe,hp:1,maxHp:1}]},input.waves[0]];
  const own=simulateRotation({...input,waves,segments:[action,action]}).rows;
  const hero=simulateRotation({...input,waves,segments:[{...action.parts[0],source:'hero',skillId:'test'},action]}).rows;
  expect(own[0].calculations![0].panel['1']).toBeCloseTo(panel.totals['1']-panel.base['1']*.015);
  expect(own[1].calculations![0].panel['1']).toBeCloseTo(panel.totals['1']+panel.base['1']*0.185);
  expect(own[1].calculations![0].panel['21']??0).toBe(0);
  for(let attr=51;attr<=60;attr++)expect(own[1].calculations![0].panel[attr]).toBe((panel.totals[attr]??0)-250);
  expect(own[1].calculations![0].panel['7']).toBeCloseTo(panel.totals['7']-170);
  expect(own[1].calculations![0].result.breakdown.element).toBeCloseTo(0.95);
  expect(hero[1].calculations![0].result.breakdown.element).toBeCloseTo(.975);
});

it('铁蹄按前序暴击概率从下一击提高削韧，同击两个目标共享，五秒到期',()=>{
  const {input,action}=sample('500468');
  const enemy={...foe,toughness:1e6,toughnessMax:1e6,canBreak:true};
  const hit={...action.parts[0],targets:2,panel:{...action.panel,7:5000,230:100},component:{...action.component,hits:1}};
  const runner=createRotationRunner({...input,waves:[{...input.waves[0],enemies:[enemy,enemy]}],data:{...data,weakBreak:{[hit.component.nativeElementId!]:10000}}});
  runner.step(hit);
  const fork=runner.clone();
  runner.step(hit);runner.step(hit);
  const rows=runner.finish().rows;
  expect(rows.map(r=>r.calculations![0].panel['222']??0)).toEqual([0,1500,2250]);
  // 铁蹄是来源效率；目标已有 25% 元素受击效率。115 × 1.25 → 144，122.5 × 1.25 → 153。
  expect(rows.map(r=>r.enemies.map(e=>e.toughness))).toEqual([[999900,999900],[999756,999756],[999603,999603]]);
  fork.step({...hit,delayMs:4000});
  expect(fork.finish().rows[1].calculations![0].panel['222']??0).toBe(0);
});

it('两页同配置的概率与叠层因子首发期望一致',()=>{
  for(const [id,innate,shiny] of [['500933',null,'533824'],['500755','536005',null],['500293','532043',null],['500209',null,'533817']] as const){
    const {input,build,pet,panel}=sample(id,100,innate,shiny);
    expect(panel.factors.map(f=>f.id)).toContain(innate??shiny);
    const expected=evaluatePetTechnique(builds,id,pet,build,()=>target,{attributes:{},allElement:0,facts:{elapsed:0}});
    expect(simulateRotation(input).totalDamage,id).toBe(expected.total);
  }
});
