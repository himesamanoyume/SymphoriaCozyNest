import type { FactorDef, PetProfile } from '../logic/petBuild';
import type { DamageComponent } from '../logic/skills';
import type { TargetProfile, TeamMods } from '../logic/damage';
import { computeDamage, mergeTeamMods } from '../logic/damage';
import { resolvedAttributes } from '../logic/effects';
import { petEffectAt, petStopEffects } from '../logic/petEffects';
import { executeComponent } from '../logic/petOutput';
import { addPetAttributes, insightChance, insightLabel, luckyProbability, luckyLabel, openingBranches, priorTechnique, readsTags, type TargetTags, type PetOpening } from '../combat/rules/petOpening';
import { conditionalParts, petContactRules, techniqueTiming, windDanceCaps } from '../combat/rules/petHits';
import { techniqueFactor } from '../combat/rules/petFactors';
import { petPrograms } from '../combat/rules/petProgram';
import { petCondition, petStartPenalties } from '../combat/rules/petConditions';
import { afterHitTraits } from '../combat/formulas/petAfterHit';
import { petStates } from '../combat/rules/petStates';
import { directPetExpectation, secondaryParts, type ExtraPhase, type PetPart } from '../combat/rules/petSecondary';
import type { RotationBuffDef, RotationBuffTrigger, RotationSegment, RotationTiming, RotationTriggeredBuff } from './types';
import { launchTracks } from '../data/combatRules';

export interface PetCombat {
  skill: string;
  level: number;
  elements: string[];
  base: Record<string,number>;
  traits: PetProfile['traits'];
  factors: FactorDef[];
  opening: PetOpening;
  jointOpening?: PetOpening;
}

export interface PetHistory {
  casts: number; last: number; contacts: number;
  entered?: number;
  luckyUntil?: readonly number[];
  insightUntil?:readonly number[];
  procCooldowns?: readonly {due:number;mass:number}[];
  trials?: readonly import('./periodic').TagTrial[];
  hoof?: readonly {until:number;miss:number}[];
}

/** 同时命中多只敌人只计一次抽样。按近五秒至少一次暴击的概率估算后续削韧。 */
export function hoofEfficiency(history:PetHistory,time:number) {
  const miss=history.hoof?.reduce((p,h)=>time<h.until?p*h.miss:p,1)??1;
  return (1-miss)*afterHitTraits['5101218'].percent;
}

export function recordHoof(history:PetHistory,time:number,chance:number) {
  const events=(history.hoof??[]).filter(h=>h.until>time);
  const last=events[events.length-1];
  if (last?.until===time+5000) events.pop();
  history.hoof=[...events,{until:time+5000,miss:(1-chance)*(last?.until===time+5000?last.miss:1)}];
}

export interface PetCycle {
  kind:'奇波周期';
  key:symbol;
  action:RotationSegment;
  targets:readonly string[];
  next:number;
  interval:number;
  round:number;
  rounds:number;
  delays?:readonly number[];
  shot?:number;
  cast:number;
}

/** 迅狼三枚风刃各持续六轮。保留相对发射时差，首枚按特技结束后半秒首次接触估算。 */
export function bladeDelays(part:RotationSegment,clock?:RotationTiming) {
  if (part.skillId!=='50000102'||!clock||part.durationMs!==Math.round(clock.seconds*1000)) return;
  const track=launchTracks[part.skillId];
  if (part.component.nativeElementId!==track.element || part.component.hits!==6*track.shots.length) return;
  return track.shots.map(s=>s.delay);
}

export function advancePetCycle(cycle:PetCycle) {
  const delays=cycle.delays;
  if (!delays) {
    cycle.next+=cycle.interval;
    return ++cycle.round===cycle.rounds;
  }
  const shot=cycle.shot=((cycle.shot??-1)+1)%delays.length;
  if (!shot) cycle.round++;
  cycle.next+=(delays[shot+1]??cycle.interval)-delays[shot];
  return cycle.round===cycle.rounds && shot===delays.length-1;
}

export function timedTechnique(part:RotationSegment, time:number, targets:string[], cast:number,clock?:RotationTiming):PetCycle|undefined {
  const timing=techniqueTiming(part.skillId,part.component);
  if (!timing) return;
  const {rounds,interval,offset}=timing;
  const hits=part.component.hits/rounds;
  if (!Number.isInteger(rounds)||rounds<1||!Number.isInteger(hits)||hits<1) throw Error('奇波特技的周期与命中数不符');
  const component={...part.component,hits,petSpend:undefined,petGain:undefined,requiredMarks:undefined};
  return {kind:'奇波周期',key:Symbol(),targets,cast,interval,rounds,round:0,next:time+offset+(timing.immediate?0:interval),delays:bladeDelays(part,clock),
    action:{...part,component,parts:undefined,produce:{},consume:{},delayMs:0,durationMs:0,chainMs:0,cooldownMs:0,
      hitCooldownMs:undefined,energyCost:0,heals:false,requirePayment:false}};
}
export function prepareTechnique(config: PetCombat, history: PetHistory, start: number, parts: RotationSegment[], fateReady:boolean) {
  const program = petPrograms[config.skill]?.[config.level-1];
  if (!program) return parts;
  // 起手锁定档位，上一轮清理节点之前的星光已清空。20秒全局时钟不随施放重置。
  const starElapsed = Math.max(0,Math.floor(start/20000)-Math.floor(history.last/20000))*20;
  const components = conditionalParts(config.skill,program,parts.map(p=>p.component),{
    elapsed:start/1000,fateReady,followReady:history.casts>0 && history.casts<=4,
  },config.traits,starElapsed);
  return components.map((component,i)=>i<parts.length ? {...parts[i],component} : {
    ...parts[parts.length-1],component,componentKey:component.key,consume:{},produce:{},delayMs:0,
  });
}

// 正文写「自身造成伤害」的直接命中也包括合击。特技专属效果仍按特技编号过滤。
export function petDamageTrigger(id:string,skillId:string):RotationBuffTrigger {
  return ['5101607','5101609','5101643','531019','533817'].includes(id)
    ? {on:'hit',source:'pet',directOnly:true,damageType:'normal'}
    : {on:'hit',skillId,directOnly:true,damageType:'normal'};
}

/** 同组跨施放计层、到期及获得印记，交给排轴已有的限时状态表。 */
export function petCombatTriggers(owner:number, skillId:string, traits:PetProfile['traits'], factors:FactorDef[]) {
  const triggers:RotationTriggeredBuff[]=[];
  const hit:RotationBuffTrigger={on:'hit',skillId,directOnly:true,damageType:'normal'};
  const direct:RotationBuffTrigger={on:'hit',source:'pet',directOnly:true,damageType:'normal'};
  const cast:RotationBuffTrigger={on:'petCast',skillId};
  const stop:RotationBuffTrigger={on:'petEnd',skillId};
  const gain:RotationBuffTrigger={on:'gain',partyEvent:true};
  const add=(id:string,name:string,trigger:RotationBuffTrigger,attributes:Record<string,number>,seconds:number,maxStacks=1)=>{
    triggers.push({trigger,buff:{id:`petSelf:${owner}:${id}`,owner,scope:'pet',name,attributes,durationMs:seconds*1000,maxStacks}});
  };
  for (const source of [...traits,...factors]) {
    const {id}=source, name='title' in source ? source.title : source.name;
    for(const effect of petStopEffects(id))triggers.push({trigger:stop,buff:{
      id:`petStop:${owner}:${id}:${effect.attribute}`,owner,scope:effect.shared?'pets':'pet',name,
      group:effect.group,petElements:effect.elements,attributes:{[effect.attribute]:effect.amount},
      durationMs:effect.seconds&&effect.seconds*1000,maxStacks:effect.limit,stackMode:id==='5101313'?'independent':'add',
      detail:effect.label==='啦啦队'?'简述写友方全体，按两项触发目标均为自身估算。':undefined,
    }});
    const condition=petCondition(id);
    if (condition?.post && condition.postSeconds) add(id,name,{on:'petEnd',skillId},condition.post,condition.postSeconds);
    if (id==='531096') triggers.push({trigger:{on:'petKill'},buff:{id:`petSelf:${owner}:${id}`,owner,scope:'pet',name,
      mods:{allElement:petCondition(id,{defeatedEnemy:true})!.allElement},stackMode:'refresh'}});
    if (petContactRules.has(id)) {
      const effect=petEffectAt(id,1);
      if (!effect) continue;
      const attributes=resolvedAttributes(effect,{targetKind:'pet',targetElements:[],isSelf:true,sourceBase:{},sourceTotal:{}});
      const rule=effect.effects.find(e=>e.target.scope==='self');
      if (rule?.duration && Object.keys(attributes).length) add(id,name,petDamageTrigger(id,skillId),attributes,rule.duration,rule.maxStacks);
    }
    if (id==='5101601') add(id,name,{on:'petEnd',skillId},{1001:170},30,6);
    if (id==='5101620') add(id,name,{...gain,element:'雷'},{7:240},20,3);
    if (id==='5101512') add(id,name,{...gain,element:'水'},{1001:100,222:300},16,5);
    if (id==='5101639') add(id,name,{...gain,element:'冰'},{1001:100},40,6);
    if (id==='536027') add(id,name,direct,{222:300},10,5);
    if (petStartPenalties[id]) add(id,name,{on:'petStart',skillId},petStartPenalties[id],8);
    if ('title' in source) continue;
    const factor=techniqueFactor([source],{mark:true,thunder:true,ailment:false});
    if (!factor) continue;
    if (factor.limit===20) add(id,name,direct,{1001:factor.attack(1)!},16,20);
    if (factor.limit===10) add(id,name,{...direct,hitsEvery:10},{1001:factor.attack(10)!},8);
    if (factor.opening && factor.after) add(id,name,stop,factor.opening,factor.after.seconds,factor.after.limit);
    if (factor.opening && id==='536016') add(id,name,{...gain,element:'雷'},factor.opening,16);
    if (factor.opening && /^53205[345]$/.test(id)) add(id,name,gain,factor.opening,15);
  }
  const state=petStates[skillId];
  if (state?.target==='enemy') triggers.push({trigger:{...hit,lastDirect:state.trigger==='slam',
    ...(skillId==='50032001'?{contacts:[1,2,3,4]}:{})},buff:{
    id:`petStagger:${owner}:${skillId}`,name:`${state.element ? `${state.element}属性` : ''}架势被破坏效率`,scope:'enemy',owner,
    group:`stagger:pet:${state.element??'*'}`,stagger:{percent:state.percent,element:state.element},durationMs:state.seconds*1000,
  }});
  if (state?.attribute==='overloadStrength') add(skillId,'超限强度提高',{on:'petPaid',skillId},{1229:state.percent*100},state.seconds);
  if (skillId==='50005601') add(skillId,'疾风圣羽',{on:'petEffect',skillId},{7:500},16);
  if (skillId==='50013001') add(skillId,'暴击伤害提高',{...hit,firstContact:true},{8:450},16);
  if (skillId==='50013101') add(skillId,'暴击伤害提高',cast,{8:450},16);
  if (windDanceCaps[skillId]) add(skillId,'风舞',{...hit,petStage:0},{1001:120},16,windDanceCaps[skillId]);
  return triggers;
}

// 这四招先攻击，再给自身和搭档同一增益。搭档路径已在命中后派发，奇波只读取同档的数值。
const afterStrike=new Set(['50005504','50024401','50024501','50024601']);
/** 自身限时属性可以覆盖后续合击，不能每击重新叠一份。 */
export function techniqueWindows(owner:number,config:PetCombat,panel:Record<string,number>,after=false):RotationBuffDef[] {
  if (afterStrike.has(config.skill)!==after) return [];
  const source=petEffectAt(config.skill,config.level);
  if (!source || petContactRules.has(source.id)) return [];
  return source.effects.flatMap(effect=>{
    if (effect.target.scope!==(after?'partner':'self')||effect.kind!=='attribute'||!effect.duration) return [];
    const attributes=resolvedAttributes({...source,effects:[effect]},{targetKind:after?'hero':'pet',isPartner:after,isSelf:!after,
      targetElements:config.elements,sourceBase:config.base,sourceTotal:panel});
    return [{id:`petCast:${owner}:${source.id}:${effect.attribute}`,owner,scope:'pet',name:source.label,
      attributes,durationMs:effect.duration*1000,stackMode:'refresh'}];
  });
}

/** 对每个目标保留本次特技的直接命中，概率分支沿用毕业搭配的逐分支面板与抽取上限。 */
export function techniqueRoll(config:PetCombat, history:PetHistory, start:number, marks:Record<string,number>, joint=false, impact=start) {
  const {skill,level,traits,base,factors}=config;
  const opening=joint ? config.jointOpening??config.opening : config.opening;
  const facts={elapsed:start/1000,priorTechniques:history.casts};
  const sources=[...traits,...factors].filter(({id})=>!['5101601','5101617','5101405','533813','5101401','5101514'].includes(id)
    && !(joint && ['520169','5101642','533812','533814'].includes(id)));
  const labels=new Map(sources.map(s=>[s.id,'title' in s?s.title:s.name]));
  const direct=new Map<string,PetPart[]>();
  const program=petPrograms[skill]?.[level-1];
  const source=joint ? undefined : petEffectAt(skill,level);
  const fieldSeconds=Math.max(0,start-(history.entered??0))/1000;
  const field=traits.find(t=>t.id==='5101401'||t.id==='5101514');
  if(labels.has('533824'))labels.set('533824',luckyLabel);
  if(labels.has('5101642'))labels.set('5101642',insightLabel);
  const applicable=factors.filter(f=>f.id!=='536005'&&!/^53205[012]$/.test(f.id)&&!(joint&&/^5320(3[89]|40|4[789])$/.test(f.id)));
  const calculate=(panel:Record<string,number>,target:TargetProfile,mods:TeamMods,tags:TargetTags|undefined,at=impact)=>{
    const total={...panel};
    const factor=techniqueFactor(applicable,{mark:false,thunder:false,ailment:false},facts);
    if(field?.id==='5101401') addPetAttributes(total,base,petCondition(field.id,{elapsed:fieldSeconds})?.attributes??{});
    if(field?.id==='5101514' && fieldSeconds<16) addPetAttributes(total,base,{1001:1400,222:1400});
    if (factor?.opening) addPetAttributes(total,base,factor.opening);
    const prior=priorTechnique(traits.filter(t=>t.id==='5101616'),marks,[]);
    if (prior) addPetAttributes(total,base,prior.attributes);
    if (source && !petContactRules.has(skill)) addPetAttributes(total,base,resolvedAttributes({...source,effects:source.effects.filter(e=>!e.duration)},{
      targetKind:'pet',isSelf:true,targetElements:config.elements,sourceBase:base,sourceTotal:panel,
    }));
    const attempts=history.luckyUntil?.filter(t=>t>at).length??0;
    const insights=history.insightUntil?.filter(t=>t>at).length??0;
    const {branches,allElement}=openingBranches(total,base,sources,{...opening,facts,tags},target,{
      '533824':luckyProbability(attempts),
      '5101642':insights===1?insightChance:1-(1-insightChance)**insights,
    },at);
    return {branches,mods:mergeTeamMods(mods,{allElement,overloadDamage:factor?.overload(target)})};
  };
  function strike(key:string,part:DamageComponent,panel:Record<string,number>,target:TargetProfile,mods:TeamMods,heroLevel:number,tags:TargetTags|undefined,contacts:number,record=true,at=impact) {
    const values=calculate(panel,target,mods,tags,at);
    const outcomes=values.branches.map(branch=>{
      if (!part.secondary && skill==='50075503' && source) addPetAttributes(branch.panel,base,resolvedAttributes(source,{
        targetKind:'pet',isSelf:true,targetElements:config.elements,sourceBase:base,sourceTotal:panel,layers:contacts,
      }));
      const result=computeDamage(part,branch.panel,heroLevel,target,values.mods);
      return {result,probability:branch.probability,labels:branch.applied.map(id=>labels.get(id)??'奇波增益')};
    });
    const damage=directPetExpectation(outcomes,1);
    if (record && !part.secondary) {
      const hits=direct.get(key)??[];
      hits.push({component:part,damage,outcomes});
      direct.set(key,hits);
    }
    return {damage,outcomes,panel:values.branches[0].panel,mods:values.mods};
  }
  function extras(key:string,panel:Record<string,number>,targetFor:(element:string)=>TargetProfile,mods:TeamMods,heroLevel:number,lost:number,tags:TargetTags|undefined,phase:ExtraPhase='all',at=impact) {
    const hits=direct.get(key);
    if (!hits?.length) return [];
    const last=hits[hits.length-1].component;
    const values=calculate(panel,targetFor(last.element),mods,tags,at);
    const branches=values.branches.map(b=>({...b,labels:b.applied.map(id=>labels.get(id)??'奇波增益')}));
    const result=secondaryParts(joint?last.nativeSkillId??skill:skill,traits,phase==='contact'?hits.slice(-1):hits,branches,heroLevel,targetFor,values.mods,1,0,phase,true);
    const execute=!joint&&program?.execute;
    if (execute) {
      const outcomes=values.branches.flatMap((b,i)=>{
        const component=executeComponent(skill,execute,last,lost,b.panel['1']);
        return component ? [{probability:b.probability,labels:branches[i].labels,result:computeDamage(component,b.panel,heroLevel,targetFor(component.element),values.mods)}] : [];
      });
      if (outcomes.length) result.unshift({component:outcomes[0].result.component,outcomes,damage:directPetExpectation(outcomes,1)});
    }
    return result;
  }
  return {strike,extras,direct,usesTags:sources.some(t=>readsTags(t.id))};
}
