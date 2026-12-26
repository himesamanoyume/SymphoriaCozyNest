import { contactOf } from '../combat/formulas/contacts';
import { balanceTiming, bridgeWindows, contactFrames, forest, paymentFrames, type BridgeWindow } from '../data/combatRules';
import { techniqueTiming } from '../combat/rules/petHits';
import { isSummonHit } from '../combat/formulas/summons';
import type { RotationData, RotationSegment, RotationTiming } from './types';
import type { DamageComponent } from '../logic/skills';

export function playerDuration(timing:RotationTiming,player:number) {
  const frames=timing.players?.[player];
  return frames ? Math.round(frames*1000/timing.fps) : Math.round(timing.seconds*1000);
}

export function componentDuration(d:DamageComponent,timing:RotationTiming) {
  // 佩佩四段各自有独立的直接判定，持印替换沿用同段时钟。
  const player=d.nativeSkillId==='10100843' && d.balanceStage ? d.balanceStage-1 : contactOf(d)?.player;
  return player===undefined ? Math.round(timing.seconds*1000) : playerDuration(timing,player)+chargeMs(d,timing);
}

function chargeMs(d:DamageComponent,timing:RotationTiming) {
  return d.nativeSkillId==='10100843' && d.balanceStage ? Math.round(balanceTiming.charge[d.balanceStage-1]*1000/timing.fps) : 0;
}

interface Contact { at:number; index:number; hit:number }

/** 一次施放只用一套播放器和时钟。已录入行间等待、分支未对齐、弹道混合或
 * 多个普攻子动作时保留原有顺序；不把彼此独立的第 0 帧当作同时开始。 */
export function contactSchedule(parts:readonly {part:RotationSegment; skipped?:string; derived?:string}[],
  timings:RotationData['skills'], duration:number) {
  const owner=parts[0]?.part.component.nativeSkillId;
  if (!owner) return;
  const timing=timings[owner];
  if (!timing || timing.fps<=0) return;
  // 森境鹿的第二击来自静止区域，按目标已在范围内估算。不要把出生帧混入直接攻击表。
  if (owner==='50020901' && parts.length===1 && parts[0].part.source==='pet' && !parts[0].skipped &&
      parts[0].part.component.nativeElementId===forest.element && parts[0].part.component.hits===2 &&
      timing.fps===forest.fps && duration===playerDuration(timing,0)) {
    const frames=[contactFrames[owner][forest.element].frames[0],forest.spawn];
    return {owner,player:0,charge:0,tail:1,last:0,paidAt:undefined,
      events:frames.map((frame,hit)=>({index:0,hit,at:Math.round(frame*1000/timing.fps)}))};
  }
  if (!parts[0].part.component.hitFrames) return;
  const charge=chargeMs(parts[0].part.component,timing);
  const events:Contact[]=[];
  let player:number|undefined, previous=-1;
  for (const [index,{part,skipped,derived}] of parts.entries()) {
    const d=part.component;
    if (index && (part.delayMs || part.beforeAction)) return;
    if (d.mark || d.markParent || skipped) break;
    if (derived || d.nativeSkillId!==owner || isSummonHit(d) || d.discharge || d.coffinCycles
      || d.mapleField || d.bloom || d.secondary || !d.hitFrames || part.source==='pet' && techniqueTiming(part.skillId,d)) return;
    const track=contactOf(d);
    if (!track || player!==undefined && track.player!==player || track.frames[0]<previous) return;
    player=track.player;
    previous=track.frames[0];
    for (const [hit,frame] of track.frames.entries()) events.push({index,hit,at:charge+Math.round(frame*1000/timing.fps)});
  }
  if (!events.length || player===undefined || Math.abs(playerDuration(timing,player)+charge-duration)>0.01) return;
  const tail=events[events.length-1].index+1;
  if (parts.slice(tail).some(({part,skipped})=>part.delayMs || part.beforeAction ||
    !skipped && !part.component.mark && !part.component.markParent && !(part.component.secondary && part.source==='pet'))) return;
  events.sort((a,b)=>a.at-b.at);
  const last=events[events.length-1];
  if (last.at>Math.round(duration) || events[0].at<=0) return;
  const payment=paymentFrames[owner], at=Math.round(payment*1000/timing.fps);
  // 费用跟在对应命中后。若用户给更晚的攻击填了收支，保留录入顺序，不能借用未来库存。
  const paidAt=payment && player===(owner==='10900149'?1:0) && events.some(e=>e.at===at) && !events.some(e=>{
    if (e.at<=at || e.hit) return false;
    const {consume,produce}=parts[e.index].part;
    return Object.values(consume).some(Boolean) || Object.values(produce).some(Boolean);
  }) ? at : undefined;
  return {events,tail,last:last.index,owner,player,charge,paidAt};
}

/** 只在已排完实际判定和费用后保留可选窗口。佩佩的组 2 仅对应主动续接下一段蓄力。 */
export function recoveryWindows(schedule:NonNullable<ReturnType<typeof contactSchedule>>,fps:number) {
  const {owner,player,charge,events}=schedule;
  const step=charge && balanceTiming.steps[player];
  const windows:readonly BridgeWindow[]=step ? [{player,start:step[0],end:step[1],target:'10100842',index:player+1,inputs:'1'}]
    : bridgeWindows[owner]??[];
  const ms=(frame:number)=>charge+Math.round(frame*1000/fps);
  return windows.filter(w=>w.player===player && ms(w.start)>=events[events.length-1].at)
    .map(w=>({...w,start:ms(w.start),end:ms(w.end)}));
}

export function matchesBridge(w:BridgeWindow,next:RotationSegment) {
  const d=next.parts?.[0]?.component??next.component;
  if (next.source!=='hero' || next.delayMs || next.prerequisiteMissing || d.pickup || d.mark || d.secondary) return false;
  if (w.target==='10100842') return d.nativeSkillId==='10100843' && d.balanceStage===w.index!+1;
  if (w.target) return d.nativeSkillId===w.target && contactOf(d)?.player===w.index;
  // 仅开放普攻及三个技能都允许的普通窗口。追击和直接派生普攻第四段只能按指定目标进入。
  return w.inputs==='A123' && d.nativeElementId!==109001021 && ['普攻','重击','星鸣技','星决技'].includes(next.kind??d.category);
}
