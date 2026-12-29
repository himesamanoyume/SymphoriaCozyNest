import type { DamageComponent } from '../../logic/skills';
import type { RotationSegment, RotationTiming } from '../../rotation/types';
import { contactFrames, petEventFrames, petTimings, repeatWindows, forest, vineElement, launchTracks, projectileContacts } from '../../data/combatRules';
import { cycleImpact, heatContact, stormTimes, techniqueTiming } from './petHits';

interface Contact { at:number; index:number; hit:number; execute?:boolean }
type Part={part:Pick<RotationSegment,'component'|'skillId'|'source'|'delayMs'|'beforeAction'|'consume'|'produce'>; skipped?:string; derived?:string};

export function playerDuration(timing:RotationTiming,player:number) {
  const frames=timing.players?.[player];
  return frames ? Math.round(frames*1000/timing.fps) : Math.round(timing.seconds*1000);
}

// 星光的每个档位增加一轮小弹，大弹只在最后一轮发射。灵狐的追加行只由已授权的条件生成。
export function petPlayer(owner:string,parts:readonly Pick<RotationSegment,'component'>[]) {
  const nodes=petEventFrames[owner];
  if(!nodes?.bursts || nodes.bursts.length<2)return;
  if(nodes.reset)return nodes.bursts.findIndex(shots=>shots.length===parts[0].component.hits+1);
  return Number(parts.some(p=>p.component.key===`${owner}:technique:fate`));
}

export function petBranchTimes(owner:string,timing:RotationTiming,player:number) {
  const nodes=petEventFrames[owner],shots=nodes?.bursts?.[player];
  if(!shots)return;
  const duration=playerDuration(timing,player);
  if(nodes.reset) {
    const flight=duration-shots[shots.length-1];
    return [shots.slice(0,-1).map(t=>t+flight),[duration]];
  }
  if(!player)return [shots];
  // 梦华九尾第76帧只生成一个母弹，三团爆炸时间不明；保留正文次数，估在动作末。
  if(owner==='50061101')return [shots.slice(1),[duration,duration,duration]];
  const count=nodes.bursts![0].length;
  return [shots.slice(0,count),shots.slice(count)];
}

// 发射数与正文一致时按近身全中。单发多次接触缺间隔时仍在动作末结算。
function petBurstTimes(owner:string,index:number,hits:number,shots:readonly number[],duration:number,timing:RotationTiming) {
  const nodes=petEventFrames[owner];
  const together=(at=duration)=>Array<number>(hits).fill(at);
  switch(owner) {
    case '50018001': case '50057501': return; // 直接框已经覆盖正文，发射物不再计伤。
    case '50008201': case '50071401': case '50071501': return index===(owner==='50008201'?1:2)?together():undefined;
    case '50008503': return index===1?[shots[0]]:undefined; // 只登记一次燃烧周期。
    case '50015702': case '50015802': return index===1?together():undefined;
    case '50074702': return index===0?shots:together(Math.round(nodes.impact!*1000/timing.fps));
    case '50004401': case '50005504': case '50054401': return shots;
    case '50025901': return shots.slice(0,2); // 两轮各取中心光束，第二轮两侧延迟250毫秒，不另计。
    case '50005601': return index===0?shots:together(Math.round(nodes.buff!*1000/timing.fps));
    case '50022001': return index===0?shots.slice(0,-1):together();
    case '50031302': return index===0?shots.slice(0,-2):together();
    case '50035601': return index===0?shots.slice(0,-1):index===1?[shots[shots.length-1]]:together();
    case '50026001': return [...new Set(shots)]; // 每轮环形三束按同一目标接触一束。
    case '50087101': return index===0?[shots[0]]:together(); // 十个阵位不能直接拆作十三束。
    case '50030401': case '50030501': case '50030601': {
      if(index)return;
      // 风暴各批均分正文次数，首跳按生成即接触，最后一批截止于独立消散框之前。
      return stormTimes(owner,hits,shots,timing.fps);
    }
    default: return together();
  }
}

// 未进入多轮发射表的单次齐射，以及正文与窗口冲突的两招。时间按各自动作帧率折算。
// 电灵偶只有六次可定位，另两次保留在动作末；炽龙砸地缺两击放在该阶段结束，
// 喷射按两轮各框分摊正文次数，不再叠加同档同削韧的另一条喷射分支。
export const petPhases:Record<string,[number,number[]][]>= {
  50004302:[[500043007,[21]]],50005401:[[500054000,Array(6).fill(29)]],50005801:[[500058004,Array(7).fill(20)]],
  50046701:[[500467003,[42]]],50089601:[[500896000,[75]]],
  50017502:[[500175010,[51,57,108,114,168,174,240,240]]],
  50076601:[[500766032,[86]],[500766040,[86,92,98,98]],[500766014,[112]],[500766023,[112,130,186,204]],
    [500766042,[112,130,148,186,186,186,204,204,204,222]],[500766024,[288,300]],[500766041,[288,294,300]]],
};
export function phaseSchedule(owner:string,parts:readonly Part[],timing:RotationTiming,duration:number) {
  const phases=petPhases[owner];
  if(timing.fps!==(owner==='50005801'?120:60)||duration!==playerDuration(timing,0)||parts.length<phases.length)return;
  const events:Contact[]=[];
  for(const [index,{part,skipped,derived}] of parts.entries()){
    if(skipped||derived||part.source!=='pet'||part.skillId!==owner||index&&(part.delayMs||part.beforeAction))return;
    if(index>=phases.length){if(!part.component.secondary||owner!=='50005801')return;continue;}
    const [el,frames]=phases[index];
    if(part.component.nativeElementId!==el||part.component.hits!==frames.length)return;
    for(const [hit,frame] of frames.entries())events.push({index,hit,at:Math.round(frame*1000/timing.fps)});
  }
  events.sort((a,b)=>a.at-b.at);
  if(events[events.length-1].at>duration)return;
  return {owner,player:0,charge:0,events,tail:phases.length,last:events[events.length-1].index,paidAt:owner==='50005801'?events[3].at:undefined};
}

// 单个持续判定从首次接触起按原始毫秒间隔推进，上限取同档正文。放电前冲三个
// 8000ms 间隔的框按单目标只中第一个估算，后面的独立爆发全部保留。
export function petWindowSchedule(owner:string,parts:readonly Part[],timing:RotationTiming,duration:number) {
  const nodes=petEventFrames[owner], windows=repeatWindows[owner];
  const player=nodes?.bursts && nodes.bursts.length>1 ? petPlayer(owner,parts.map(p=>p.part))! : 0;
  if(player<0 || duration!==playerDuration(timing,player) || !nodes?.bursts && timing.fps!==60)return;
  const branches=nodes?.bursts && nodes.bursts.length>1 ? petBranchTimes(owner,timing,player):undefined;
  const discharge=owner==='50024801'||owner==='50024901';
  const ms=(frame:number)=>Math.round(frame*1000/timing.fps);
  const events:Contact[]=[];
  let last=0,tail=0;
  for(const [index,{part,skipped,derived}] of parts.entries()) {
    const d=part.component,el=d.nativeElementId;
    if(skipped || derived || part.source!=='pet'||part.skillId!==owner || index && (part.delayMs||part.beforeAction||
      Object.values(part.consume).some(Boolean)||Object.values(part.produce).some(Boolean)))return;
    if(d.secondary)break;
    if(!el||d.nativeSkillId!==owner||!d.hits)return;
    const window=windows?.[el];
    const burst=branches?branches[index]:nodes?.bursts && petBurstTimes(owner,index,d.hits,nodes.bursts[0],duration,timing);
    if(burst) {
      const cycle=techniqueTiming(owner,d);
      if(burst.length!==(cycle?1:d.hits))return;
      for(const [hit,at] of burst.entries())events.push({index,hit,at});
      if(cycle){tail++;continue;}
    } else if(nodes?.shots) {
      const shots=nodes.shots;
      if(index===0 && d.hits===shots.length) {
        const offset=owner==='50051701'?0:duration-shots[shots.length-1];
        if(offset<0)return;
        for(const [hit,time] of shots.entries())events.push({index,hit,at:time+offset});
      } else if(index===1&&d.hits===1)events.push({index,hit:0,at:duration});
      else return;
    } else if(owner==='50003801'||owner==='50003901') {
      // 两次直接踩踏，其余爆炸缺碰撞记录，按动作末命中。
      const frames=contactFrames[owner]?.[el]?.frames;
      if(!index && frames?.length!==2)return;
      for(let hit=0;hit<d.hits;hit++)events.push({index,hit,at:frames?.[hit]?ms(frames[hit]):duration});
    } else if(window) {
      if((d.hits-1)*window.interval*timing.fps>=window.frames*1000)return;
      for(let hit=0;hit<d.hits;hit++)events.push({index,hit,at:heatContact(owner,d,hit)??ms(window.frame)+hit*window.interval});
    } else if(nodes?.launch && techniqueTiming(owner,d)) {
      // 第175帧五枚同时发射，沿用八轮等间隔；周期登记不占用一击，也不提前结算。
      events.push({index,hit:0,at:ms(nodes.launch)});
      tail++;continue;
    } else {
      const track=contactFrames[owner]?.[el];
      if(!track||track.player!==0)return;
      const frames=discharge&&index===0?[track.frames[0],...track.frames.slice(3)]:track.frames;
      if(frames.length!==d.hits)return;
      for(const [hit,frame] of frames.entries())events.push({index,hit,at:ms(frame)});
    }
    last=index;tail++;
  }
  if(!events.length||parts.slice(tail).some(p=>!p.part.component.secondary||p.part.delayMs||p.part.beforeAction))return;
  events.sort((a,b)=>a.at-b.at);
  const paidAt=nodes?.payment?ms(nodes.payment):undefined;
  if(events[events.length-1].at>duration||paidAt!==undefined&&!events.some(e=>e.at===paidAt))return;
  return {owner,player,events,charge:0,tail,last,paidAt};
}

/** 轴首沿用排轴的接触规则。已拆开的交错段保留本击帧；缺少碰撞间隔的尾行估在动作末。 */
export function openingClock(owner:string,segments:readonly DamageComponent[]){
  const timing=petTimings[owner];
  if(!timing)return cycleImpact.bind(null,owner);
  const parts:Part[]=segments.map(component=>({part:{component,skillId:owner,source:'pet',delayMs:0,consume:{},produce:{}}}));
  const first=segments[0]?.nativeElementId;
  const player=petPlayer(owner,parts.map(p=>p.part))??(first===undefined?0:contactFrames[owner]?.[first]?.player??0);
  const duration=playerDuration(timing,player);
  const schedule=petPhases[owner]?phaseSchedule(owner,parts,timing,duration):petWindowSchedule(owner,parts,timing,duration);
  const times=new Map<DamageComponent,number[]>();
  if(segments.length===1){
    const shots=petVolley(owner,segments[0],timing,duration);
    if(shots)times.set(segments[0],shots);
  }
  for(const {index,hit,at} of schedule?.events??[]){
    const part=segments[index];
    const list=times.get(part)??[];
    list[hit]=at;
    times.set(part,list);
  }
  return (part:DamageComponent,hit:number)=>{
    const cycle=cycleImpact(owner,part,hit);
    if(cycle)return cycle;
    const track=contactFrames[owner]?.[part.nativeElementId!]?.frames;
    const frame=part.hitFrames?.[hit]??(track?.length===part.hits?track[hit]:undefined);
    const at=times.get(part)?.[hit]??(frame===undefined?duration:Math.round(frame*1000/timing.fps));
    return {at,after:-1};
  };
}

export const petShieldFrames:Readonly<Record<string,number>>={50004805:22,50036503:31,50036603:29,50036703:17,50075401:20};
export function petVolley(owner:string,d:DamageComponent,timing:RotationTiming,duration:number){
  if(duration!==playerDuration(timing,0))return;
  // 幻惑之风两股同时发射，每股四次接触。按重复间隔倒排，末轮按动作末估算。
  if(owner==='50018502'&&d.nativeElementId===500185003&&d.hits===8){
    const gap=projectileContacts[500185021].repeat;
    const times=Array.from({length:8},(_,hit)=>duration-(3-Math.floor(hit/2))*gap);
    if(times[0]>=Math.round(launchTracks[owner].shots[0].frame*1000/timing.fps))return times;
  }
  const vine=vineElement(owner);
  if(vine&&d.nativeElementId===vine&&d.hits===2&&timing.fps===forest.fps)
    return [contactFrames[owner][vine].frames[0],forest.spawn].map(frame=>Math.round(frame*1000/timing.fps));
  return volleyTimes(d,timing,duration);
}

export function volleyOf(d:DamageComponent) {
  if (!d.nativeSkillId || d.secondary || d.castOnly || d.inactiveVariant || d.reference) return;
  const track=launchTracks[d.nativeSkillId];
  if (track && track.element===d.nativeElementId && track.shots.length===d.hits) return track;
}

/** 发射时差有配置，飞行距离没有。按同批等飞行时间、末发在动作结束时命中估算。 */
export function volleyTimes(d:DamageComponent,timing:RotationTiming,duration:number) {
  const track=volleyOf(d);
  if (!track || !(timing.fps>0) || duration!==playerDuration(timing,track.player)) return;
  const times=track.shots.map(s=>Math.round(s.frame*1000/timing.fps)+s.delay);
  const flight=duration-times[times.length-1];
  // 艾妮丝两轮共十四发，与普三采用相同的近身估算。保留实际发射间隔，独立结算后摇。
  if (flight>0) return track.element===112002116 ? times : times.map(ms=>ms+flight);
}

