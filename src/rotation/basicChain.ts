import { basicLinks, paymentFrames } from '../data/combatRules';
import { contactOf } from '../combat/formulas/contacts';
import { thirdOffsets } from '../combat/rules/chiyo';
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

// 不能用单一的“下一技能”推导的整套普攻。按原始动作、播放器和元素匹配，
// 只在整组齐全时启用；旧编辑顺序可以与发生次序不同。数组中的帧均相对本子动作。
type Phase=[skill:number,player:number,start:number,groups:Record<number,number|number[]>];
const routes:Record<number,{end:number;phases:Phase[]}>= {
  // 普四、普五落地后才生成独立地爆，普四的末跳可晚于普五起手。
  101003087:{end:139+180,phases:[
    [10100301,0,0,{101003087:[13]}],[10100302,0,18,{101003046:[21,28]}],[10100303,0,56,{101003037:[13,16,19]}],
    [48005901,0,88+34,{101003156:1,101003182:3}],[48006001,0,139+45,{101003157:1,101003179:3}]]},
  // 011 连按；各次鬼手的起点和本体相同，不能把第一组的延迟套给另外三组。
  104001101:{end:222+330,phases:[
    [10400101,0,0,{104001101:1}],[10400102,0,15,{104001330:1,104001331:1,104001102:1}],
    [10400103,0,56+thirdOffsets[0],{104001106:1,104001584:1,104001585:1}],[10400103,1,56+thirdOffsets[1],{104001098:1,104001308:1,104001105:1}],
    [10400103,2,56+thirdOffsets[2],{104001319:1,104001325:1}],[10400103,3,56+thirdOffsets[3],{104001111:1,104001290:1,104001374:3}],
    [10400104,0,173,{104001071:8}],[10400105,0,222,{104001470:1,104001123:1,104001003:4}]]},
  // 结缘第三段在 75~99 帧与前一段余击重叠，按完整命中后再接续。
  101010124:{end:171+190,phases:[
    [10101001,1,0,{101010124:6,101010134:3}],[10101004,1,72,{101010125:2,101010126:2,101010127:8}],[10101005,1,171,{101010128:5}]]},
  // 单发多次接触没有可靠间隔，只把同一发归为一批，不推断实际飞行时间。
  101010000:{end:132+240,phases:[
    [10101001,0,0,{101010000:1}],[10101002,0,20,{101010084:1,101010150:3}],
    [10101003,0,55,{101010091:Array(10).fill(18)}],[10101004,0,102,{101010107:[10,14,18,22]}],[10101005,0,132,{101010099:8}]]},
  108002223:{end:51+151,phases:[
    [10800201,0,0,{108002002:[16,16]}],[10800202,0,22,{108002005:[14,14]}],[10800203,0,51,{108002008:8,108002223:2}]]},
  // 取第三段 40~65 帧窗口内的第60帧，确保九击齐全；木棺强化另在末段第28帧派发。
  101014000:{end:115+222,phases:[
    [10101401,0,0,{101014000:1}],[10101402,0,17,{101014122:1,101014018:2}],
    [10101403,0,55,{101014026:9}],[10101404,0,115,{101014078:[27],101014032:[27,27,27]}]]},
  // 普三先进入播放器0，第36帧才能转到4。未单独录入移动攻击时不附送32%。
  107001001:{end:79+230,phases:[
    [10700101,0,0,{107001001:[12]}],[10700102,4,20,{107001010:[7,17]}],[10700103,4,43+36,{107001009:[31,31,31]}]]},
};
// 直接接普三时以该段首个播放器为零点，后续连按、鬼手和普五的后摇不变。
const chiyo=routes[104001101],thirdStart=chiyo.phases[2][2];
routes[104001106]={end:chiyo.end-thirdStart,phases:chiyo.phases.slice(2).map(([skill,player,start,groups])=>[skill,player,start-thirdStart,groups])};

function routeClock(parts:readonly RotationSegment[],route:typeof routes[number]) {
  const seen=new Set<number>(),starts:number[]=[],tracks:number[][]=[];
  for(const part of parts){
    const d=part.component,el=d.nativeElementId!;
    if(part.source!=='hero'||d.inactiveVariant||d.castOnly||d.reference)return;
    const phase=route.phases.find(([skill,player,,groups])=>String(skill)===d.nativeSkillId&&
      (d.ghostHand?player===d.hitPlayer:!!groups[el]));
    if(!phase)return;
    const [,player,start,groups]=phase;
    const expected=groups[el];
    const track=contactOf(d);
    const frames=d.ghostHand?d.hitFrames:Array.isArray(expected)?expected:track?.player===player&&expected===d.hits?track.frames:undefined;
    if(!frames||frames.length!==d.hits||!d.ghostHand&&seen.has(el))return;
    if(!d.ghostHand)seen.add(el);
    tracks.push([...frames]);starts.push(start);
  }
  if(seen.size!==route.phases.reduce((n,p)=>n+Object.keys(p[3]).length,0))return;
  const [last,player,offset]=route.phases[route.phases.length-1];
  return {owner:last===48006001?'10100305':String(last),player,offset,starts,tracks,duration:ms(route.end),paidAt:undefined,receipt:undefined};
}

/** 先加帧再转毫秒。同一技能内换播放器时，后一段也从独立的零帧开始。 */
export function basicClock(parts:readonly RotationSegment[]) {
  const first=parts[0]?.component.nativeSkillId;
  const route=routes[parts[0]?.component.nativeElementId??0];
  if(route&&parts[0].component.category==='普攻')return routeClock(parts,route);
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
  return {owner,player,offset,starts,tracks:undefined,duration,paidAt,receipt:first==='10900101'?ms(offset+47):undefined};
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
    if(skipped&&!d.ghostHand)return;
    const frames=clock.tracks?.[index]??basicTrack(part)!.frames;
    for(const [hit,frame] of frames.entries())if(!skipped||!hit)events.push({index,hit,at:ms(starts[index]+frame)});
  }
  events.sort((a,b)=>a.at-b.at||Number(!!a.payment)-Number(!!b.payment));
  const body=events.filter(e=>!e.payment&&!parts[e.index].part.component.secondary&&!parts[e.index].skipped);
  if(paidAt!==undefined&&!body.some(e=>e.at===paidAt))return;
  // 交易预检沿用编辑顺序。交错判定不能倒排玩家手填的两笔收支。
  let previous=-1;
  for(const {index,hit} of events)if(!hit){
    const {consume,produce}=parts[index].part;
    if(!Object.values(consume).some(Boolean)&&!Object.values(produce).some(Boolean))continue;
    if(index<previous)return;
    previous=index;
  }
  return {owner,player:clock.player,charge:ms(offset),baseFrame:offset,events,tail:parts.length,last:body[body.length-1].index,paidAt};
}
