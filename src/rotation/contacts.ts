import { contactOf } from '../combat/formulas/contacts';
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
  return player===undefined ? Math.round(timing.seconds*1000) : playerDuration(timing,player);
}

interface Contact { at:number; index:number; hit:number }

/** 一次施放只用一套播放器和时钟。已录入行间等待、分支未对齐、弹道混合或
 * 多个普攻子动作时保留原有顺序；不把彼此独立的第 0 帧当作同时开始。 */
export function contactSchedule(parts:readonly {part:RotationSegment; skipped?:string; derived?:string}[],
  timings:RotationData['skills'], duration:number) {
  const owner=parts[0]?.part.component.nativeSkillId;
  if (!owner || !parts[0].part.component.hitFrames) return;
  const timing=timings[owner];
  if (!timing || timing.fps<=0) return;
  const events:Contact[]=[];
  let player:number|undefined, previous=-1;
  for (const [index,{part,skipped,derived}] of parts.entries()) {
    const d=part.component;
    if (index && (part.delayMs || part.beforeAction)) return;
    if (d.mark || d.markParent || skipped) break;
    if (derived || d.nativeSkillId!==owner || isSummonHit(d) || d.balanceStage || d.discharge || d.coffinCycles
      || d.mapleField || d.bloom || d.secondary || !d.hitFrames || part.source==='pet' && techniqueTiming(part.skillId,d)) return;
    const track=contactOf(d);
    if (!track || player!==undefined && track.player!==player || track.frames[0]<previous) return;
    player=track.player;
    previous=track.frames[0];
    for (const [hit,frame] of track.frames.entries()) events.push({index,hit,at:Math.round(frame*1000/timing.fps)});
  }
  if (!events.length || player===undefined || Math.abs(playerDuration(timing,player)-duration)>0.01) return;
  const tail=events[events.length-1].index+1;
  if (parts.slice(tail).some(({part,skipped})=>part.delayMs || part.beforeAction ||
    !skipped && !part.component.mark && !part.component.markParent && !(part.component.secondary && part.source==='pet'))) return;
  events.sort((a,b)=>a.at-b.at);
  const last=events[events.length-1];
  if (last.at>Math.round(duration) || events[0].at<=0) return;
  return {events,tail,last:last.index};
}
