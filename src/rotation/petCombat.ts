import type { FactorDef, PetProfile } from '../logic/petBuild';
import type { DamageComponent } from '../logic/skills';
import type { TargetProfile, TeamMods } from '../logic/damage';
import { computeDamage, mergeTeamMods } from '../logic/damage';
import { resolvedAttributes } from '../logic/effects';
import { petEffectAt } from '../logic/petEffects';
import { executeComponent } from '../logic/petOutput';
import { addPetAttributes, openingBranches, priorTechnique, type PetOpening } from '../combat/rules/petOpening';
import { conditionalParts, petContactRules, techniqueTiming } from '../combat/rules/petHits';
import { techniqueFactor } from '../combat/rules/petFactors';
import { petPrograms } from '../combat/rules/petProgram';
import { petCondition } from '../combat/rules/petConditions';
import { afterHitTraits } from '../combat/formulas/petAfterHit';
import { petStates } from '../combat/rules/petStates';
import { directPetExpectation, secondaryParts, type PetPart } from '../combat/rules/petSecondary';
import type { RotationBuffTrigger, RotationSegment, RotationTriggeredBuff } from './types';

export interface PetCombat {
  skill: string;
  level: number;
  elements: string[];
  base: Record<string,number>;
  traits: PetProfile['traits'];
  factors: FactorDef[];
  opening: PetOpening;
}

export interface PetHistory {
  casts: number; last: number; contacts: number;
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
  cast:number;
}

export function timedTechnique(part:RotationSegment, time:number, targets:string[], cast:number):PetCycle|undefined {
  const timing=techniqueTiming(part.skillId,part.component);
  if (!timing) return;
  const {rounds,interval,offset}=timing;
  const hits=part.component.hits/rounds;
  if (!Number.isInteger(rounds)||rounds<1||!Number.isInteger(hits)||hits<1) throw Error('奇波特技的周期与命中数不符');
  const component={...part.component,hits,petSpend:undefined,petGain:undefined,requiredMarks:undefined};
  return {kind:'奇波周期',key:Symbol(),targets,cast,interval,rounds,round:0,next:time+offset+interval,
    action:{...part,component,parts:undefined,produce:{},consume:{},delayMs:0,durationMs:0,chainMs:0,cooldownMs:0,
      hitCooldownMs:undefined,energyCost:0,heals:false,requirePayment:false}};
}
export function prepareTechnique(config: PetCombat, history: PetHistory, start: number, parts: RotationSegment[], fateReady:boolean) {
  const program = petPrograms[config.skill]?.[config.level-1];
  if (!program) return parts;
  // 星光在战斗时钟每个20秒节点增加，释放清空，节点本身不重置。
  const starElapsed = (Math.floor(start/20000)-Math.floor(history.last/20000))*20;
  const components = conditionalParts(config.skill,program,parts.map(p=>p.component),{
    elapsed:start/1000,fateReady,followReady:history.casts>0 && history.casts<=4,
  },config.traits,starElapsed);
  return components.map((component,i)=>i<parts.length ? {...parts[i],component} : {
    ...parts[parts.length-1],component,componentKey:component.key,consume:{},produce:{},delayMs:0,
  });
}

/** 同组跨施放计层、到期及获得印记，交给排轴已有的限时状态表。 */
export function petCombatTriggers(owner:number, skillId:string, traits:PetProfile['traits'], factors:FactorDef[]) {
  const triggers:RotationTriggeredBuff[]=[];
  const hit:RotationBuffTrigger={on:'hit',skillId,directOnly:true,damageType:'normal'};
  const cast:RotationBuffTrigger={on:'petCast',skillId};
  const gain:RotationBuffTrigger={on:'gain',partyEvent:true};
  const add=(id:string,name:string,trigger:RotationBuffTrigger,attributes:Record<string,number>,seconds:number,maxStacks=1)=>{
    triggers.push({trigger,buff:{id:`petSelf:${owner}:${id}`,owner,scope:'pet',name,attributes,durationMs:seconds*1000,maxStacks}});
  };
  for (const source of [...traits,...factors]) {
    const {id}=source, name='title' in source ? source.title : source.name;
    const condition=petCondition(id);
    if (condition?.post && condition.postSeconds) add(id,name,{on:'petEnd',skillId},condition.post,condition.postSeconds);
    if (id==='531096') triggers.push({trigger:{on:'petKill'},buff:{id:`petSelf:${owner}:${id}`,owner,scope:'pet',name,
      mods:{allElement:petCondition(id,{defeatedEnemy:true})!.allElement},stackMode:'refresh'}});
    if (petContactRules.has(id)) {
      const effect=petEffectAt(id,1);
      if (!effect) continue;
      const attributes=resolvedAttributes(effect,{targetKind:'pet',targetElements:[],isSelf:true,sourceBase:{},sourceTotal:{}});
      const rule=effect.effects.find(e=>e.target.scope==='self');
      if (rule?.duration && Object.keys(attributes).length) add(id,name,hit,attributes,rule.duration,rule.maxStacks);
    }
    if (id==='5101601') add(id,name,{on:'petEnd',skillId},{1001:170},30,6);
    if (id==='5101620') add(id,name,{...gain,element:'雷'},{7:240},20,3);
    if (id==='5101512') add(id,name,{...gain,element:'水'},{1001:100,222:300},16,5);
    if (id==='5101639') add(id,name,{...gain,element:'冰'},{1001:100},40,6);
    if (id==='536027') add(id,name,hit,{222:300},10,5);
    if ('title' in source) continue;
    const factor=techniqueFactor([source],{mark:true,thunder:true,ailment:false});
    if (!factor) continue;
    if (factor.limit===20) add(id,name,hit,{1001:factor.attack(1)!},16,20);
    if (factor.limit===10) add(id,name,{...hit,hitsEvery:10},{1001:factor.attack(10)!},8);
    if (factor.opening && id==='536005') add(id,name,cast,factor.opening,30,5);
    if (factor.opening && id==='536016') add(id,name,{...gain,element:'雷'},factor.opening,16);
    if (factor.opening && /^53205[345]$/.test(id)) add(id,name,gain,factor.opening,15);
  }
  const state=petStates[skillId];
  if (state?.target==='enemy') triggers.push({trigger:{...hit,lastDirect:state.trigger==='slam'},buff:{
    id:`petStagger:${owner}:${skillId}`,name:`${state.element ? `${state.element}属性` : ''}架势被破坏效率`,scope:'enemy',owner,
    group:`stagger:pet:${state.element??'*'}`,stagger:{percent:state.percent,element:state.element},durationMs:state.seconds*1000,
  }});
  if (state?.attribute==='overloadStrength') add(skillId,'超限强度提高',{on:'petEnd',skillId},{1229:state.percent*100},state.seconds);
  if (skillId==='50005601') add(skillId,'疾风圣羽',{...hit,petStage:0,stageEnd:true},{7:500},16);
  if (['50013001','50013101'].includes(skillId)) add(skillId,'暴击伤害提高',{...hit,firstGroupEnd:true},{8:450},16);
  if (['50030501','50030601'].includes(skillId)) add(skillId,'风舞',{...hit,petStage:0,stageEnd:true},{1001:120},16,10);
  return triggers;
}

/** 对每个目标保留本次特技的直接命中，概率分支沿用毕业搭配的逐分支面板与抽取上限。 */
export function techniqueRoll(config:PetCombat, history:PetHistory, start:number, marks:Record<string,number>) {
  const {skill,level,traits,base,factors,opening}=config;
  const facts={elapsed:start/1000,priorTechniques:history.casts};
  const sources=[...traits,...factors].filter(s=>s.id!=='5101601');
  const labels=new Map(sources.map(s=>[s.id,'title' in s?s.title:s.name]));
  const direct=new Map<string,PetPart[]>();
  const program=petPrograms[skill]?.[level-1];
  const source=petEffectAt(skill,level);
  const calculate=(panel:Record<string,number>,target:TargetProfile,mods:TeamMods,ailments:string[])=>{
    const total={...panel};
    const factor=techniqueFactor(factors.filter(f=>f.id!=='536005'),{mark:false,thunder:false,ailment:!!ailments.length},facts);
    if (factor?.opening) addPetAttributes(total,base,factor.opening);
    const prior=priorTechnique(traits.filter(t=>['5101616','5101209','5101615'].includes(t.id)),marks,ailments);
    if (prior) addPetAttributes(total,base,prior.attributes);
    if (source && !petContactRules.has(skill)) addPetAttributes(total,base,resolvedAttributes(source,{
      targetKind:'pet',isSelf:true,targetElements:config.elements,sourceBase:base,sourceTotal:panel,
    }));
    const {branches,allElement}=openingBranches(total,base,sources,{...opening,facts},target);
    return {branches,mods:mergeTeamMods(mods,{allElement,overloadDamage:factor?.overload(target)})};
  };
  function strike(key:string,part:DamageComponent,panel:Record<string,number>,target:TargetProfile,mods:TeamMods,heroLevel:number,ailments:string[],contacts:number) {
    const values=calculate(panel,target,mods,ailments);
    const outcomes=values.branches.map(branch=>{
      if (!part.secondary && skill==='50075503' && source) addPetAttributes(branch.panel,base,resolvedAttributes(source,{
        targetKind:'pet',isSelf:true,targetElements:config.elements,sourceBase:base,sourceTotal:panel,layers:contacts,
      }));
      const result=computeDamage(part,branch.panel,heroLevel,target,values.mods);
      return {result,probability:branch.probability,labels:branch.applied.map(id=>labels.get(id)??'奇波增益')};
    });
    const damage=directPetExpectation(outcomes,1);
    if (!part.secondary) {
      const hits=direct.get(key)??[];
      hits.push({component:part,damage,outcomes});
      direct.set(key,hits);
    }
    return {damage,outcomes,panel:values.branches[0].panel,mods:values.mods};
  }
  function extras(key:string,panel:Record<string,number>,targetFor:(element:string)=>TargetProfile,mods:TeamMods,heroLevel:number,lost:number,ailments:string[]) {
    const hits=direct.get(key);
    if (!hits?.length) return [];
    const last=hits[hits.length-1].component;
    const values=calculate(panel,targetFor(last.element),mods,ailments);
    const result=secondaryParts(skill,traits,hits,values.branches,heroLevel,targetFor,values.mods,1);
    const execute=program?.execute;
    if (execute) {
      const outcomes=values.branches.flatMap((b,i)=>{
        const component=executeComponent(skill,execute,last,lost,b.panel['1']);
        return component ? [{probability:b.probability,labels:hits[0].outcomes[i].labels,result:computeDamage(component,b.panel,heroLevel,targetFor(component.element),values.mods)}] : [];
      });
      if (outcomes.length) result.unshift({component:outcomes[0].result.component,outcomes,damage:Math.round(outcomes.reduce((sum,b)=>sum+b.result.expected*b.probability,0))});
    }
    return result;
  }
  return {strike,extras,direct};
}
