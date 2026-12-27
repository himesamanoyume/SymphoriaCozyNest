import { basicLinks, paymentFrames } from '../data/combatRules';
import { contactOf } from '../combat/formulas/contacts';
import type { RotationSegment } from './types';

// 同档正文已核过的各段击数。只有完整的基础连段能使用 010 桥接，其他形态保留独立时钟。
const stages:Record<string,readonly number[]>={
  '10200101':[3,4,6,5,5], '10700301':[3,6,3,2], '10800101':[2,4,7,8,4], '10900101':[2,4,9,7,10],
  '11100101':[2,6,5,5], '11200101':[1,2,3,3,8], '19900101':[1,4,6,4,5], '19900201':[1,4,6,4,5],
};
const ms=(frame:number)=>Math.round(frame*1000/60);

/** 只用播放器 0。先加帧再转毫秒，不能将每段四舍五入后累加。 */
export function basicClock(parts:readonly RotationSegment[]) {
  const first=parts[0]?.component.nativeSkillId;
  if(!first||!stages[first]||parts[0].component.category!=='普攻')return;
  const counts=stages[first];
  let owner=first,offset=0,stage=0,hits=0,last=0,tail=0;
  const offsets=new Map([[owner,offset]]);
  for(const part of parts) {
    const d=part.component;
    if(d.mark||d.markParent)continue;
    if(part.source!=='hero'||d.category!=='普攻'||d.secondary||d.inactiveVariant||d.castOnly||d.summon||d.nativeHits)return;
    if(owner!==d.nativeSkillId) {
      const links=basicLinks[owner];
      if(hits!==counts[stage]||links?.length!==1)return;
      const link=links[0];
      const group=owner==='19900101'||owner==='19900201'?1:0;
      if(link.group!==group||link.target!==d.nativeSkillId||link.start<last)return;
      offset+=link.start;
      owner=link.target;
      offsets.set(owner,offset);
      stage++;hits=last=0;
    }
    const track=contactOf(d);
    if(track?.player!==0||!track.frames.length||!track.frames.every(f=>f>0))return;
    last=Math.max(last,...track.frames);
    hits+=track.frames.length;
    tail=part.durationMs;
  }
  if(stage!==counts.length-1||hits!==counts[stage]||tail<ms(last))return;
  const duration=ms(offset+Math.round(tail*60/1000));
  const paidAt=first==='10800101'?ms(offset+56):first==='10900101'?ms(offsets.get('10900104')!+paymentFrames['10900104']):undefined;
  return {owner,offset,offsets,duration,paidAt,receipt:first==='10900101'?ms(offset+47):undefined};
}

export function basicSchedule(parts:readonly {part:RotationSegment;skipped?:string;derived?:string}[],duration:number) {
  const clock=basicClock(parts.map(p=>p.part));
  if(!clock||clock.duration!==duration)return;
  const {owner,offset,offsets,paidAt}=clock;
  const events:{index:number;hit:number;at:number;payment?:boolean;execute?:boolean}[]=[];
  for(const [index,{part,skipped,derived}] of parts.entries()) {
    const d=part.component;
    if(derived||index&&(part.delayMs||part.beforeAction))return;
    if(d.mark||d.markParent) {
      if(paidAt===undefined)return;
      events.push({index,hit:0,at:paidAt,payment:true});
      continue;
    }
    if(skipped)return;
    const start=offsets.get(d.nativeSkillId!)!;
    for(const [hit,frame] of contactOf(d)!.frames.entries())events.push({index,hit,at:ms(start+frame)});
  }
  events.sort((a,b)=>a.at-b.at||Number(!!a.payment)-Number(!!b.payment));
  const body=events.filter(e=>!e.payment);
  if(paidAt!==undefined&&!body.some(e=>e.at===paidAt))return;
  // 交易预检沿用编辑顺序。交错判定不能倒排玩家手填的两笔收支。
  let previous=-1;
  for(const {index,hit} of events)if(!hit){
    const {consume,produce}=parts[index].part;
    if(!Object.values(consume).some(Boolean)&&!Object.values(produce).some(Boolean))continue;
    if(index<previous)return;
    previous=index;
  }
  return {owner,player:0,charge:ms(offset),baseFrame:offset,events,tail:parts.length,last:body[body.length-1].index,paidAt};
}
