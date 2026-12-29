import { contactOf } from '../combat/formulas/contacts';
import { basicSchedule } from './basicChain';
import { petEventFrames, repeatWindows, vineElement } from '../data/combatRules';
import { balanceTiming, bridgeWindows, coffinTiming, contactFrames, forest, jointInputFrames, launchTracks, misaTiming, paymentFrames, projectileContacts, windTiming, type BridgeWindow } from '../data/combatRules';
import { heatContact, techniqueTiming } from '../combat/rules/petHits';
import { isSummonHit } from '../combat/formulas/summons';
import { misaLeaveHeals } from '../combat/formulas/healing';
import type { RotationData, RotationSegment, RotationTiming } from './types';
import type { DamageComponent } from '../logic/skills';

export function playerDuration(timing:RotationTiming,player:number) {
  const frames=timing.players?.[player];
  return frames ? Math.round(frames*1000/timing.fps) : Math.round(timing.seconds*1000);
}

export function componentDuration(d:DamageComponent,timing:RotationTiming) {
  if(d.nativeElementId===104001351&&timing.fps===60&&timing.players?.[1]===207)return frameMs(20+207);
  if(timing.fps===60&&d.nativeSkillId==='19900342')return frameMs(38+timing.frames);
  if(timing.fps===60&&d.nativeSkillId==='19900343')return frameMs(75+timing.frames);
  if(d.nativeSkillId==='10800210')return waterTiming(d,timing)?.duration??playerDuration(timing,0);
  const arrow=electricTiming(d,timing);
  if(arrow)return arrow.duration;
  if(d.nativeSkillId && (petEventFrames[d.nativeSkillId]?.bursts?.length??0)>1)return playerDuration(timing,0);
  if (d.nativeSkillId==='10100704' && timing.fps===60 && timing.players?.[5]) return Math.round((boxingTail+timing.players[5])*1000/60);
  if (d.nativeSkillId==='10800503' && d.category==='普攻' && timing.fps===60) return Math.round((84+timing.frames)*1000/60);
  if (d.nativeSkillId==='50013701' && d.nativeHits && timing.players?.[1]) return Math.round((62+timing.players[1])*1000/timing.fps);
  if (d.nativeSkillId==='10700212' && d.nativeElementId===107002252 && d.hits===launchTracks['10700212'].shots.length*2)
    return playerDuration(timing,0);
  // 佩佩四段各自有独立的直接判定，持印替换沿用同段时钟。
  const player=d.nativeSkillId==='10100843' && d.balanceStage ? d.balanceStage-1 : d.hitPlayer??contactOf(d)?.player??volleyOf(d)?.player;
  return player===undefined ? Math.round(timing.seconds*1000) : playerDuration(timing,player)+chargeMs(d,timing);
}

// 四段连续输入时，末段的完整后摇从三次衔接之后开始计。中间子动作的后摇不再相加。
const misaFourth=windTiming.basic.reduce((a,b)=>a+b,0);
export function misaBasicDuration(timing:RotationTiming) {
  return Math.round((misaFourth+timing.frames)*1000/timing.fps);
}

function chargeMs(d:DamageComponent,timing:RotationTiming) {
  if(d.key==='11200101:4'&&d.nativeHits)return Math.round(92*1000/timing.fps);
  if(d.nativeSkillId==='11200141'&&d.block==='11200101:2')return Math.round(59*1000/timing.fps);
  return d.nativeSkillId==='10100843' && d.balanceStage ? Math.round(balanceTiming.charge[d.balanceStage-1]*1000/timing.fps) : 0;
}

interface Contact { at:number; index:number; hit:number; execute?:boolean }
// 无直伤特技的首个支援节点和演奏回能；独立治疗与获盾另计。五个无碰撞根的范围按发射即落地估算。
export const supportFrames:Readonly<Record<string,readonly number[]>>={
  50004604:[27],50004705:[22],50004805:[22],50009305:[22],50035701:[39],50035801:[40],
  50000202:[27],50000302:[20],50000404:[22],50013302:[15],50013402:[19],50016402:[20],50016502:[20],50016602:[25],
  50036503:[0],50036603:[0],50036703:[0],50036801:[37,153],50036901:[34,94,154,214,274,334,426],50037001:[14,74,134,194,254],
  50039901:[85],50075101:[30],50075401:[15],50036401:[51],50037101:[74],50053701:[122],
};
// 目标 3/4 的同帧双路注入只计一次施治。木能、治疗领域缺碰撞间隔，按正文满两秒首跳。
const areaHeals=(start:number)=>Array.from({length:5},(_,i)=>start+120*(i+1));
export const petHealFrames:Readonly<Record<string,readonly number[]>>={
  50000202:[27],50000302:[24],50000404:[22],50036401:[51],50037101:[74],
  50004604:areaHeals(27),50004705:areaHeals(22),50004805:areaHeals(22),50039901:areaHeals(85),
  50009305:[22,82,142,202,262],50035701:[39],50035801:[40,130,220],
  50036503:[31,91,151,211,272],50036603:[29,89,149,209,265],50036703:[17,77,137,197,266],
  50036801:supportFrames[50036801],50036901:supportFrames[50036901],50037001:[...supportFrames[50037001],336],
  50053701:Array.from({length:16},(_,i)=>122+30*i),
};
export const petShieldFrames:Readonly<Record<string,number>>={50004805:22,50036503:31,50036603:29,50036703:17,50075401:20};
export const supportBuffFrame:Readonly<Record<string,number>>={50000202:25,50000404:18,50013302:20,50013402:43,50075101:18};
type Part={part:RotationSegment; skipped?:string; derived?:string};

// 仅在匹配完整原生动作时使用；攻击接触和直接注入各自计时。数组按触发顺序排列。
interface SkillClock {cast:number;effect?:number;will?:number;marks?:[string,...number[]];heals?:readonly number[]}
const skillClocks:Record<string,SkillClock>={
  10800112:{cast:19,effect:54},10800121:{cast:25,effect:65},
  10700222:{cast:0,heals:misaLeaveHeals},
  11200212:{cast:0,marks:['光',0]},10800212:{cast:0},
  10800312:{cast:0,marks:['雷',0],effect:80},10800313:{cast:0,effect:114},10800322:{cast:37,marks:['雷',37]},
  10800342:{cast:0,marks:['雷',0],effect:4},10700313:{cast:0,effect:227},10700321:{cast:0,effect:75},
  10200112:{cast:0,marks:['风',0],will:1},10200122:{cast:0,effect:51},
  19900321:{cast:0,marks:['地',0,30],effect:87},11200121:{cast:0},
  19900112:{cast:0},19900113:{cast:0},19900212:{cast:0},19900213:{cast:0},
  19900122:{cast:44},19900222:{cast:44},11200222:{cast:55},
  10800522:{cast:0},10800510:{cast:0,effect:1},10800549:{cast:0,effect:1},10800513:{cast:0,effect:1},
};
const enhancedClock:SkillClock={cast:0,effect:7};
const atStart:SkillClock={cast:0};
export function skillClock(owner:string,player:number) {
  if(owner==='10100712'&&player===1)return enhancedClock;
  if(owner==='10700310'&&[0,1,2,4].includes(player)||player===1&&['19900110','19900210','19900149','19900249'].includes(owner))return atStart;
  if(!player||owner==='10800510'&&player===2||owner==='10800549'&&player===1)return skillClocks[owner];
}
export const frameMs=(frame:number)=>Math.round(frame*1000/60);
// 只录入三击收尾和终结单击时，按清除许可的第17帧松手进入播放器2。
// 17～19 帧与点按窗重叠，按已选派生优先估算；不把中途松手附送给不完整的戳刺组。
export function igniteRelease(parts:readonly RotationSegment[]){
  if(parts[0]?.component.nativeElementId!==108001206||parts[1]?.component.nativeElementId!==108001186||
    parts[1].delayMs||parts[1].beforeAction||parts.slice(2).some(p=>!(p.component.mark||p.component.markParent)||p.delayMs||p.beforeAction))return;
  return frameMs(17+197);
}
// 松手桥的 frameIndex 大于一段首发帧，不能直接跳过目标动作的前 N 帧。
// 按窗口起点进入释放，近身时把同弹多击并在同批，三段第五击归延迟弹。
export function waterTiming(d:DamageComponent,timing:RotationTiming,branch=0){
  if(d.nativeSkillId!=='10800210'||timing.fps!==60)return;
  const first=d.block==='10800201:1',second=d.block==='10800201:2';
  if(!first&&!second&&d.block!=='10800201:3')return;
  const instant=branch===42,fast=branch===3||branch===4;
  const player=instant?0:first?1:second?2:branch;
  const baseFrame=second?(fast?48:94):0;
  const frames=timing.players?.[player]??timing.frames;
  const at=frameMs(baseFrame+(instant||first?10:second?23:fast?116:184));
  return {player,baseFrame,duration:frameMs(baseFrame+frames),at,later:at+(first||second?110:500)};
}

export function waterSchedule(parts:readonly Part[],timings:RotationData['skills'],duration:number,branch=0){
  const d=parts[0]?.part.component,owner=branch===42?'10800242':'10800210',timing=timings[owner];
  if(!timing||!d)return;
  const route=waterTiming(d,timing,branch);
  if(!route||route.duration!==duration)return;
  const groups=d.block==='10800201:1'?[[108002131,1],[108002250,2]]:d.block==='10800201:2'?[[108002238,1],[108002251,3]]:
    [[108002135,4],[108002253,1],[108002249,4]];
  if(parts.length!==groups.length||parts.some(({part,skipped,derived},i)=>skipped||derived||i&&(part.delayMs||part.beforeAction)||
    part.component.nativeElementId!==groups[i][0]||part.component.hits!==groups[i][1]))return;
  const {player,baseFrame,at,later}=route;
  return {owner,player,baseFrame,charge:frameMs(baseFrame),tail:groups.length,last:groups.length-1,paidAt:undefined,
    events:groups.flatMap(([,n],index)=>Array.from({length:n},(_,hit)=>({index,hit,at:index?later:at})))};
}
// 按松手窗口起点估算，蓄力和释放先合并帧数再换算毫秒。弹道只估近身即中。
export function electricTiming(d:DamageComponent,timing?:RotationTiming,fast=false) {
  if(timing?.fps!==60)return;
  const owner=d.nativeSkillId;
  const release=owner==='10800310'&&d.nativeElementId===108003124&&timing.players?.[1]===86?0:
    owner==='10800341'&&timing.frames===100?25:owner==='10800342'&&timing.frames===113?(fast?14:52):undefined;
  if(release===undefined)return;
  const duration=frameMs(release+(release?timing.frames:86));
  return {duration,release,impact:frameMs(release+(owner==='10800342'?3:1))};
}
const delayedContacts:Record<string,number[][]>={
  11200212:[[112002103,1],[112002075,1],[112002077,3]],10800313:[[108003136,4],[108003137,1]],10800322:[[108003140,11]],
};

// 首发按近身命中后立即追击，之后逐次取连续输入窗口起点。第四段横跨六套播放器。
const boxingOffsets=[6,31,31,13,36,28,28,28].reduce<number[]>((out,n)=>[...out,out[out.length-1]+n],[0]);
const boxingTail=boxingOffsets[8];
function boxingSchedule(parts:readonly Part[],timings:RotationData['skills'],duration:number) {
  const owner='10100704', timing=timings[owner];
  const skip=parts[0].part.component.nativeElementId===101007012?boxingOffsets[2]:0;
  if(!timing?.players?.[5] || timing.fps!==60 || duration!==Math.round((boxingTail-skip+timing.players[5])*1000/60))return;
  const [first,second,third,fourth,fifth,sixth]=boxingOffsets.slice(3);
  const phases:[number,number,number[]][]=[
    [101007088,0,[6]],[101007007,boxingOffsets[1],[21,24]],[101007100,boxingOffsets[1],[27]],[101007012,boxingOffsets[2],[14]],
    [101007152,first,[7,10]],[101007017,second,[8,14,20,26,32]],[101007017,third,[3,7,12,18,24]],
    [101007017,fourth,[0,6,12,18,24]],[101007116,fifth,[3,7,12,18,24]],[101007204,sixth,[0,6,12,18,24]],[101007185,sixth,[49,54,59]],
  ];
  const elements=[...new Set(phases.filter(p=>p[1]>=skip).map(p=>p[0]))];
  if(parts.length!==elements.length)return;
  const events:Contact[]=[];
  for (const [index,{part,skipped,derived}] of parts.entries()) {
    if(skipped||derived||part.component.nativeElementId!==elements[index]||index&&(part.delayMs||part.beforeAction))return;
    const frames=phases.filter(([el])=>el===elements[index]).flatMap(([,base,frames])=>frames.map(f=>base+f));
    if(part.component.hits!==frames.length)return;
    for(const [hit,f] of frames.entries())events.push({index,hit,at:Math.round((f-skip)*1000/60)});
  }
  return {owner,player:5,charge:Math.round((boxingTail-skip)*1000/60),baseFrame:boxingTail-skip,events,tail:parts.length,last:parts.length-1,paidAt:undefined};
}

// 星光的每个档位增加一轮小弹，大弹只在最后一轮发射。灵狐的追加行只由已授权的条件生成。
export function petPlayer(owner:string,parts:readonly RotationSegment[]) {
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
      const pop=contactFrames[owner][Number(owner.slice(0,6))*1000+3].frames[0];
      const end=Math.round(pop*1000/timing.fps),count=hits/shots.length;
      if(!Number.isInteger(count))return;
      return shots.flatMap((at,i)=>Array.from({length:count},(_,k)=>at+Math.round(((shots[i+1]??end)-at)*k/count)));
    }
    default: return together();
  }
}

// 未进入多轮发射表的单次齐射，以及正文与窗口冲突的两招。时间按各自动作帧率折算。
// 电灵偶只有六次可定位，另两次保留在动作末；炽龙砸地缺两击放在该阶段结束，
// 喷射按两轮各框分摊正文次数，不再叠加同档同削韧的另一条喷射分支。
const petPhases:Record<string,[number,number[]][]>= {
  50004302:[[500043007,[21]]],50005401:[[500054000,Array(6).fill(29)]],50005801:[[500058004,Array(7).fill(20)]],
  50046701:[[500467003,[42]]],50089601:[[500896000,[75]]],
  50017502:[[500175010,[51,57,108,114,168,174,240,240]]],
  50076601:[[500766032,[86]],[500766040,[86,92,98,98]],[500766014,[112]],[500766023,[112,130,186,204]],
    [500766042,[112,130,148,186,186,186,204,204,204,222]],[500766024,[288,300]],[500766041,[288,294,300]]],
};
function phaseSchedule(owner:string,parts:readonly Part[],timing:RotationTiming,duration:number) {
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
function petWindowSchedule(owner:string,parts:readonly Part[],timing:RotationTiming,duration:number) {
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

// 同一旧行键对应两套等倍率判定。切换时只改本次分支，不写回计划或共享组件。
const boxingElements:Record<number,number>={101007087:101007220,101007122:101007141,101007086:101007144};
export function enhancedBoxing(parts:RotationSegment[]) {
  return parts.map(p=>{
    const nativeElementId=boxingElements[p.component.nativeElementId!];
    if(!nativeElementId)return p;
    const hitFrames=contactFrames['10100712'][nativeElementId].frames;
    return {...p,component:{...p.component,nativeElementId,hitFrames}};
  });
}

/** 两次独立的 245% 攻击框。原生元素表示两种支付结果，旧轴两行按先后绑定两个节点。 */
function jessieSchedule(parts:readonly Part[],duration:number,timing:RotationTiming) {
  const owner='11200113',events:Contact[]=[];
  if(timing.fps!==60||duration!==playerDuration(timing,0)||parts.length<4||parts.length>5)return;
  const ids=[112001241,112001245,112001261,112001265];
  for(const [index,{part,derived,skipped}] of parts.entries()) {
    if(index&&(part.delayMs||part.beforeAction||Object.values(part.produce).some(Boolean)) || derived)return;
    if(index===4) {
      if(!part.component.mark)return;
      if(!skipped)for(let hit=0;hit<part.component.hits;hit++)events.push({index,hit,at:Math.round((234+6*hit)*1000/60)});
      continue;
    }
    if(skipped||part.component.nativeElementId!==ids[index]||part.component.hits!==(index<2?3:1)||index&&Object.values(part.consume).some(Boolean))return;
    const frames=contactFrames[owner][ids[index]].frames;
    for(let hit=0;hit<part.component.hits;hit++) events.push({index,hit,at:Math.round(frames[index<2?hit:index-2]*1000/60)});
  }
  events.sort((a,b)=>a.at-b.at);
  return {owner,player:0,events,charge:0,tail:parts[4]?.skipped?4:parts.length,last:1,paidAt:undefined};
}

// 仅有一个发射器且播放器0的子弹资源唯一指向合击元素。按近身估算，不写成直接判定。
const jointShots:Record<string,[number,number]>={
  50000203:[500002008,39],50000303:[500003008,39],50000417:[500004030,39],50002004:[500020002,39],50003501:[500035026,39],
  50014704:[500147001,37],50014804:[500148001,35],50014904:[500149001,35],50015604:[500156003,37],50015704:[500157007,37],
  50016703:[500167002,40],50049003:[500490003,40],50051804:[500518009,37],50060505:[500605004,37],50060605:[500606012,39],50074704:[500747107,37],
};
/** 双方同时起手，同帧先英雄。夏儿两套动作均193帧，同一元素分别在40/35帧，取基础形态。 */
export function jointSchedule(parts:readonly Part[],timings:RotationData['skills'],duration:number) {
  if (parts.length!==2 || parts[0].part.source!=='hero' || parts[1].part.source!=='pet' || parts[1].part.delayMs) return;
  const events:Contact[]=[];
  let heroPlayer:number|undefined,petPlayer:number|undefined;
  for (const [index,{part,skipped,derived}] of parts.entries()) {
    const d=part.component,timing=timings[part.skillId];
    if (skipped || derived || d.hits!==1 || d.castOnly || d.nativeSkillId!==part.skillId || !d.nativeElementId || !timing || !(timing.fps>0)) return;
    const shot=jointShots[part.skillId];
    const estimate=timing.fps===60&&(part.source==='pet'&&shot&&d.nativeElementId===shot[0]?shot[1]:
      part.source==='hero'&&part.skillId==='10900226'&&d.nativeElementId===109002176?40:undefined);
    const track=contactOf(d)??(estimate?{player:0,frames:[estimate]}:undefined);
    if(index)petPlayer=track?.player;else heroPlayer=track?.player;
    const length=track ? playerDuration(timing,track.player) : Math.round(timing.seconds*1000);
    const at=track ? Math.round(track.frames[0]*1000/timing.fps) : length;
    if (Math.abs(length-part.durationMs)>0.01 || at<=0 || at>length || length>duration+0.01) return;
    events.push({index,hit:0,at});
  }
  events.sort((a,b)=>a.at-b.at);
  const hero=parts[0].part,pet=parts[1].part;
  const player=heroPlayer;
  const lock=jointInputFrames[pet.skillId];
  const inputMs=player!==undefined && petPlayer===0 && lock>0
    ? Math.round(lock*1000/timings[pet.skillId].fps) : Infinity;
  return {events,tail:2,last:events[1].index,owner:hero.skillId,player:player??0,charge:0,paidAt:undefined,inputMs};
}

/** 木棺砸地和二定弦冲击从战场物生成时起算，不能与兰香子的第 0 帧对齐。 */
export function coffinSchedule(parts:readonly Part[],timings:RotationData['skills'],duration:number) {
  const owner=parts[0]?.part.skillId;
  if (owner!=='10101412' && owner!=='10101413') return;
  const timing=timings[owner];
  if (!timing || timing.fps!==60 || duration!==playerDuration(timing,0)) return;
  const spawn=coffinTiming[owner],events:Contact[]=[];
  const base=owner==='10101412'?'48014101':'48014102';
  const wave=owner==='10101412'?'48014107':'48014108';
  for(const [index,{part,skipped,derived}] of parts.entries()) {
    const d=part.component,skill=d.nativeSkillId;
    if (skipped || derived && derived!=='木棺冲击' || !skill || !d.nativeElementId || index && (part.delayMs||part.beforeAction)) return;
    if (skill!==base && skill!==wave && skill!==owner) return;
    const track=contactFrames[skill]?.[d.nativeElementId];
    if (!track || track.player!==0 || track.frames.length!==d.hits || timings[skill]?.fps!==timing.fps) return;
    for(const [hit,frame] of track.frames.entries()) events.push({index,hit,at:Math.round((frame+(skill===owner?0:spawn))*1000/timing.fps)});
  }
  events.sort((a,b)=>a.at-b.at);
  if (!events.length || events[events.length-1].at>duration) return;
  return {owner,player:0,charge:0,events,last:events[events.length-1].index,tail:parts.length,paidAt:undefined,
    spawn:Math.round(spawn*1000/timing.fps),cast:Math.round((owner==='10101412'?spawn:coffinTiming.buff)*1000/timing.fps)};
}

function volleyOf(d:DamageComponent) {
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

/** 西芙莉雅有两次独立付款，不能把全部印记行一起移到第一击。露米按响应广播
 * 立即启动子动作，星鸣的五枚同帧弹道仍按动作末接触。只对已核实的形态启用。 */
function symphoriaSchedule(owner:string,parts:readonly Part[],timings:RotationData['skills'],duration:number) {
  const timing=timings[owner],echo=owner==='10700142';
  if (timing.fps!==60 || duration!==playerDuration(timing,0)) return;
  const ms=(frame:number)=>Math.round(frame*1000/timing.fps);
  const events:Contact[]=[];
  let last=0,hasWind=false,hasWood=false;
  for (const [index,{part,skipped,derived}] of parts.entries()) {
    const d=part.component;
    if (index && (part.delayMs || part.beforeAction) || d.markParent || d.castOnly) return;
    if (d.mark) {
      const frame=derived==='光隙透影' ? windTiming.ultWind+windTiming.extra : echo ? windTiming.echoWood
        : d.element==='风' ? windTiming.ultWind : windTiming.ultWood;
      if ((frame===windTiming.ultWood ? !hasWood : !hasWind) || d.hits!==1) return;
      events.push({index,hit:0,at:ms(frame)});
      continue;
    }
    if (skipped || index && (Object.values(part.consume).some(Boolean) || Object.values(part.produce).some(Boolean))) return;
    if (echo && d.nativeSkillId==='48005603' && d.nativeElementId===107001138 && d.hits===windTiming.lumi.length && timings['48005603']?.fps===timing.fps) {
      for (const [hit,frame] of windTiming.lumi.entries()) events.push({index,hit,at:ms(windTiming.response+frame)});
      continue;
    }
    if (d.nativeSkillId!==owner || derived || d.secondary) return;
    const track=contactOf(d);
    if (track?.player===0) {
      for (const [hit,frame] of track.frames.entries()) events.push({index,hit,at:ms(frame)});
      if (track.frames.includes(echo?windTiming.echoWood:windTiming.ultWind)) hasWind=true;
      if (!echo && track.frames.includes(windTiming.ultWood)) hasWood=true;
    } else {
      const times=echo && volleyTimes(d,timing,duration);
      if (!times) return;
      for (const [hit,at] of times.entries()) events.push({index,hit,at});
    }
    last=index;
  }
  events.sort((a,b)=>a.at-b.at);
  if (!events.length || events[events.length-1].at>duration) return;
  return {owner,player:0,charge:0,events,last,tail:parts.length,paidAt:undefined};
}

/** 连段和混合攻击按近身全中估算，发射后立即接触，分裂弹紧随母弹。
 * 第三段最后三个判定晚于第四段起点，保留全部判定，最终只用第四段的后摇窗口。 */
function misaSchedule(echo:boolean,parts:readonly Part[],timings:RotationData['skills'],duration:number) {
  const owner=echo?'10700212':'10700204', timing=timings[owner];
  if (!timing || duration!==(echo?playerDuration(timing,0):misaBasicDuration(timing))) return;
  const elements=echo?[107002252,107002253]:[107002137,107002248,107002082,107002212,107002242];
  if (parts.length!==elements.length) return;
  const events:Contact[]=[],ms=(frame:number)=>Math.round(frame*1000/60);
  let base=0;
  for (const [index,{part,skipped,derived}] of parts.entries()) {
    const d=part.component,skill=echo?owner:String(10700201+Math.min(3,index));
    if (skipped || derived || part.source!=='hero' || index && (part.delayMs || part.beforeAction) ||
      d.nativeSkillId!==skill || d.nativeElementId!==elements[index] || timings[skill]?.fps!==60 || d.secondary || d.castOnly) return;
    const launch=launchTracks[skill];
    if (launch && launch.element===d.nativeElementId) {
      const count=echo?1+projectileContacts[107002012].count:1;
      if (d.hits!==launch.shots.length*count) return;
      for (const [i,shot] of launch.shots.entries()) for (let j=0;j<count;j++)
        events.push({index,hit:i*count+j,at:ms(base+shot.frame)+shot.delay});
    } else {
      const track=contactOf(d);
      if (track?.player!==0) return;
      for (const [hit,frame] of track.frames.entries()) events.push({index,hit,at:ms(base+frame)});
    }
    if (!echo && index<3) base+=windTiming.basic[index];
  }
  events.sort((a,b)=>a.at-b.at);
  const last=events[events.length-1];
  if (last.at>duration) return;
  return {owner,player:0,charge:ms(base),events,last:last.index,tail:parts.length,paidAt:undefined};
}

// 各属性独立注入，保留同帧本体→超限→附伤的顺序。红宝石两播放器判定相同；
// 忒拉拉的两个消费包无论是否实付都注入同一首击，不能再加一次未付款分支。
const splitUltimates:Record<string,{body:Record<number,number[]>;cost:Record<string,number[]>;cast:number}>={
  '10800113':{body:{108001029:[98],108001246:[128,138,148,158,168,178,188,198]},cost:{火:[98],风:[128]},cast:95},
  '10300213':{body:{103002008:Array.from({length:16},(_,i)=>117+i*8),103002267:[261],103002266:[284,288,292],103002184:[300],103002185:[307,313,319,325]},cost:{雷:[173],火:[300]},cast:114},
  '10101013':{body:{101010162:[136,145,151,157,163],101010165:[219,225,231,237],101010166:[272,278,284]},cost:{风:[219,225,231],光:[272,278,284]},cast:1},
};

export function splitUltimate(owner:string,parts:readonly Part[],timing:RotationTiming,duration:number) {
  const rule=splitUltimates[owner];
  if (!rule || timing?.fps!==60 || duration!==playerDuration(timing,0)) return;
  const ms=(frame:number)=>Math.round(frame*1000/60);
  const events:Contact[]=[], payments=new Map<string,number[]>();
  let last=-1;
  for (const [index,{part,derived,skipped}] of parts.entries()) {
    const d=part.component;
    if (part.skillId!==owner || part.source!=='hero' || derived || index && (part.delayMs || part.beforeAction)) return;
    if (d.mark || d.markParent) {
      const frames=d.markParent ? payments.get(d.markParent) : rule.cost[d.element]?.slice(0,skipped?1:d.hits);
      if (!frames?.length || !skipped && d.mark && frames.length!==d.hits) return;
      if (d.mark) payments.set(d.key,frames);
      for(const [hit,frame] of frames.entries())events.push({index,hit,at:ms(frame)});
      continue;
    }
    const frames=rule.body[d.nativeElementId!];
    if (skipped || d.nativeSkillId!==owner || frames?.length!==d.hits || index &&
        (Object.values(part.produce).some(Boolean)||Object.values(part.consume).some(Boolean)))return;
    for(const [hit,frame] of frames.entries())events.push({index,hit,at:ms(frame)});
    last=index;
  }
  if(last<0)return;
  events.sort((a,b)=>a.at-b.at);
  return {owner,player:0,charge:0,events,last,tail:parts.length,paidAt:undefined,cast:ms(rule.cast)};
}

/** 已录入行间等待、分支未对齐或缺少衔接证据时保留原有顺序。 */
export function contactSchedule(parts:readonly Part[],
  timings:RotationData['skills'], duration:number,fastHeavy=false) {
  if (parts[0]?.part.component.coffinCycles) return coffinSchedule(parts,timings,duration);
  const mapleFirst=parts[0]?.part.component.key==='19900812:cast';
  const first=parts[0]?.part;
  const carry=first?.component.castOnly&&first.component.carryPhase==='leave'&&first.component.key===`${first.skillId}:cast`;
  const owner=mapleFirst?'19900812':carry?first.skillId:first?.component.nativeSkillId;
  if (!owner) return;
  const timing=timings[owner];
  if (!timing || timing.fps<=0) return;
  if(owner==='10800210')return waterSchedule(parts,timings,duration);
  if(owner==='10800110'&&first.component.nativeElementId===108001206&&duration===frameMs(214)&&timing.fps===60&&
    parts[1]?.part.component.nativeElementId===108001186&&!parts[0].skipped&&!parts[1].skipped&&
    !parts[1].part.delayMs&&!parts[1].part.beforeAction&&parts.slice(2).every(({part})=>!part.delayMs&&!part.beforeAction&&(part.component.mark||part.component.markParent))){
    const paidAt=Object.values(first.consume).some(Boolean)||Object.values(first.produce).some(Boolean)?undefined:frameMs(17+33);
    return {owner,player:2,baseFrame:17,charge:frameMs(17),tail:2,last:0,paidAt,
      events:[{index:1,hit:0,at:frameMs(17+33)},...[39,43,47].map((f,hit)=>({index:0,hit,at:frameMs(17+f)}))]};
  }
  if(owner==='10400149'&&timing.fps===60&&first.component.nativeElementId===104001351&&parts.length===1&&
    first.component.hits===3&&!parts[0].skipped&&duration===frameMs(227)){
    // 成功招架第3帧得层，第20帧按攻击键，三击和后摇均相对反击播放器。
    return {owner,player:1,baseFrame:20,charge:frameMs(20),tail:1,last:0,paidAt:undefined,
      events:[19,24,30].map((f,hit)=>({index:0,hit,at:frameMs(20+f)}))};
  }
  if(owner==='10400111'&&timing.fps===60&&first.component.nativeElementId===104001141&&duration===frameMs(271)&&
    parts.length<=2&&(!parts[1]||parts[1].part.component.ghostHand==='jump'&&!parts[1].part.delayMs&&!parts[1].part.beforeAction)){
    const events:Contact[]=[{index:0,hit:0,at:frameMs(33)}];
    const hand=parts[1];
    if(hand)for(const [hit,f] of (hand.skipped?[36]:hand.part.component.hitFrames??[]).entries())events.push({index:1,hit,at:frameMs(f)});
    return {owner,player:Number(fastHeavy),charge:0,tail:parts.length,last:0,paidAt:undefined,events};
  }
  if(owner==='10400110'&&fastHeavy&&first.component.block==='10400101:3'&&timing.fps===60&&duration===frameMs(376)){
    const frames=[[58],[64,70],[118,125,132],[139,146,153]];
    if(parts.length!==4||parts.some(({part,skipped,derived},i)=>skipped||derived||i&&(part.delayMs||part.beforeAction)||
      part.component.nativeElementId!==[104001115,104001317,104001113,104001113][i]||part.component.hits!==frames[i].length))return;
    return {owner,player:3,charge:0,tail:4,last:3,paidAt:undefined,
      events:frames.flatMap((fs,index)=>fs.map((f,hit)=>({index,hit,at:frameMs(f)})))};
  }
  if(owner==='10101010'&&first.component.nativeElementId===101010004&&timing.fps===60&&parts.length===2){
    const player=Number(fastHeavy);
    if(duration!==playerDuration(timing,player)||parts.some(({part,skipped,derived},i)=>skipped||derived||
      i&&(part.delayMs||part.beforeAction||part.component.nativeElementId!==101010108)||part.component.hits!==(i?2:5)))return;
    const frames=player?[12,19]:[10,21];
    const events=[...frames,43,48,53,58,63].map((f,i)=>({index:i<2?1:0,hit:i<2?i:i-2,at:frameMs(f)}));
    return {owner,player,charge:0,events,tail:2,last:0,paidAt:undefined};
  }
  if(owner==='10800310'||owner==='10800341'||owner==='10800342'){
    const arrow=electricTiming(first.component,timing,fastHeavy);
    if(!arrow||arrow.duration!==duration||parts.length!==1||parts[0].skipped||parts[0].derived||first.component.hits!==1||
      first.component.nativeElementId!==(owner==='10800310'?108003124:owner==='10800341'?108003125:108003126))return;
    return {owner,player:Number(owner==='10800310'),charge:frameMs(arrow.release),baseFrame:arrow.release,
      tail:1,last:0,paidAt:undefined,events:[{index:0,hit:0,at:arrow.impact}]};
  }
  if(timing.fps===60&&duration===playerDuration(timing,0)&&first.source==='hero'){
    const clock=skillClocks[owner];
    if(carry&&clock&&parts.length===1&&!parts[0].skipped&&!parts[0].derived)
      return {owner,player:0,charge:0,tail:1,last:0,paidAt:undefined,events:[{index:0,hit:0,at:clock.heals ? duration : frameMs(clock.effect??clock.cast)}]};
    // 发射不代表每个弹体都已接触；没有独立命中窗时仅把施放效果提前，保留原有末帧估算。
    const groups=delayedContacts[owner];
    if(groups&&groups.length===parts.length&&parts.every(({part,skipped,derived},i)=>!skipped&&!derived&&
      !(i&&(part.delayMs||part.beforeAction))&&part.component.nativeSkillId===owner&&part.component.nativeElementId===groups[i][0]&&part.component.hits===groups[i][1]))
      return {owner,player:0,charge:0,tail:parts.length,last:parts.length-1,paidAt:undefined,
        events:groups.flatMap(([,count],index)=>Array.from({length:count},(_,hit)=>({index,hit,at:duration})))};
  }
  if(mapleFirst&&parts.length===1&&!parts[0].skipped&&timing.fps===60&&duration===playerDuration(timing,0))
    return {owner,player:0,charge:0,tail:1,last:0,paidAt:undefined,events:[{index:0,hit:0,at:867}]};
  // 连击标记有独立的施加帧。弹道仅有一次发射，没有五次接触的间隔，伤害保留动作末估算。
  if((owner==='19900810'||owner==='19900849')&&parts.length===1&&!parts[0].skipped&&timing.fps===60&&
    duration===Math.round(timing.seconds*1000)&&parts[0].part.component.hits===5&&
    parts[0].part.component.nativeElementId===(owner==='19900810'?199008007:199008042))
    return {owner,player:owner==='19900810'?0:1,charge:0,tail:1,last:0,paidAt:undefined,
      events:Array.from({length:5},(_,hit)=>({index:0,hit,at:duration}))};
  if(parts[0].part.source==='pet'&&parts.length===1&&parts[0].part.component.castOnly&&supportFrames[owner]&&
    timing.fps===60&&duration===playerDuration(timing,0)&&!parts[0].skipped&&!parts[0].derived){
    const events=supportFrames[owner].map((frame,hit)=>({at:Math.round(frame*1000/60),index:0,hit}));
    if(events[events.length-1].at<=duration)return {owner,events,player:0,charge:0,tail:1,last:0,paidAt:undefined};
  }
  if((owner.endsWith('01')||owner==='10900204'||owner==='10800203'||owner==='10400103')&&parts[0].part.component.category==='普攻'&&parts.length>1){
    const basic=basicSchedule(parts,duration);
    if(basic&&parts.every(({part:{component:d}})=>d.mark||d.markParent||timings[d.nativeSkillId!]?.fps===60))return basic;
  }
  if(owner==='10100701'||owner==='10100703')return boxingSchedule(parts,timings,duration);
  if(owner==='10800501' && parts.length===6 && timing.fps===60 && timings['10800503']?.fps===60 && duration===Math.round((84+timings['10800503'].frames)*1000/60)) {
    const events:Contact[]=[];
    for(const [index,{part,skipped,derived}] of parts.entries()) {
      const d=part.component;
      if(skipped||derived||!d.hitFrames||index&&(part.delayMs||part.beforeAction)||
          d.nativeElementId!==[108005000,108005004,108005007,108005097,108005128,108005094][index])return;
      const base=index===0?0:index<3?32:84;
      for(const [hit,f] of d.hitFrames.entries())events.push({index,hit,at:Math.round((base+f)*1000/60)});
    }
    return {owner:'10800503',player:0,charge:1400,events,tail:6,last:5,paidAt:undefined};
  }
  const main=parts[0].part.component;
  if(main.launchHit && main.nativeHits && !parts[0].skipped) {
    const launcher=main.launchHit.skill,clock=timings[launcher];
    if(clock?.fps!==60 || timing.fps!==60 || duration!==playerDuration(clock,0) || parts.length>2)return;
    const events:Contact[]=main.nativeHits.map(([frame],hit)=>({index:0,hit,at:Math.round(frame*1000/60)}));
    if(parts[1]) {
      const {part,skipped,derived}=parts[1];
      if (skipped||derived!=='焰火引爆'||part.component!==main.firework||!part.component.hitFrames)return;
      for(const [hit,frame] of part.component.hitFrames.entries())events.push({index:1,hit,at:Math.round(frame*1000/60)});
      events.sort((a,b)=>a.at-b.at);
    }
    return {owner:launcher,player:0,charge:0,tail:parts.length,last:0,paidAt:undefined,events};
  }
  // 雷云种子直接把触发器挂到目标。噼啪种子走弹道，碰撞仍估在动作末。
  if (owner==='50082001' && parts.length===1 && !parts[0].skipped && parts[0].part.source==='pet' &&
      parts[0].part.component.nativeElementId===500820001 && timing.fps===60 && duration===playerDuration(timing,0))
    return {owner,player:0,charge:0,tail:1,last:0,paidAt:undefined,events:[{index:0,hit:0,at:500}]};
  if(parts[0].part.source==='pet'&&petPhases[owner])return phaseSchedule(owner,parts,timing,duration);
  if(parts[0].part.source==='pet' && (repeatWindows[owner] || petEventFrames[owner]?.shots || petEventFrames[owner]?.bursts || ['50003801','50003901','50024801','50024901'].includes(owner)))
    return petWindowSchedule(owner,parts,timing,duration);
  if (owner==='11200113') return jessieSchedule(parts,duration,timing);
  if(owner==='10100813'&&parts.length===5&&timing.fps===60&&duration===playerDuration(timing,0)){
    // 首发只有一个弹道资源，七次接触按近身同批估算；其余四次为独立判定。
    const events:Contact[]=[];
    for(const [index,{part,skipped,derived}] of parts.entries()){
      const d=part.component;
      if(skipped||derived||index&&(part.delayMs||part.beforeAction)||d.nativeSkillId!==owner||
        d.nativeElementId!==[101008080,101008081,101008084,101008087,101008088][index]||d.hits!==(index?1:7))return;
      const at=Math.round([140,208,214,220,226][index]*1000/60);
      for(let hit=0;hit<d.hits;hit++)events.push({index,hit,at});
    }
    return {owner,player:0,charge:0,tail:5,last:4,events,paidAt:undefined};
  }
  if(owner==='10900241'&&parts[0].part.component.block==='10900201:3') {
    const player=parts.length===5?2:1;
    if(timing.fps!==60||duration!==playerDuration(timing,player)||parts.length!==(player===2?5:3))return;
    const frames=[[6],[49,59,64,69],[54],[94,104,109,114],[99]];
    const events:Contact[]=[];
    for(const [index,{part,skipped,derived}] of parts.entries()) {
      const d=part.component;
      if(skipped||index&&(part.beforeAction||part.delayMs)||d.nativeSkillId!==owner||d.hits!==frames[index].length||
        d.nativeElementId!==[109002136,109002339,109002377,109002420,109002421][index]||!!derived!==(index>=3))return;
      for(const [hit,f] of frames[index].entries())events.push({index,hit,at:Math.round(f*1000/60)});
    }
    events.sort((a,b)=>a.at-b.at);
    return {owner,player,charge:0,tail:parts.length,last:events[events.length-1].index,paidAt:undefined,events};
  }
  if (owner==='10700201'||owner==='10700212') return misaSchedule(owner==='10700212',parts,timings,duration);
  if (owner==='10700210' && parts.length===1 && !parts[0].skipped && !parts[0].derived && parts[0].part.source==='hero') {
    const d=parts[0].part.component,player=Number(fastHeavy),frames=misaTiming.heavy[player];
    if (timing.fps===60 && duration===playerDuration(timing,player) && d.nativeElementId===107002224 && d.hits===frames.length)
      return {owner,player,charge:0,tail:1,last:0,paidAt:undefined,events:frames.map((frame,hit)=>({index:0,hit,at:Math.round(frame*1000/timing.fps)}))};
  }
  if (owner==='10700142' || owner==='10700113') return symphoriaSchedule(owner,parts,timings,duration);
  // 幻惑之风两股同时发射，每股四次接触。用同一目标的重复间隔倒排，末轮按动作末估算。
  if (owner==='50018502' && parts.length===1 && !parts[0].skipped && parts[0].part.source==='pet' &&
    parts[0].part.component.nativeElementId===500185003 && parts[0].part.component.hits===8 && duration===playerDuration(timing,0)) {
    const gap=projectileContacts[500185021].repeat;
    const events=Array.from({length:8},(_,hit)=>({index:0,hit,at:duration-(3-Math.floor(hit/2))*gap}));
    if (events[0].at>=Math.round(launchTracks[owner].shots[0].frame*1000/timing.fps))
      return {owner,player:0,charge:0,tail:1,last:0,paidAt:undefined,events};
  }
  if (parts.length===1 && !parts[0].skipped && !parts[0].derived && !isSummonHit(parts[0].part.component)) {
    const times=volleyTimes(parts[0].part.component,timing,duration);
    if (times) return {owner,player:launchTracks[owner].player,charge:0,tail:1,last:0,paidAt:undefined,
      events:times.map((at,hit)=>({index:0,hit,at}))};
  }
  // 同系列藤蔓均按第30帧出生即接触。仅森境鹿有完整静止区域，松野鹿的控制弹不另计伤。
  const vine=vineElement(owner);
  if (vine && parts.length===1 && parts[0].part.source==='pet' && !parts[0].skipped &&
      parts[0].part.component.nativeElementId===vine && parts[0].part.component.hits===2 &&
      timing.fps===forest.fps && duration===playerDuration(timing,0)) {
    const frames=[contactFrames[owner][vine].frames[0],forest.spawn];
    return {owner,player:0,charge:0,tail:1,last:0,paidAt:undefined,
      events:frames.map((frame,hit)=>({index:0,hit,at:Math.round(frame*1000/timing.fps)}))};
  }
  if (!parts[0].part.component.hitFrames) return;
  const direct=owner==='19900343'&&fastHeavy;
  const hold=timing.fps===60?(owner==='19900342'?38:owner==='19900343'&&!direct?75:
    owner==='11200141'&&parts[0].part.component.block==='11200101:2'?59:0):0;
  const charge=hold?frameMs(hold):chargeMs(parts[0].part.component,timing);
  const events:Contact[]=[];
  let player:number|undefined, previous=-1;
  for (const [index,{part,skipped,derived}] of parts.entries()) {
    const d=part.component;
    if (index && (part.delayMs || part.beforeAction)) return;
    if (d.mark || d.markParent || skipped || part.source==='pet' && d.secondary) break;
    if (derived || d.nativeSkillId!==owner || isSummonHit(d) || d.discharge || d.coffinCycles
      || d.bloom || d.secondary || !d.hitFrames || part.source==='pet' && techniqueTiming(part.skillId,d)) return;
    const track=contactOf(d);
    const predecessor=parts[index-1]?.part.component;
    // 编译时已确认的默认反序配对可按同一播放器的帧排序；自填收支不可随之倒排。
    const reversed=predecessor?.earlierContactKey===d.key;
    if(reversed&&[parts[index-1].part,part].some(p=>Object.values(p.consume).some(Boolean)||Object.values(p.produce).some(Boolean)))return;
    if (!track || player!==undefined && track.player!==player || track.frames[0]<previous && !reversed && !d.nativeHits && d.hitPlayer===undefined && owner!=='11100113' && owner!=='19900313' && owner!=='10900213') return;
    player=track.player;
    previous=track.frames[0];
    for (const [hit,frame] of track.frames.entries()) events.push({index,hit,at:hold?frameMs(hold+frame):(d.key==='11200101:4'?0:charge)+Math.round(frame*1000/timing.fps)});
  }
  const length=owner==='50013701'?componentDuration(parts[0].part.component,timing):playerDuration(timing,player??0)+charge;
  if (!events.length || player===undefined || Math.abs(length-duration)>0.01) return;
  if(owner==='19900813'&&(parts.length!==2||parts[0].part.component.nativeElementId!==199008039||parts[1].part.component.nativeElementId!==199008040||events.length!==7))return;
  const tail=events[events.length-1].index+1;
  if (parts.slice(tail).some(({part,skipped})=>part.delayMs || part.beforeAction ||
    !skipped && !part.component.mark && !part.component.markParent && !(part.component.secondary && part.source==='pet'))) return;
  events.sort((a,b)=>a.at-b.at);
  const last=events[events.length-1];
  if (last.at>Math.round(duration) || events[0].at<=0) return;
  const harvest=petEventFrames[owner];
  if(harvest?.execute && harvest.payment) {
    const paidAt=Math.round(harvest.payment*1000/timing.fps);
    if(last.at>=paidAt || paidAt>duration || parts.slice(0,tail).some(({part},i)=>i && (Object.values(part.consume).some(Boolean)||Object.values(part.produce).some(Boolean))))return;
    events.push({...last,at:paidAt,execute:true});
    return {events,tail,last:last.index,owner,player,charge,paidAt};
  }
  const payment=paymentFrames[owner]??(owner==='11100105' ? [0,60,25][player] : ({50006701:77,50006801:101,50024701:108,11200141:45,19900313:94,19900343:78,10700310:207,10800110:153} as Record<string,number>)[owner]);
  const at=hold?frameMs(hold+payment):(owner==='11200141'?charge:0)+Math.round(payment*1000/timing.fps);
  if(owner==='11200141' && player===3 && parts[0].part.component.key==='11200101:4') {
    const mark=parts[tail];
    if(mark&&!mark.skipped&&mark.part.component.mark) {
      for(let hit=0;hit<mark.part.component.hits;hit++)events.push({index:tail,hit,at:Math.round((92+39+7*hit)*1000/timing.fps)});
      events.sort((a,b)=>a.at-b.at);
      return {events,tail:tail+1,last:0,owner,player,charge,paidAt:undefined};
    }
  }
  // 费用跟在对应命中后。若用户给更晚的攻击填了收支，保留录入顺序，不能借用未来库存。
  const paidAt=payment && (owner==='11100105'||player===(owner==='10700310'?2:owner==='10900149'||owner==='11200141'||owner==='10800110'?1:0)) && events.some(e=>e.at===at) && !events.some(e=>{
    if (e.at<=at || e.hit) return false;
    const {consume,produce}=parts[e.index].part;
    return Object.values(consume).some(Boolean) || Object.values(produce).some(Boolean);
  }) ? at : undefined;
  return {events,tail,last:last.index,owner,player:direct?1:player,charge,paidAt,rubyStage:parts[0].part.component.rubyStage,
    ...(owner==='11200141'&&charge?{baseFrame:player===3?92:59}:{})};
}

/** 只在已排完实际判定和费用后保留可选窗口。佩佩的组 2 仅对应主动续接下一段蓄力。 */
export function recoveryWindows(schedule:NonNullable<ReturnType<typeof contactSchedule>> & {inputMs?:number;baseFrame?:number},fps:number) {
  const {owner,player,charge,events}=schedule;
  const step=owner==='10100843' && charge && balanceTiming.steps[player];
  const ruby='rubyStage' in schedule&&schedule.rubyStage;
  const third=(start:number,end:number):BridgeWindow=>({player,start,end,target:'10400103',index:0,inputs:'A'});
  // 组一 A 对应已切换的下一段。等本段最后一次判定完成，再允许消耗下一发。
  const windows:readonly BridgeWindow[]=ruby&&ruby<12 ? [{player,start:[24,24,32,24,24,32,18,18,28,18,37][ruby-1],end:[210,224,248,210,234,255,229,228,256,228,249][ruby-1],target:'10300201',index:ruby+1,inputs:'A'}]
    : owner==='19900343'&&player===1?[{player,start:107,end:294,inputs:'A123'}]
    : owner==='10400110'&&(player===0||player===3)?[player===3?third(126,162):third(186,222),{player,start:player===3?170:223,end:player===3?499:553,inputs:'A123'}]
    : owner==='10400112'&&!player?[third(79,115),{player:0,start:80,end:195,inputs:'A123'}]
    : owner==='10400113'&&!player?[third(294,330),{player:0,start:296,end:437,inputs:'A123'}]
    : owner==='10400149'&&player===1?[third(32,40),{player,start:37,end:366,inputs:'A123'}]
    : owner==='10400125'&&!player?[{player,start:40,end:135,target:'10400111',index:1,inputs:'A'}]
    : owner==='10400111'?[{player,start:player?62:60,end:player?267:265,inputs:'A123'}]
    : owner==='10400105'?[{player:0,start:85,end:332,inputs:'A123'}]
    : owner==='10800110'&&(player===0||player===3)?[{player,start:65,end:275,inputs:'A123'}]
    : owner==='10101010'&&player<2?[{player,start:75,end:100,target:owner,index:1-player,inputs:'A1'},{player,start:100,end:player?310:322,inputs:'A123'}]
    : owner==='10101010'?[{player,start:64,end:274,target:'10101001',index:1,inputs:'A'}]
    : owner==='10101005'?[{player,start:player?40:37,end:player?72:102,target:'10101042',index:player,inputs:'1'}]
    : owner==='10101012'?[0,1].map(index=>({player,start:86,end:126,target:'10101042',index,inputs:'1'}))
    : owner==='10101025'?[{player,start:60,end:96,target:'10101042',index:0,inputs:'1'}]
    : owner==='10101013'?[{player,start:295,end:329,target:'10101042',index:1,inputs:'A1'},{player,start:329,end:519,inputs:'A123'}]
    : owner==='10800203'?[{player,start:47,end:221,target:'10800210',index:3,inputs:'1'}]
    : owner==='10800212'?[{player,start:52,end:232,target:'10800210',index:4,inputs:'1'}]
    : owner==='10800242'?[{player,start:40,end:244,inputs:'A123'}]
    : owner==='10800210'?[{player,start:[205,40,76,140,140][player],end:[409,244,280,344,344][player],inputs:'A123'}]
    : ['10800310','10800341','10800342'].includes(owner)?[{player,start:25,end:owner==='10800342'?75:82,inputs:'A123'}]
    : owner==='11200203'?[{player:0,start:89,end:101,target:'11200210',index:1,inputs:'1'}]
    : owner==='11200210'&&player===1?[{player,start:158,end:322,inputs:'A123'}]
    : owner==='11200112'?[1,4].map(index=>({player:0,start:67,end:298,target:'11200110',index,inputs:'1'}))
    : owner==='10900226'?[{player:0,start:55,end:198,inputs:'A123'}]
    : owner==='10100749'&&player===1?[{player,start:43,end:118,target:'10100703',index:0,inputs:'A123'}]
    : owner==='19900812'&&!player?[{player,start:60,end:245,inputs:'A123'}]
    : owner==='11100105'&&player<2?[{player,start:player?74:34,end:player?109:69,target:'11100105',index:player+1,inputs:'A'},...bridgeWindows[owner]??[]]
    : owner==='10900241'&&(player===1||player===2)?[{player,start:player===1?103:148,end:player===1?251:296,target:'10900204',index:0,inputs:'A'}]
    : owner==='10900221'?[{player:0,start:154,end:445,target:'10900204',index:0,inputs:'A'},...bridgeWindows[owner]??[]]
    : owner==='10101412' ? [{player:0,start:coffinTiming.cancel,end:coffinTiming.end,inputs:'A123'}]
    : owner==='10900105' ? [{player:0,start:78,end:320,inputs:'A123'}]
    : owner==='10800503' ? [{player:0,start:62,end:185,inputs:'A123'}]
    : owner==='10100704' && player===5 ? [{player,start:0,end:83,target:'10100705',index:0,inputs:'1'}]
    : owner==='10100310' ? [{player:0,start:61,end:188,target:'10100341',index:0,inputs:'A'}]
    : owner==='10100341' ? [{player:0,start:71,end:211,inputs:'A123'}]
    : step ? [{player,start:step[0],end:step[1],target:'10100842',index:player+1,inputs:'1'}]
    : bridgeWindows[owner]??[];
  const ms=(frame:number)=>schedule.baseFrame!==undefined ? Math.round((schedule.baseFrame+frame)*1000/fps) : charge+Math.round(frame*1000/fps);
  // 木棺子动作可能越过本体窗口起点。等已排入的最后一击完成，窗口仍开放时才衔接。
  return windows.filter(w=>w.player===player)
    .map(w=>({...w,start:Math.max(ms(w.start),events[events.length-1].at,schedule.inputMs??0),end:ms(w.end)}))
    .filter(w=>w.start<w.end);
}

export function matchesBridge(w:BridgeWindow,next:RotationSegment) {
  const d=next.parts?.[0]?.component??next.component;
  if (next.source!=='hero' || next.delayMs || next.prerequisiteMissing || d.pickup || d.mark || d.secondary) return false;
  if(d.nativeElementId===104001106||w.target==='10400103')return d.nativeElementId===104001106&&w.target==='10400103'&&w.index===0;
  if(w.target==='10400111')return d.nativeElementId===104001141&&w.index===1;
  if(w.target==='10100705')return d.block==='10100701:2';
  if(w.target==='10101010')return d.nativeElementId===101010004;
  if(w.target==='10101001')return d.nativeElementId===101010124;
  if(w.target==='10101042')return d.nativeSkillId===w.target&&d.hitPlayer===w.index;
  if(w.target==='10800210')return d.nativeSkillId===w.target;
  if(w.target==='11200210')return d.nativeSkillId===w.target&&volleyOf(d)?.player===w.index;
  if(w.target==='11200110')return d.nativeSkillId==='11200141'&&
    (w.index===1?['11200101:2','11200101:3']:['11200101:4','11200101:5']).includes(d.block??d.key);
  if(w.target==='10300201'&&w.index&&w.index>=2)return d.rubyStage===w.index;
  if(w.target==='10100341')return d.launchHit?.skill==='10100341';
  if (w.target==='10100842') return d.nativeSkillId==='10100843' && d.balanceStage===w.index!+1;
  if (w.target==='19900343' && w.index===1) return d.nativeSkillId==='19900343' && d.nativeElementId===199003148;
  if (w.target) return d.nativeSkillId===w.target && contactOf(d)?.player===w.index;
  if (w.inputs==='A123' && next.kind==='追击' && d.nativeSkillId==='11100105') return true;
  // 仅开放普攻及三个技能都允许的普通窗口。追击和直接派生普攻第四段只能按指定目标进入。
  return w.inputs==='A123' && d.nativeElementId!==109001021 && ['普攻','重击','星鸣技','星决技'].includes(next.kind??d.category);
}
