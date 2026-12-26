import type { DamageComponent } from '../logic/skills';
import type { RotationData, RotationSegment } from './types';
import { contactOf } from '../combat/formulas/contacts';
import { spiritTiming } from '../data/combatRules';

export interface SpiritCycle {
  kind: '勇气之灵';
  action: RotationSegment;
  next: number;
  round: number;
  readonly attacks: readonly { time: number; part: RotationSegment }[];
}

/** 四招的动作时长来自同级原生动作，冷却和初始等待由双端校验器核对。
 * 同优先级轮换估算。降临、撕裂用直接判定帧，混合弹道招式仍按动作末全中。
 * 时间表只读；搜索分叉只复制下一次攻击的下标与时刻。 */
export function spiritCycle(action:RotationSegment, moves:DamageComponent[], written:RotationSegment[],
  start:number, timings:RotationData['skills']):SpiritCycle|undefined {
  const choices=moves.map((component,i)=>{
    const row=written.find(p=>p.component.key===component.key);
    const origin=row??action;
    const part:RotationSegment={...origin,component,componentKey:component.key,kind:'召唤物',
      parts:undefined,requirePayment:false,heals:false,durationMs:0,chainMs:0,cooldownMs:0,hitCooldownMs:undefined,
      energyCost:0,consume:{},produce:i===0?{冰:1}:{},delayMs:0};
    const timing=timings[component.nativeSkillId!];
    const duration=Math.round(timing?.seconds*1000);
    const frame=component.hits===1 && contactOf(component)?.frames[0];
    const hit=frame && frame<=timing?.frames ? Math.round(frame*1000/timing.fps) : duration;
    return {part,ready:start+(component.nativeSkillId==='31096303'?6000:0),
      wait:row?.delayMs??0, duration,hit};
  });
  if (choices.length!==4 || choices.some(m=>!Number.isFinite(m.duration) || m.duration<=0)) return;
  const attacks:{time:number;part:RotationSegment}[]=[];
  let time=start;
  // 旧轴里附在本次星决上的召唤物行只提供目标数和首次行前等待，不额外再打一轮。
  while (time<start+spiritTiming.ms) {
    const earliest=Math.min(...choices.map(m=>m.ready));
    time=Math.max(time,earliest);
    const index=choices.findIndex(m=>m.ready<=time);
    const [move]=choices.splice(index,1);
    time+=move.wait;
    move.wait=0;
    move.ready=time+4000;
    const impact=time+move.hit;
    if (impact>=start+spiritTiming.ms) break;
    time+=move.duration;
    if (attacks.length) choices.push(move); // 降临仅一次。
    attacks.push({time:impact,part:move.part});
  }
  if (attacks.length) return {kind:'勇气之灵',action,attacks,round:0,next:attacks[0].time};
}
