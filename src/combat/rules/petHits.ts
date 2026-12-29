import type { DamageComponent } from '../../logic/skills';
import type { PetSkill } from '../../logic/team';
import { petSkillText } from '../../logic/petBuild';
import { heatRoutes, hotAtBranch, petProgram, type PetCastFacts, type PetProgram } from './petProgram';
import { contactFrames, launchTracks, petEventFrames, repeatWindows } from '../../data/combatRules';
import { petCondition } from './petConditions';

const starTrait: Record<string, string> = { '50011701': '520180', '50011801': '520173', '50075301': '520181' };

export const petHitNotes:Readonly<Record<string,string>>={
  '50031302':'按25枚小炸弹全部命中的上限估算，巨大炸弹只算一次，共4击。',
  '50008102':'七支冰矛按首击的削韧估算，后六击的判定尚不明确。',
  '50008201':'环形散射按同一目标接触一枚能量球估算。',
  '50071401':'地面冰刺按同一目标接触一枚估算。','50071501':'地面冰刺按同一目标接触一枚估算。',
  '50051701':'种子按全中、落地荆棘按同一目标接触一次估算。','50051801':'种子按全中、落地荆棘按同一目标接触一次估算。',
  '50017502':'按说明上限8击估算，单目标窗口可定位6击，另2击暂计在动作结束时。',
  '50076601':'按说明分阶段估算，砸地缺少判定的两击计在砸地结束时，喷射按两轮窗口分摊。',
  '50025901':'按近身两轮各中一束估算，第二轮取中心光束，两侧光束不叠加。',
  '50005801':'按近身七支全中估算，第四支为正中火翎。只有正中火翎结算一次可选支付。',
};

/** 逐档编译的分段已含正文次数，条件附伤只在满足前置时追加。 */
export function techniqueParts(skill?: PetSkill, facts?: PetCastFacts, traits?: readonly { id: string }[]): DamageComponent[] {
  const program = petProgram(skill);
  if (!skill || !program) return [];
  const lines = petSkillText(skill).split(/[。；\n]/);
  const make = (part: Pick<DamageComponent, 'element' | 'basis' | 'hits' | 'ratio'>, key: string, sourceText: string): DamageComponent => ({
    key: `${skill.id}:technique:${key}`, name: skill.title, label: skill.title, ...part,
    type: 'normal', category: '奇波特技', canCrit: true, sourceText,
  });
  const parts: DamageComponent[] = program.parts.map(({ line, split, stage, ...part }, i) => ({
    ...make(part, String(i), `${lines[line] ?? ''} · ${petHitNotes[skill.id]??(split ? '按同级倍率拆分，命中顺序按全中估算。' : '按技能说明估算，未拆分的总倍率按一段计。')}`),
    native: !!part.nativeElementId, nativeSkillId: skill.id, petStage: stage, hitEvidence: split ? 'ratio' : 'description',
  }));
  const resolved=facts ? conditionalParts(skill.id,program,parts,facts,traits) : parts;
  // 蒜鸟的正文按倍率归组，播放器却在两次低倍率之间插入高倍率。只展开完整同轨交错组。
  if(resolved.length>1&&!resolved.some(p=>p.nativeHits)){
    const tracks=resolved.map(p=>contactFrames[skill.id]?.[p.nativeElementId!]);
    if(tracks.every((t,i)=>t&&t.player===tracks[0].player&&t.frames.length===resolved[i].hits)&&
      tracks.some((t,i)=>i>0&&t.frames[0]<tracks[i-1].frames[tracks[i-1].frames.length-1])){
      return resolved.flatMap((p,i)=>tracks[i].frames.map((frame,j)=>({...p,key:`${p.key}:${j}`,hits:1,hitFrames:[frame]})))
        .sort((a,b)=>a.hitFrames[0]-b.hitFrames[0]);
    }
  }
  if (!resolved.some(p=>p.nativeHits)) return resolved;
  // 编辑器保留原行，毕业搭配的直接伤害和附伤按实际命中顺序读取。
  return resolved.flatMap(p=>p.nativeHits ? p.nativeHits.map(([frame,nativeElementId,ratio],i)=>({frame,
    part:{...p,key:`${p.key}:${i}`,hits:1,ratio,nativeElementId,nativeHits:undefined,hitFrames:[frame]}})) : [{frame:0,part:p}])
    .sort((a,b)=>a.frame-b.frame).map(x=>x.part);
}

/** 对一次施放的副本应用条件，保留手填段键及各段的命中目标。 */
export function conditionalParts(skill: string, program: PetProgram, source: DamageComponent[], facts: PetCastFacts,
  traits?: readonly {id:string}[], starElapsed = facts.elapsed) {
  const parts = source.map(part=>({...part}));
  const star = starTrait[skill];
  const shots = star && (!traits || traits.some(t => t.id === star)) && petCondition(star, {elapsed:starElapsed})?.extraShots;
  if (shots && parts[0]?.petStage === 0) parts[0] = { ...parts[0], hits: parts[0].hits + shots,
    sourceText: `${parts[0].sourceText} · 星光在施放前增加${shots}枚星光弹，不增加末发。` };
  const extra = (key: string, ratio: number, hits: number, note: string): DamageComponent => ({ key:`${skill}:technique:${key}`,
    name:parts[0]?.name ?? '奇波特技',label:parts[0]?.label ?? '奇波特技',basis:'ATK',element:'火',hits,ratio,type:'normal',category:'奇波特技',canCrit:true,sourceText:note });
  if (program.hot && hotAtBranch(skill,facts.elapsed) && (!traits || traits.some(t=>t.id==='520168')) && parts.length) {
    const stage = program.parts[program.parts.length-1]?.stage;
    for (const part of parts) if (part.petStage === stage) {
      part.element = '火';
      part.sourceText = '高热：末段撞击替换为同倍率火伤，按立即转入后续动作估算。';
    }
  }
  const count = (n?: number) => n && Number.isSafeInteger(n) && n > 0 && n <= 10000 ? n : 0;
  if (program.rolling && count(facts.rollingContacts)) parts.unshift(extra('roll', program.rolling.ratio,
    count(facts.rollingContacts), `滚动冲锋，按每${program.rolling.interval}秒一次接触。`));
  if (program.counter && count(facts.shieldContacts)) parts.push(extra('counter', program.counter,
    count(facts.shieldContacts), '敌方接触护盾触发反击爆炸。'));
  if (program.fate && facts.fateReady) {
    const nativeElementId=({50060901:500609000,50061001:500610003,50061101:500611002} as Record<string,number>)[skill];
    parts.push({...extra('fate', program.fate.ratio, program.fate.hits, '已有缘聚，追加火焰按正文全中、同档倍率估算。'),
      nativeSkillId:skill,nativeElementId,petStage:1});
  }
  if (program.follow && facts.followReady) parts.push(extra('follow', program.follow, 1, '已有糖葫芦，追加一次同伴撞击。'));
  return parts;
}

// 水火两套攻击的五档倍率、削韧和回能一致，保留母动作资源键，避免旧轴重复结算。
export function heatContact(skill:string,d:DamageComponent,hit:number) {
  const route=heatRoutes[skill],el=d.nativeElementId;
  if(!route||!el)return;
  const window=repeatWindows[skill]?.[el];
  const frame=el===route.water&&d.element==='火'?route.check+route.first:window?.frame??contactFrames[skill]?.[el]?.frames[hit];
  if(frame!==undefined)return Math.round(frame*1000/60)+hit*(window?.interval??0);
}

/** 风暴正文写明命中后获得；按同级倍率拆出的风暴击数叠层，消散段只受益。 */
export const windDanceCaps:Readonly<Record<string,number>>={'50030501':10,'50030601':15};

export function stormTimes(skill:string,hits:number,shots:readonly number[],fps:number) {
  const pop=contactFrames[skill][Number(skill.slice(0,6))*1000+3].frames[0];
  const end=Math.round(pop*1000/fps),count=hits/shots.length;
  if(!Number.isInteger(count))return;
  return shots.flatMap((at,i)=>Array.from({length:count},(_,k)=>at+Math.round(((shots[i+1]??end)-at)*k/count)));
}

/** 仅用于命中触发持续伤害的特技。直接框、重复窗口、分批发射都已由逐档回放核对为 60 帧。 */
export function ailmentContacts(skill:string,segments:readonly DamageComponent[]) {
  const ms=(frame:number)=>Math.round(frame*1000/60);
  const times=segments.flatMap(d=>{
    const el=d.nativeElementId!;
    if(d.hitFrames)return d.hitFrames.map(ms);
    const window=repeatWindows[skill]?.[el];
    if(window)return Array.from({length:d.hits},(_,i)=>ms(window.frame)+i*window.interval);
    const frames=contactFrames[skill]?.[el]?.frames;
    if(frames)return frames.map(ms);
    if(el===500306001)return stormTimes(skill,d.hits,petEventFrames[skill].bursts![0],60)??[];
    if(el===500611000)return [...petEventFrames[skill].bursts![0]];
    if(el===500611002)return Array<number>(d.hits).fill(ms(356));
    if(el===500896000)return [ms(75)];
    return [];
  });
  if(times.length===segments.reduce((n,d)=>n+d.hits,0)&&times.every((t,i)=>!i||t>=times[i-1]))return times;
}

/** 只列超限早于最后一击的特技。火翎同帧按正中第四支，其余按消费框所在的直接命中。 */
export const petPaymentContacts:Readonly<Record<string,number>>={
  50003801:2,50003901:2,50005801:4,50006801:13,50012002:1,50024701:2,50024801:2,50024901:2,
};

/** 按已建模的伤害事件触发，不能给无伤害的特技套用命中类易伤。 */
export const petContactRules = new Set(['5101607', '5101609', '5101643', '520171', '520201', '531019', '533817', '50047001', '50081701',
  '50009501','50009601','50021301','50035401','50035501','50081801','50016801','50018001','50018101','50024701','50024901',
  '50022001', '50075301', '50060201', '50075503', '50063901','50081901','50082001']);

/** 同一段的轮数和每轮击数分开。五枚球形闪电只有合计倍率与十秒持续时间，按每枚八次等间隔估算。 */
export function techniqueTiming(skill:string,part:DamageComponent) {
  if (part.secondary || part.castOnly) return;
  const stage=part.petStage??0;
  switch(skill) {
    case '50000102': case '50009203': return {rounds:6,interval:500,offset:0};
    case '50008503': if (stage===1) return {rounds:10,interval:1000,offset:0}; break;
    // 两种种子都在吸附时首跳。持续 15500/16500ms，刚好容纳四轮与五轮。
    case '50081901': return {rounds:4,interval:5000,offset:0,immediate:true};
    case '50082001': return {rounds:5,interval:4000,offset:0,immediate:true};
    case '50060201': return stage===0 ? {rounds:10,interval:500,offset:0} : {rounds:1,interval:3500,offset:0};
    case '50024901': if (stage===1) return {rounds:part.hits/5,interval:1250,offset:part.nativeElementId===500249002?2500:0}; break;
  }
}

// 仅七种会跨过特技结束的周期。按完整动作帧数，发射/挂载帧单列；原始帧由机制审计核对。
export const cycleFrames:Readonly<Record<string,readonly [number,number]>>={
  50000102:[85,85],50009203:[97,97],50008503:[144,55],50081901:[79,79],
  50082001:[145,30],50060201:[281,281],50024901:[301,175],
};
export function cycleImpact(skill:string,part:DamageComponent,hit:number) {
  const timing=techniqueTiming(skill,part);
  if(!timing)return;
  const {offset,rounds,interval,immediate}=timing;
  const ms=(frame:number)=>Math.round(frame*1000/60);
  const [stop,launch]=cycleFrames[skill];
  const round=Math.floor(hit/(part.hits/rounds));
  const shots=skill==='50000102'?launchTracks[skill].shots:undefined;
  const at=ms(launch)+offset+(round+Number(!immediate))*interval+(shots?shots[hit%shots.length].delay:0);
  return {at,after:at-ms(stop)};
}

/** 用结算本击之前的命中数，不能把不同阶段的投射物都算成同一状态的来源。 */
export function contactLayers(id: string, contacts: number, segments: readonly DamageComponent[]) {
  if (id==='50082001') return Number(contacts>0 && contacts<4); // 16秒边界已过期
  if (id==='50024901') return Number(contacts>=7);
  if (id === '50075301') return Math.min(contacts, segments[0]?.hits ?? 0);
  if (id === '50022001') return segments.length > 1 && contacts >= segments.filter(p => p.petStage !== 2).reduce((n,p) => n + p.hits, 0) ? 1 : 0;
  return contacts;
}
export function techniqueHits(skill?: PetSkill, sourceId?: string, facts?: PetCastFacts, traits?: readonly { id: string }[]) {
  const parts = techniqueParts(skill, facts, traits);
  const contacts = parts.reduce((sum, part) => sum + part.hits, 0);
  if (sourceId === '5101607') return contacts + (facts?.normalHits ?? 0);
  return sourceId ? contactLayers(sourceId, contacts, parts) : contacts;
}
