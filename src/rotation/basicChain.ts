import { basicLinks, paymentFrames } from '../data/combatRules';
import { contactOf } from '../combat/formulas/contacts';
import type { RotationSegment } from './types';

// 同档正文已核过的各段击数。只有完整的基础连段能使用 010 桥接，其他形态保留独立时钟。
const stages:Record<string,readonly number[]>={
  '10200101':[3,4,6,5,5], '10700301':[3,6,3,2], '10800101':[2,4,7,8,4], '10900101':[2,4,9,7,10],
  '11100101':[2,6,5,5], '11200101':[1,2,3,3,8], '19900101':[1,4,6,4,5], '19900201':[1,4,6,4,5],
  '19900301':[2,3,5,2,6], '19900801':[4,6,6,9], '10100801':[1,2,4,7], '10900201':[2,2,3,2,5,9],
  '10800301':[2,3,4], '11200201':[2,3,7], '10300201':[1,1,2],
  '10900204':[5,9],
};
const ms=(frame:number)=>Math.round(frame*1000/60);

// 仅在整套基础连段内按近身全中估计。延迟来自发射器，不能写入直接判定或用于单行取消。
const emitted:Record<number,readonly number[]>={
  108003002:[12,26],108003123:[12,25,34],112002000:[7,10],112002002:[18,21,24],
  112002008:[49,53.5,58,62.5,67,71.5,76],103002000:[11],103002001:[13],103002002:[18,23],
};
function basicTrack(part:RotationSegment) {
  const d=part.component,frames=emitted[d.nativeElementId!];
  return frames?.length===d.hits?{player:0,frames}:contactOf(d);
}

/** 先加帧再转毫秒。同一技能内换播放器时，后一段也从独立的零帧开始。 */
export function basicClock(parts:readonly RotationSegment[]) {
  const first=parts[0]?.component.nativeSkillId;
  if(!first||!stages[first]||parts[0].component.category!=='普攻')return;
  const counts=stages[first];
  let owner=first,offset=first==='10900204'?-8:0,stage=0,hits=0,last=0,tail=0;
  let player=0;
  const offsets=new Map([[owner,offset]]);
  const starts:number[]=[];
  for(const part of parts) {
    const d=part.component;
    if(d.mark||d.markParent){starts.push(0);continue;}
    if(part.source!=='hero'||d.category!=='普攻'||d.secondary||d.inactiveVariant||d.castOnly||d.summon||d.nativeHits||d.rubyStage)return;
    const track=basicTrack(part);
    if(!track||!track.frames.length||!track.frames.every(f=>f>0))return;
    if(owner!==d.nativeSkillId||track.player!==player) {
      const links=owner==='10900202' ? [player===0?{target:'10900202',start:21,group:0}:{target:'10900203',start:42,group:0}] : basicLinks[owner];
      if(hits!==counts[stage]||links?.length!==1)return;
      const link=links[0];
      const group=owner==='19900101'||owner==='19900201'||first==='10100801'||owner==='10300202'?1:0;
      const targetPlayer=Number(owner==='10900202'&&!player);
      if(link.group!==group||link.target!==d.nativeSkillId||link.start<last||track.player!==targetPlayer)return;
      offset+=link.start;
      player=targetPlayer;
      owner=link.target;
      offsets.set(owner,offset);
      stage++;hits=last=0;
    }
    starts.push(offset);
    last=Math.max(last,...track.frames);
    hits+=track.frames.length;
    tail=part.durationMs;
  }
  if(stage!==counts.length-1||hits!==counts[stage]||tail<ms(last))return;
  const duration=ms(offset+Math.round(tail*60/1000));
  const paidAt=first==='10800101'?ms(offset+56):first==='10900101'?ms(offsets.get('10900104')!+paymentFrames['10900104']):undefined;
  return {owner,offset,starts,duration,paidAt,receipt:first==='10900101'?ms(offset+47):undefined};
}

export function basicSchedule(parts:readonly {part:RotationSegment;skipped?:string;derived?:string}[],duration:number) {
  const clock=basicClock(parts.map(p=>p.part));
  if(!clock||clock.duration!==duration)return;
  const {owner,offset,starts,paidAt}=clock;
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
    for(const [hit,frame] of basicTrack(part)!.frames.entries())events.push({index,hit,at:ms(starts[index]+frame)});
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
