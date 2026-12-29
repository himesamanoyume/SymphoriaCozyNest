import {singleTick,type PetOutcome, type PetPart} from '../combat/rules/petSecondary';
import {combineTags,type TargetTags} from '../combat/rules/petOpening';

export interface TagTrial {
  at:number; targets:readonly string[]; chance:number; bleed:boolean; duration:number;
  /** 同一发星云四个结果互斥，麻痹只保留 9500 毫秒。 */
  gate?:ProcGate;
}

/** 每个来源独立。只保留截至当前仍未取得指定标签的概率质量；不合标签的成功也会占冷却。 */
function present(trials:readonly TagTrial[],target:string,time:number,bleed:boolean){
  let absent=1;
  const locked:{due:number;mass:number}[]=[];
  for(const t of trials){
    const gate=t.gate,nebula=gate&&gate.due-t.at===5000;
    const p=!t.targets.includes(target)||t.at+t.duration<=time?0:nebula?
      t.chance*(bleed?1:t.at+9500>time?3:2)/4:bleed&&!t.bleed?0:t.chance;
    if(!gate){absent*=1-p;continue;}
    // 窗口左侧多保留一个冷却，首个有效判定以前的占用直接用历史就绪率恢复。
    const ready=absent===1?gate.ready:Math.max(0,absent-locked.reduce((s,l)=>s+(l.due>t.at?l.mass:0),0));
    if(gate.chance>p)locked.push({due:gate.due,mass:ready*(gate.chance-p)});
    absent-=p*ready;
  }
  return Math.min(1,Math.max(0,1-absent));
}

export interface CurseWindow {until:number;mass:number}
/** 合并类型 5 不替换。各个首次生效时间互斥，同一目标跨来源共享空闲概率。 */
export function curseMass(windows:readonly CurseWindow[]|undefined,at:number){
  return Math.min(1,windows?.reduce((n,w)=>w.until>at?n+w.mass:n,0)??0);
}

export function targetTags(histories:Iterable<{trials?:readonly TagTrial[]}>,target:string,time:number,bleedUntil=0,shockUntil=0,curse=0):TargetTags|undefined {
  if(bleedUntil>time)return {tagged:1,bleed:1};
  let tags={tagged:shockUntil>time?1:curse,bleed:0};
  for(const {trials} of histories)if(trials?.length){
    tags=combineTags(tags,{tagged:present(trials,target,time,false),bleed:present(trials,target,time,true)});
  }
  return tags.tagged?tags:undefined;
}

/** 替换型效果按新层替代旧层估算。公式116的合并型效果单独保留起点和原始面板。 */
export interface PeriodicStacks {
  limit: number;
  outcomes: PetOutcome[];
  /** 更晚施加的同名效果占用后，当前来源还能保留 0..limit 层的概率。 */
  available: number[];
  layerId?:number;
  layerResults?:PetPart['layerResults'];
  until?:number;
}

export interface ProcGate {actor:number; at:number; due:number; ready:number; chance:number}

/** 一次成功才进入冷却。四选一的控制分支也占用同一个冷却。 */
export function gateRoll(actor:number,at:number,interval:number,chance:number,prior:readonly {due:number;mass:number}[]=[]){
  const pending=prior.filter(e=>e.due>at);
  const ready=Math.max(0,1-pending.reduce((n,e)=>n+e.mass,0));
  const due=at+interval;
  return {gate:{actor,at,due,ready,chance},pending:[...pending,{due,mass:ready*chance}]};
}

/** 先按各来源独立冷却展开，再减去已经持有该元素的同一组历史。空层也可能正处于冷却。 */
export function vacantLayers(at:number,layer:number,gate:ProcGate|undefined,
  histories:ReadonlyMap<number,{procCooldowns?:readonly {due:number;mass:number}[];trials?:readonly TagTrial[]}>){
  let states:{probability:number;locks?:Record<number,number>}[]=[{probability:gate?.ready??1}];
  for(const [actor,h] of histories){
    if(actor===gate?.actor||!h.procCooldowns?.length)continue;
    const last=h.trials?.[h.trials.length-1]?.gate;
    if(!last||!gateAffects(last,layer))continue;
    const pending=h.procCooldowns.filter(p=>p.due>at);
    if(!pending.length)continue;
    const ready=Math.max(0,1-pending.reduce((s,p)=>s+p.mass,0));
    states=states.flatMap(s=>[{...s,probability:s.probability*ready},...pending.map(p=>({
      probability:s.probability*p.mass,locks:{...s.locks,[actor]:p.due},
    }))]);
  }
  const vacant=new Map<string,typeof states[number]>();
  for(const s of states){
    const key=JSON.stringify(s.locks??{}),old=vacant.get(key);
    if(old)old.probability+=s.probability;else vacant.set(key,s);
  }
  return {
    occupy(o:PetOutcome){
      const locks=o.locks&&Object.fromEntries(Object.entries(o.locks).filter(([,due])=>due>at));
      const s=vacant.get(JSON.stringify(locks??{}));
      if(s)s.probability-=o.probability;
    },
    fresh(outcomes:PetOutcome[]){
      return [...vacant.values()].flatMap(s=>s.probability<=1e-12?[]:outcomes.map(o=>({...o,
        locks:gate?{...s.locks,[gate.actor]:gate.due}:s.locks,probability:o.probability*s.probability})));
    },
  };
}

export function gateAffects(gate:ProcGate,layer:number){
  return layer===14001||layer===14003&&gate.due-gate.at===5000;
}

export function periodicStacks(limit:number, ticks:number, outcomes:PetOutcome[],layerId?:number,layerResults?:PetPart['layerResults'],until?:number): PeriodicStacks {
  const available=Array<number>(limit+1).fill(0);
  available[limit]=1;
  return {limit,available,layerId,layerResults,until,outcomes:outcomes.map(o=>({...o,until,result:singleTick(o.result,ticks)}))};
}

/** 旧时钟仍然有效的分支互斥。命中则合层续期，未命中则保留旧到期时刻。
 * 只在原先没有该效果的分支上新建时钟；混沌星云等概率来源不能无条件续期。 */
export function mergeLayers(prior:PeriodicStacks,incoming:PeriodicStacks,at:number,gate?:ProcGate,occupy?:(o:PetOutcome)=>void) {
  const weights=Array<number>(incoming.limit+1).fill(0);
  for(const o of incoming.outcomes)weights[o.layers!]+=o.probability;
  const success=weights.reduce((a,b)=>a+b,0);
  const miss=Math.max(0,1-(gate?.chance??success));
  const merged=new Map<number|string,PetOutcome>(),kept:PetOutcome[]=[];
  const residual=new Map<string,PetOutcome>();
  const keep=(o:PetOutcome)=>{
    if(!o.locks){kept.push(o);return;}
    const locks=Object.fromEntries(Object.entries(o.locks).filter(([,due])=>due>at));
    const key=`${o.branch}:${o.layers}:${o.until}:${JSON.stringify(locks)}`;
    const old=residual.get(key);
    if(old)old.probability+=o.probability;
    else residual.set(key,{...o,locks});
  };
  for(const o of prior.outcomes){
    if(o.until!<=at){if(!incoming.outcomes.length)kept.push(o);continue;}
    if(gate&&(o.locks?.[gate.actor]??0)>at){keep(o);continue;}
    occupy?.(o);
    const active=o.locks&&Object.fromEntries(Object.entries(o.locks).filter(([,due])=>due>at));
    const locks=gate?{...active,[gate.actor]:gate.due}:active;
    if(miss>0)keep({...o,probability:o.probability*miss});
    if(gate&&gate.chance>success)keep({...o,locks,probability:o.probability*(gate.chance-success)});
    for(let n=1;n<weights.length;n++){
      if(!weights[n])continue;
      const branch=o.branch!,layers=Math.min(prior.limit,o.layers!+n);
      const id=branch*(prior.limit+1)+layers;
      const key=locks?`${id}:${JSON.stringify(locks)}`:id;
      const old=merged.get(key),probability=o.probability*weights[n];
      if(old)old.probability+=probability;
      else merged.set(key,{branch,layers,probability,locks,until:incoming.until,result:prior.layerResults![branch][layers-1],
        labels:[...o.labels.slice(0,-1),`${o.result.component.name}${layers}层`]});
    }
  }
  return {kept:[...kept,...residual.values()],merged:[...merged.values()]};
}

export function reserveNewStacks(prior:PeriodicStacks, newer:PeriodicStacks): PeriodicStacks {
  const occupied=Array<number>(newer.limit+1).fill(0);
  for (const o of newer.outcomes) occupied[o.result.component.hits]+=o.probability;
  occupied[0]=Math.max(0,1-occupied.reduce((sum,p)=>sum+p,0));
  const available=Array<number>(prior.limit+1).fill(0);
  for(const [space,weight] of prior.available.entries()) if(weight) {
    for(const [count,chance] of occupied.entries()) if(chance) available[Math.max(0,space-count)]+=weight*chance;
  }
  return {...prior,available};
}

export function remainingOutcomes(stacks:PeriodicStacks) {
  const result:PetOutcome[]=[];
  for (const o of stacks.outcomes) {
    const full=o.result.component.hits;
    const weights=Array<number>(full+1).fill(0);
    for(const [space,chance] of stacks.available.entries()) weights[Math.min(full,space)]+=chance;
    for(let hits=1;hits<=full;hits++) {
      const probability=weights[hits]*o.probability;
      if (!probability) continue;
      const scale=hits/full;
      result.push({probability,labels:hits===full?o.labels:[...o.labels,`刷新后保留${hits}层`],result:{...o.result,
        component:{...o.result.component,hits},normal:o.result.normal*scale,critical:o.result.critical*scale,expected:o.result.expected*scale}});
    }
  }
  return result;
}
