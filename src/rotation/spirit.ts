import type { DamageComponent } from '../logic/skills';
import type { RotationData, RotationSegment } from './types';
import { contactOf } from '../combat/formulas/contacts';
import { contactFrames, launchTracks, spiritTiming, summonBehavior } from '../data/combatRules';
import { volleyTimes } from './contacts';

export interface SpiritAttack { time:number; part:RotationSegment; hit:number; total:number; cast?:number }

export type SpiritCycle = ({kind:'勇气之灵'} | {kind:'智慧之灵';key:symbol}) & {
  action: RotationSegment;
  next: number;
  round: number;
  readonly attacks: readonly SpiritAttack[];
  wave?: number;
}

/** 图腾组按出生即启动、每轮重新选敌估算。手填收支、行前条件和充能只属于本体。 */
export function wisdomCycle(action:RotationSegment, born:number, cast:number, hits:NonNullable<DamageComponent['nativeHits']>):SpiritCycle {
  const attacks=hits.map(([frame,nativeElementId,ratio],index)=>{
    const component={...action.component,hits:1,nativeHits:undefined,hitFrames:[frame],nativeElementId,ratio,summonCast:false};
    const part:RotationSegment={...action,component,kind:'召唤物',parts:undefined,beforeAction:undefined,
      requirePayment:false,heals:false,durationMs:0,chainMs:0,cooldownMs:0,hitCooldownMs:undefined,energyCost:0,consume:{},produce:{},delayMs:0};
    return {part,cast,time:born+Math.round(frame*1000/60),hit:index+1,total:hits.length};
  });
  return {kind:'智慧之灵',key:Symbol(),action,attacks,round:0,next:attacks[0].time};
}

/** 四招的动作时长来自同级原生动作，冷却和初始等待由双端校验器核对。
 * 同优先级轮换估算。啃咬首击为直接攻击，另外三枚同帧发射；冰锥只用一套播放器。
 * 时间表只读；搜索分叉只复制下一次攻击的下标与时刻。 */
export function spiritCycle(action:RotationSegment, moves:DamageComponent[], written:RotationSegment[],
  start:number, timings:RotationData['skills']):SpiritCycle|undefined {
  const choices=moves.map((component,i)=>{
    const row=written.find(p=>p.component.key===component.key);
    const origin=row??action;
    const part:RotationSegment={...origin,component,componentKey:component.key,kind:'召唤物',
      parts:undefined,requirePayment:false,heals:false,durationMs:0,chainMs:0,cooldownMs:0,hitCooldownMs:undefined,
      energyCost:0,consume:{},produce:i===0?{冰:1}:{},delayMs:0};
    const id=component.nativeSkillId as keyof typeof summonBehavior.moves;
    const timing=timings[id],config=summonBehavior.moves[id];
    const duration=Math.round(timing?.seconds*1000);
    const direct=contactOf(component);
    let hits=direct?.frames.map(frame=>Math.round(frame*1000/timing.fps));
    if (component.nativeElementId===310963001 && component.hits===1+launchTracks[id].shots.length) {
      const first=contactFrames[id][310963001].frames[0];
      hits=[Math.round(first*1000/timing.fps),...launchTracks[id].shots.map(()=>duration)];
    } else if (!hits && timing) hits=volleyTimes(component,timing,duration);
    return {part,ready:start+config.initial,cooldown:config.cooldown,
      wait:row?.delayMs??0,duration,hits:hits??Array<number>(component.hits).fill(duration)};
  });
  if (choices.length!==4 || choices.some(m=>!Number.isFinite(m.duration) || m.duration<=0)) return;
  const attacks:SpiritAttack[]=[];
  let time=start;
  // 旧轴里附在本次星决上的召唤物行只提供目标数和首次行前等待，不额外再打一轮。
  while (time<start+spiritTiming.ms) {
    const earliest=Math.min(...choices.map(m=>m.ready));
    time=Math.max(time,earliest);
    const index=choices.findIndex(m=>m.ready<=time);
    const [move]=choices.splice(index,1);
    time+=move.wait;
    move.wait=0;
    move.ready=time+move.cooldown;
    const total=move.hits.length;
    const part=total===1?move.part:{...move.part,component:{...move.part.component,hits:1}};
    for (const [hit,offset] of move.hits.entries()) {
      if (time+offset>=start+spiritTiming.ms) break;
      attacks.push({time:time+offset,part,hit:hit+1,total});
    }
    time+=move.duration;
    if (move.cooldown) choices.push(move); // 降临仅一次。
  }
  if (attacks.length) return {kind:'勇气之灵',action,attacks,round:0,next:attacks[0].time};
}
