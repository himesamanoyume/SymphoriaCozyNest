import { readFileSync } from 'node:fs';
import { bridgeWindows, contactFrames, jointInputFrames, levelPressure, repeatWindows } from '../../src/data/combatRules';
import { techniqueTiming } from '../../src/combat/rules/petHits';
import type { HeroSkillSelections, TeamMemberState } from '../../src/combat/contracts';
import { parseAxisShare } from '../../src/logic/axis';
import type { HeroSegmentBundle } from '../../src/logic/heroSegments';
import type { Enemy, HeroSkillsMap, LoadoutData } from '../../src/logic/loadout';
import { defaultPetBuild, type PetBuildData } from '../../src/logic/petBuild';
import type { SoulessenceData } from '../../src/logic/soulessence';
import type { PetSkillsMap } from '../../src/logic/team';
import { remainingEnemyHp, simulateRotation } from '../../src/rotation/engine';
import { IDLE_SKILL } from '../../src/rotation/idle';
import { assembleAxis, editableSkill, indexCastParts, solutionToAxis } from '../../src/rotation/replay';
import { solveRotation } from '../../src/rotation/solve';
import { buildActionMeta, buildActorViews, buildSimulationActors, buildTeamPlans, selectAutoActions } from '../../src/rotation/team';
import type { RotationData, RotationSegment, RotationSimulation, RotationWave } from '../../src/rotation/types';
import { restoreRotationSolutions } from '../../src/stores/solveResults';
import { prefixFor, suppliers } from './rotation-routes';

export interface Catalog {
  loadout: LoadoutData; heroes: HeroSkillsMap; pets: PetSkillsMap; builds: PetBuildData;
  souls: SoulessenceData; bundle: HeroSegmentBundle; data: RotationData;
}

export function assembleTeam(c: Catalog, members: TeamMemberState[], levels: HeroSkillSelections = {}) {
  const {loadout, heroes, pets, builds, souls, bundle, data} = c;
  const views = buildActorViews(members,loadout,heroes,pets,builds,souls,bundle,levels,data);
  const meta = buildActionMeta(views,data,heroes,levels);
  const plans = buildTeamPlans(views,meta,heroes,levels);
  const actors = buildSimulationActors(views,plans,data,heroes,levels);
  const actions = selectAutoActions(views,plans);
  const parsed = [...views.flatMap(v=>v.parsed.map(editableSkill)),IDLE_SKILL];
  const index = indexCastParts(plans);
  function replay(segments: RotationSegment[]) {
    const share = parseAxisShare(JSON.parse(JSON.stringify({version:1,heroId:members[0].heroId,
      groups:[], segments:solutionToAxis({segments},'probe')})));
    if (!share) throw Error(`排轴分享格式无效 ${segments.map(s=>s.id)}`);
    const result = assembleAxis(share.segments,parsed,meta,index);
    if (result.resolved.unresolvedAxis.length) throw Error(`排轴存在未解析行 ${segments.map(s=>s.id)}`);
    return result.segments;
  }
  return {actors,actions,plans,replay};
}

const member = (heroId:string,grade=0,pet:string|null=null):TeamMemberState=>({heroId,level:100,grade,pet,equipment:[]});
// 从节点上方一点开始，固定高血量使目标能承受整套攻击。这里核查触发和结算，不用该样本验证敌人基础属性。
export function targetWave(hp=1e9,enemyId='400094',point=7000):RotationWave[] {
  return [{id:'w',name:'首领',gapMs:0,enemies:[{id:'a',enemyId,name:'目标',category:'Boss',elements:['暗'],level:60,
    hp,maxHp:hp,defense:800,resistance:0,elementResistance:0,toughness:point*100+1,toughnessMax:1e6,
    canBreak:true,broken:false,brokenUntil:0,enraged:false}]}];
}
const summary = (r:RotationSimulation)=>[r.completed,r.killed,r.killTimeMs,r.totalDamage,remainingEnemyHp(r.finalEnemies),r.actions];
const same = (a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const cast = (a:RotationSegment)=>[a.actor,a.source,a.kind,a.skillId,a.durationMs,a.chainMs,a.delayMs,a.cooldownMs,a.hitCooldownMs,a.energyCost,
  a.parts?.map(p=>[p.component.key,p.consume,p.produce,!!p.keepPetMarks,p.targets,p.delayMs,p.beforeAction])];

/** 分开记录编辑器能恢复的动作、空库存下可独立使用的动作和有实队前置的组合。 */
export async function probeRotation(c:Catalog) {
  const {data,heroes,builds}=c;
  const problems:string[]=[];
  const waves=targetWave();
  const heroRuns=[],petRuns=[],search=[],enemies=[],payments=[],jointHeroes=[];
  function check(key:string, team:ReturnType<typeof assembleTeam>, segments:RotationSegment[], targets=waves,maxMs=600000) {
    const input={actors:team.actors,waves:targets,data,segments,effects:[],maxMs};
    const fast=simulateRotation({...input,collectRows:false,strict:true});
    const restored=team.replay(segments);
    if(!same(segments.map(cast),restored.map(cast))) problems.push(`${key} 施放分组变化 ${segments.map(a=>a.id)}`);
    if(!fast.completed) return fast;
    const detail=simulateRotation({...input,segments:restored,collectRows:true,strict:false,attributes:c.loadout.attributes});
    if(!same(summary(fast),summary(detail))||!same(fast.finalEnemies,detail.finalEnemies)) problems.push(`${key} 简算/回放差异 ${summary(fast)} / ${summary(detail)}`);
    if(detail.rows.reduce((n,r)=>n+r.damage,0)!==detail.totalDamage || !Number.isFinite(detail.totalDamage)) problems.push(`${key} 逐击合计错误`);
    if(detail.rows.some((r,i)=>r.timeMs>maxMs || (i && r.timeMs<detail.rows[i-1].timeMs) ||
      Object.values(r.energy).some(e=>!(e.hero>=0&&e.hero<=e.heroMax&&e.pet>=0&&e.pet<=e.petMax)) ||
      r.skillStates?.some(s=>!(s.starRemainingMs>=0&&s.ultRemainingMs>=0&&s.petRemainingMs>=0)) ||
      Object.values(r.marks).some(n=>!Number.isInteger(n)||n<0||n>5))) problems.push(`${key} 资源或时间越界`);
    return detail;
  }
  for(const [id,hero] of Object.entries(heroes)) for(let grade=0;grade<=6;grade++) for(let level=1;level<=12;level++) {
    const levels=Object.fromEntries(hero.skills.map(s=>[s.id,Math.min(level,s.levels.length)]));
    const team=assembleTeam(c,[member(id,grade)],{[id]:levels});
    const key=`${id}/${grade}/${level}`;
    const available=[],conditional=[];
    const [one,two,pet]=suppliers(id);
    let party:ReturnType<typeof assembleTeam>|undefined;
    if(new Set(team.actions.map(a=>a.id)).size!==team.actions.length) problems.push(`${key} 动作编号重复`);
    for(const a of team.actions) {
      const r=check(`${key}/${a.id}`,team,[a]);
      if(r.completed) available.push({id:a.id,skill:a.skillId,damage:r.totalDamage,rows:r.rows.length,time:r.killTimeMs,marks:r.rows.at(-1)?.marks});
      else {
        party??=assembleTeam(c,[member(id,grade),member(one),member(two,0,pet)],{[id]:levels});
        const action=party.actions.find(x=>x.id===a.id)!;
        const prefix=prefixFor(id,grade,action,party.actions);
        const actual=check(`${key}/${a.id} 前置`,party,[...prefix,action]);
        const offset=prefix.reduce((sum,x)=>sum+(x.parts?.length||1),0);
        const own=actual.rows.filter(row=>!row.skipped&&row.actor===0&&!row.carry&&row.skillId===a.skillId&&
          row.segmentId.startsWith('probe-')&&Number(row.segmentId.slice(6))>=offset);
        if(!actual.completed || !own.length || (a.requirePayment&&!own.some(row=>row.type==='overload')))
          problems.push(`${key}/${a.id} 实队前置失败 ${actual.invalidReason} ${own.length}`);
        conditional.push({id:a.id,reason:r.invalidReason,team:[id,one,two,pet],prefix:prefix.map(x=>x.id),damage:actual.totalDamage,time:actual.killTimeMs});
      }
    }
    if(!available.length) problems.push(`${key} 没有能独立施放的动作`);
    heroRuns.push({id,grade,level,available,conditional});
  }
  // 用同一只奇波核验每个可选角色。先执行能独立开窗的普攻，合击后再接无冷却的普攻。
  for (const id of Object.keys(heroes)) {
    const team=assembleTeam(c,[member(id,0,'500098')]);
    const joint=team.actions.find(a=>a.kind==='星结合击')!;
    const basic=team.actions.find(a=>a.kind==='普攻'&&!a.requirePayment && simulateRotation({actors:team.actors,segments:[a],
      waves,data,effects:[],strict:true}).rows.some(row=>row.enemies[0]?.jointRemainingMs));
    if (!basic) { problems.push(`${id} 缺少能开启合击的普攻`);continue; }
    const sample=check(`${id} 合击衔接`,team,[basic,joint,basic]);
    const hero=sample.rows.find(row=>row.skillId===joint.skillId);
    const pet=sample.rows.find(row=>row.derived==='奇波合击');
    const nextId=`probe-${(basic.parts?.length??1)+(joint.parts?.length??1)}`;
    const next=sample.rows.find(row=>row.segmentId===nextId && row.skillId===basic.skillId);
    const track=contactFrames[joint.skillId]?.[joint.component.nativeElementId!];
    const window=bridgeWindows[joint.skillId]?.find(w=>w.player===track?.player && w.inputs==='A123' && !w.target);
    const start=id==='109002'?917:window ? Math.round(Math.max(window.start,jointInputFrames['50009804'])*1000/60) : joint.durationMs;
    if (!sample.completed || !hero || !pet || !next || hero.timeMs-hero.startMs!==667 ||
        pet.timeMs-hero.startMs!==667 || hero.chainMs!==start || pet.chainMs!==start || next.startMs-hero.startMs!==start) {
      problems.push(`${id} 合击衔接 ${hero?.chainMs}/${start} ${sample.invalidReason}`);
    }
    if(!data.oneBreak?.includes(joint.component.nativeElementId!) ||
       !data.oneBreak?.includes(team.actors[0].jointPet?.part.component.nativeElementId??NaN)) problems.push(`${id} 合击单次击破标志`);
    jointHeroes.push({id,skill:joint.skillId,element:joint.component.nativeElementId,frame:track?.frames[0],
      bridge:window?.start,chainMs:hero?.chainMs,duration:joint.durationMs});
  }
  for(const [id,link] of Object.entries(data.joint!.pets)) for(const [i,level] of link.levels.entries()) {
    const owner=member('107001',0,id);
    owner.petBuild={...defaultPetBuild(builds.pets[id]),level};
    const team=assembleTeam(c,[owner]);
    const pet=team.actions.find(a=>a.source==='pet'&&!a.requirePayment)!;
    const joint=team.actions.find(a=>a.kind==='星结合击')!;
    const open=team.actions.find(a=>a.kind==='星鸣技'&&!a.requirePayment)!;
    const key=`${id}/${level}`;
    const r=check(`${key} 特技`,team,[pet]);
    const first=r.rows[0],program=data.petTechniques![link.techniqueId][i];
    const gain=program.gain??{};
    if(!r.completed||!first||pet.skillId!==link.techniqueId||team.actors[0].petCombat?.level!==i+1||
      (program.parts.length>0&&!r.rows.some(x=>x.calculations?.length)) ||
      Object.entries(gain).some(([el,n])=>r.rows.at(-1)?.marks[el]!==n)) problems.push(`${key} 特技/产印 ${r.invalidReason}`);
    const energy=data.petEnergy![link.techniqueId];
    // 独立从导出的原生元素组合还原预期时钟，不调用排轴调度器。
    const timing=data.skills[pet.skillId];
    const tracks=program.parts.map(d=>d.nativeHits?{player:0,frames:d.nativeHits.map(t=>t[0])}:contactFrames[pet.skillId]?.[d.nativeElementId!]);
    const direct=timing && tracks.length && tracks.every((t,j)=>t && t.player===tracks[0].player &&
      t.frames.length===program.parts[j].hits && (!j||program.parts[j].nativeHits||t.frames[0]>=tracks[j-1].frames[0]) && !techniqueTiming(pet.skillId,pet.parts![j].component));
    const expected=direct?tracks.flatMap(t=>t.frames.map(n=>Math.round(n*1000/timing.fps))).sort((a,b)=>a-b):[];
    const mixed: number[]|undefined=({
      '50011701':Array(4).fill(4850),'50011801':Array(7).fill(5250),'50075301':Array(7).fill(5250),
      '50060901':[1533],'50061001':[1867,2000,2000],'50061101':[2250,2383,2383,2517,2517,2650,2650,2783,2783],
      '50005504':Array(6).fill(1017),'50005601':[567,567,617,617,617,667,667,667,667,...Array(27).fill(2333)],
      '50008201':[750,900,950,1833],'50008503':[917,1000,1083,...Array.from({length:10},(_,i)=>1917+i*1000)],
      '50015702':[1800,...Array(9).fill(3783)],'50015802':[1750,...Array(9).fill(4000)],
      '50022001':[833,867,883,917,950,1033,1067,1083,1117,1150,...Array(10).fill(3783)],
      '50004302':[350],'50004401':[333],'50005401':Array(6).fill(483),'50005801':Array(7).fill(167),
      '50025901':[350,517],'50026001':[750,1250,1750],'50046701':[700],'50054401':Array(6).fill(483),'50089601':[1250],
      '50017502':[850,950,1800,1900,2800,2900,4000,4000],
      '50076601':[86,86,92,98,98,112,112,112,130,130,148,186,186,186,186,204,204,204,204,222,288,288,294,300,300].map(f=>Math.round(f*1000/60)),
      '50030401':[...Array.from({length:10},(_,i)=>500+i*270),3200,3317,3400,3483],
      '50030501':[...Array.from({length:10},(_,i)=>333+i*150),...Array.from({length:10},(_,i)=>1833+Math.round(i*238.4)),4217,4300,4383,4467],
      '50030601':[...Array.from({length:14},(_,i)=>333+Math.round(i*2167/14)),...Array.from({length:14},(_,i)=>2500+Math.round(i*3833/14)),6333,6450,6533,6617],
      '50031302':[400,466,650,700,867,933,1083,1083,1217,1250,1283,1367,1400,1417,1517,1517,1667,1700,1717,1767,1817,1833,1967,2017,2017,4017,4017,4017,4017],
      '50035601':[...Array(9).fill(500),...Array(9).fill(917),...Array(9).fill(1333),1817,4167],
      '50071401':[550,750,950,1267,3567],'50071501':[533,733,933,1133,1483,5217],
      '50074702':[700,750,800,850,900,1750,1750],'50087101':[900,...Array(14).fill(4333)],
      '50003801':[1000,1067,1900],'50003901':[1000,1083,1900,1900,1900],
      '50051701':[...Array(8).fill(650),2333],'50051801':[3134,3284,3434,3584,3734,3884,4034,5867,5867,5967,5967,6067,6067,6167,6167,6167],
      '50000102':[1417,...Array.from({length:6},(_,r)=>[1917,1947,1977].map(at=>at+500*r)).flat()],
      '50020701':[467,500],'50020801':[467,500],'50020901':[467,500], '50018502':[1300,1300,1800,1800,2300,2300,2800,2800],
      '50014001':[1451,1551,1601,1617,1701,1751,1767,1767,1801,1817,1867,1917],
      '50055701':[1983,2133,2283,2433,2583],'50075001':[1983,2133,2283,2433,2583],
      '50081901':[1317,1317,6317,11317,16317],'50082001':[500,500,4500,8500,12500,16500],
      '50013801':[1600,1700,1750], '50013901':[1250,1350,1450,1550,1650,1750],
      '50051601':[1567,1567,1667,1667,1767,1767,1867,1867], '50074801':[3150,3200,3900,3983,4033],
    } as Record<string,number[]>)[pet.skillId];
    const windows=repeatWindows[pet.skillId];
    const repeated=mixed?undefined:windows && program.parts.flatMap((d,j)=>{
      const w=windows[d.nativeElementId!];
      return w?Array.from({length:d.hits},(_,k)=>Math.round(w.frame*1000/timing.fps)+k*w.interval):tracks[j].frames.map(f=>Math.round(f*1000/timing.fps));
    });
    const discharge=pet.skillId==='50024801'?[1100,1917,2083,2250,2417,2583,2750]:pet.skillId==='50024901'?
      [850,1750,1917,2083,2250,2417,2583,2750,2917,...Array.from({length:40},(_,k)=>2917+(1+Math.floor(k/5))*1250)]:undefined;
    const support=({50000202:27,50000302:20,50000404:22,50013302:15,50013402:19,50016402:20,50016502:20,50016602:25,
      50036503:0,50036603:0,50036703:0,50036801:37,50036901:34,50037001:14,50039901:85,50075101:30,50075401:15,
      50004604:27,50004705:22,50004805:22,50009305:22,50035701:39,50035801:40,
      50036401:51,50037101:74,50053701:122} as Record<string,number>)[pet.skillId];
    const contacts=discharge??repeated??mixed??expected,firstAt=contacts[0]??(support===undefined?pet.durationMs:Math.round(support*1000/60));
    if (contacts.length && !same(contacts,r.rows.filter(row=>!row.derived || row.derived==='奇波周期').map(row=>row.timeMs))) problems.push(`${key} 特技判定帧不符`);
    if (['50020701','50020801','50020901'].includes(pet.skillId) && (first.marks.木 || r.rows[1]?.marks.木!==1)) problems.push(`${key} 藤蔓产印帧不符`);
    const song=program.recovery?.[0]?.energyPercent??0;
    if(first?.timeMs!==firstAt || r.killTimeMs<pet.durationMs || Math.abs(first.energy[0].pet-(energy.max-energy.cost+song*energy.max/100))>1e-6 ||
      first.skillStates?.[0].petRemainingMs!==Math.max(0,(energy.cooldownMs??0)-firstAt)) problems.push(`${key} 施放时间、扣能或冷却错误 ${firstAt}/${first?.timeMs}`);
    if(program.spend) {
      const {element,count}=program.spend;
      const donor=Object.entries(data.joint!.pets).find(([other,s])=>other!==id&&data.petTechniques![s.techniqueId][4]?.gain?.[element]===count)![0];
      const pair=assembleTeam(c,[member('107001',0,donor),{...owner,heroId:'108002'}]);
      const give=pair.actions.find(a=>a.actor===0&&a.source==='pet')!;
      const choices=pair.actions.filter(a=>a.actor===1&&a.source==='pet');
      if(choices.length!==2) problems.push(`${key} 支付候选数 ${choices.length}`);
      for(const choice of choices) {
        const paid=check(`${key} ${choice.id}`,pair,[give,choice]);
        const frame=({50003801:64,50003901:65,50006701:77,50006801:101,50012002:18,50024701:108,50024801:115,50024901:105,50081501:184,50081601:200} as Record<string,number>)[pet.skillId];
        const hit=paid.rows.find(row=>row.skillId===pet.skillId && (pet.skillId==='50005801'?row.hit===4:!frame || row.timeMs-row.startMs===Math.round(frame*1000/60)));
        if(program.spend.kind==='bind'||program.spend.kind==='shock'){
          const control=program.spend.kind==='bind'?hit?.enemies[0]?.bindRemainingMs:hit?.enemies[0]?.shockRemainingMs;
          if(!!control!==!!choice.requirePayment)problems.push(`${key} 首击控制状态错误 ${choice.id}`);
        }
        if(!paid.completed||!hit||(hit.marksBefore?.[element]??0)-(hit.marks[element]??0)!==(choice.requirePayment?count:0)) problems.push(`${key} 实队产印与实付错误 ${choice.id}`);
        payments.push({id,tier:i+1,donor,element,paid:!!choice.requirePayment,before:hit?.marksBefore,after:hit?.marks});
      }
    }
    const j=check(`${key} 合击`,team,[open,joint]);
    const strikes=j.rows.filter(x=>x.derived==='奇波合击');
    const heroHit=j.rows.find(x=>x.skillId===joint.skillId);
    const jointTiming=data.skills[link.skillId];
    const track=contactFrames[link.skillId]?.[data.joint!.skills[link.skillId].elementId];
    const frame=track?.frames[0];
    const frames=(track && jointTiming.players?.[track.player])??jointTiming.frames;
    const duration=Math.round(1000*frames/jointTiming.fps);
    const flight=[50014804,50014904].includes(+link.skillId)?35:[50014704,50015604,50015704,50051804,50060505,50074704].includes(+link.skillId)?37:
      [50000203,50000303,50000417,50002004,50003501,50060605].includes(+link.skillId)?39:[50016703,50049003].includes(+link.skillId)?40:undefined;
    const offset=Math.round(1000*(frame??flight??frames)/jointTiming.fps);
    const jointMs=strikes[0]?.timeMs-open.durationMs;
    const trait=builds.pets[id].traits.map(t=>t.id);
    const nebula=trait.includes('5101604'),origin=nebula?duration:offset;
    const tail=trait.includes('5101319')?10000:trait.includes('5101226')?16000:nebula||trait.includes('5101515')||
      trait.includes('5101206')&&strikes[0]?.calculations?.[0].result.critRate?30000:0;
    const extras=j.rows.filter(t=>t.derived==='奇波附伤');
    const count=nebula?60:tail===10000?6:tail===16000?16:tail===30000?30:trait.includes('5101204')?1:0;
    if(extras.length!==count||extras.some((e,n)=>e.skillId!==link.skillId||e.timeMs!==open.durationMs+origin+
      (nebula?(Math.floor(n/2)+1)*1000:tail===10000?Math.min(5,n+1)*2000:tail?(n+1)*1000:0)))problems.push(`${key} 合击附伤 ${extras.length}/${count}`);
    if (heroHit?.timeMs!==open.durationMs+667 || jointMs!==offset || team.actors[0].jointPet?.part.durationMs!==duration ||
      j.killTimeMs!==open.durationMs+Math.max(joint.durationMs,duration,origin+tail)) problems.push(`${key} 合击时序错误 ${jointMs}/${offset}，结束 ${j.killTimeMs}`);
    const linked=strikes[0]?.calculations?.[0];
    // 107001 的英雄合击与奇波合击不保证谁先命中。按每击前的架势和来源等级独立反算。
    const reductions=[heroHit,strikes[0]].map((row,n)=>{
      const calc=row?.calculations?.[0];
      if(!row||!calc)return null;
      const before=j.rows[row.index-1].enemies[0].toughness;
      const bp=n?1000:4166, panel=calc.panel, f=Math.fround;
      const base=f(f(bp/10000)*f(panel['230']));
      const exact=f(f(base*f(1+(panel['222']??0)/10000))*f(levelPressure(60-(n?level:100),true)));
      const whole=Math.floor(exact),expected=exact-whole===0.5?whole+whole%2:Math.round(exact);
      if(calc.forcedBreak||calc.jointBreak!==expected||row.enemies[0].broken||row.enemies[0].toughness!==before-expected)
        problems.push(`${key} ${n?'奇波':'英雄'}合击削韧 ${calc.jointBreak}/${expected} ${before}→${row.enemies[0].toughness}`);
      return expected;
    });
    if(!j.completed||strikes.length!==1||strikes[0].skillId!==link.skillId||linked?.result.component.ratio!==data.joint!.skills[link.skillId].ratios[i]
      || reductions.includes(null)) problems.push(`${key} 合击缺少独立命中`);
    if(!data.oneBreak?.includes(data.joint!.skills[link.skillId].elementId) ||
       !data.oneBreak?.includes(team.actors[0].jointPet?.part.component.nativeElementId??NaN)) problems.push(`${key} 奇波合击单次击破标志`);
    petRuns.push({id,level,tier:i+1,skill:pet.skillId,damage:r.totalDamage,rows:r.rows.length,first:first?.timeMs,duration:pet.durationMs,directMs:expected,mixedMs:mixed,
      energy:first?.energy[0],cooldown:first?.skillStates?.[0].petRemainingMs,marks:r.rows.at(-1)?.marks,
      joint:link.skillId,jointFrame:frame,launchFrame:flight,jointMs,jointDuration:duration,jointDamage:strikes[0]?.damage,jointExtras:extras.length,jointTail:tail,reductions});
  }
  const real=assembleTeam(c,[member('107001',6,'500001'),member('108002',6,'500602'),member('101014',6,'500249')]);
  const open=real.actions.find(a=>a.actor===0&&a.kind==='星鸣技'&&!a.requirePayment)!;
  for(const enemy of JSON.parse(readFileSync('public/data/enemies.json','utf8')) as Enemy[]) {
    if(enemy.levels.length!==110||enemy.levels.some(([lv,def,hp],i)=>lv!==i+1||!(def>0&&hp>0))) problems.push(`${enemy.id} 等级曲线不完整`);
    const phase=data.enemyPhases?.[enemy.id];
    const points=phase?.joint?.points??[];
    for(const point of points) {
      const r=check(`${enemy.id} 节点`,real,[open],targetWave(1e9,enemy.id,point));
      if(!r.rows.some(row=>row.enemies[0]?.jointRemainingMs===data.joint?.timerMs)) problems.push(`${enemy.id} 未打开合击节点`);
    }
    enemies.push({id:enemy.id,levels:enemy.levels.length,points,stages:phase?.rageStages});
  }
  for(const [hp,maxMs] of [[1,600000],[25000,30000],[1e9,9000]]) {
    const targets=targetWave(hp);
    const result=await solveRotation({auto:true,actions:real.actions,actors:real.actors,segments:[],waves:targets,data,effects:[],beamWidth:4,maxMs});
    const saved={key:'probe',appliedRank:1,skillSelections:{},effects:[],waves:targets,
      solutions:result.solutions.map(({segments,...solution})=>({...solution,order:segments.map(s=>s.id)}))};
    const restored=restoreRotationSolutions(JSON.parse(JSON.stringify(saved)),real.actions);
    if(!restored.length||restored.length!==result.solutions.length||restored[0].killed!==(hp!==1e9)) problems.push(`搜索状态错误 ${hp} ${result.reason}`);
    for(const s of restored) {
      const r=check(`候选 ${hp}/${s.rank}`,real,s.segments,targets,maxMs);
      if(!same(summary(r).slice(0,5),[true,s.killed,s.killTimeMs,s.totalDamage,s.remainingHp])) problems.push(`回填失配 ${hp}/${s.rank}`);
    }
    if(saved.solutions.length) {
      saved.solutions[0].order=['不存在的动作'];
      if(restoreRotationSolutions(saved,real.actions).length) problems.push('错误恢复过期候选');
    }
    search.push({hp,maxMs,evaluated:result.evaluated,solutions:result.solutions.map(s=>[s.order,s.totalDamage,s.killTimeMs,s.remainingHp])});
  }
  return {heroRuns,petRuns,jointHeroes,payments,enemies,search,problems};
}
