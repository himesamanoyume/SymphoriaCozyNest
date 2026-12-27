import { eventNames } from '../combat/engine/conditionText';
import { createBattle, type Event, type Query, type Trigger } from '../combat/engine/events';
import { CATEGORY_ATTR, ELEMENT_ATTR, type TeamMods } from '../logic/damage';
import type { RotationCustomEffect as Effect, RotationEnemy } from './types';

// [显示名，面板字段，每一显示单位对应的底层数值]。按属性而非角色登记。
export const attributeKinds = {
  attack:['攻击力 +%', '1001',100], attackFlat:['固定攻击力','2001',1],
  defense:['防御力 +%', '1003',100], defenseFlat:['固定防御力','2003',1],
  health:['生命上限 +%', '1005',100], healthFlat:['固定生命上限','2005',1],
  criticalRate:['暴击率 +%', '7',100], criticalDamage:['暴击伤害 +%', '8',100],
  penetration:['防御穿透 +%', '29',100], penetrationFlat:['固定穿透','107',1],
  mastery:['强度 +%', '1229',100], masteryFlat:['固定强度','2229',1],
  overloadCritical:['超限会心 +%', '231',100], breakPower:['固定破韧值','230',1],
  recovery:['命中回能效率 +%', '105',100], elementDamage:['指定属性伤害 +%','element',100],
  basicDamage:['普攻伤害 +%', CATEGORY_ATTR.普攻,100], heavyDamage:['重击伤害 +%',CATEGORY_ATTR.重击,100],
  echoDamage:['星鸣技伤害 +%',CATEGORY_ATTR.星鸣技,100], jumpDamage:['跃击伤害 +%',CATEGORY_ATTR.跃击,100],
  ultimateDamage:['星决技伤害 +%',CATEGORY_ATTR.星决技,100],
} as const;
export type AttributeKind=keyof typeof attributeKinds;
export type EffectTrigger={
  event: Exclude<Event['kind'],'enter'|'inventory'|'broken'>;
  source?: 'leader'|'main'|'pet'|'summon'|'secondary'|number;
  action?: string; element?: string; damageType?: string; phase?:'enter'|'leave';
  cooldownMs?: number; independent?: boolean; perEvent?:number; perMark?:boolean;
  marks?:string; minimum?:number;
};
export const eventOptions = (Object.keys(eventNames) as Event['kind'][])
  .filter(k=>k!=='enter'&&k!=='inventory'&&k!=='broken')
  .map(value=>({value,label:({cast:'施放技能',petCast:'施放奇波特技',second:'每秒',critical:'暴击',fieldEnter:'初始或切换入场'} as Record<string,string>)[value]??eventNames[value]}));

export function effectQuery(t:EffectTrigger):Query {
  return {kind:t.event,action:t.action,element:t.element,damageType:t.damageType,target:t.phase,
    ...(typeof t.source==='number'?{owner:t.source}:t.source==='leader'?{controlled:true,actor:'main'}:{actor:t.source})};
}
export const customAttribute=(kind:Effect['kind'])=>Object.prototype.hasOwnProperty.call(attributeKinds,kind)?attributeKinds[kind as AttributeKind]:undefined;
export function effectValue(e:Effect, stacks:number) {
  const attribute=customAttribute(e.kind), value=e.value*stacks;
  if(attribute) {
    const [,id,scale]=attribute;
    return {attributes:{[id==='element'?ELEMENT_ATTR[e.element??'无']??'51':id]:value*scale}};
  }
  if(e.kind==='efficiency')return {efficiency:value};
  const mods:TeamMods={};
  if(e.kind==='overloadElement'||e.kind==='vulnerabilityElement'||e.kind==='resistanceReduction') mods[e.kind]={[e.element??'无']:value};
  else if(e.kind!=='abyss'&&e.kind!=='butterflyReduction')mods[e.kind as Exclude<keyof TeamMods,'overloadElement'|'vulnerabilityElement'|'resistanceReduction'>]=value;
  return {mods};
}

export function receives(e:Effect,owner:number,active:number,hero:boolean,enemy?:RotationEnemy) {
  if(e.condition==='broken'&&!enemy?.broken || e.condition==='intact'&&(!enemy?.canBreak||enemy.broken) ||
    e.condition==='enraged'&&!enemy?.enraged || e.condition==='boss'&&enemy?.category!=='Boss')return false;
  switch(e.scope) {
    case 'actor':return hero&&owner===e.actor;
    case 'leader':return hero&&owner===active;
    case 'heroes':return hero;
    case 'pets':return !hero;
    case 'target':return !!enemy;
    default:return true;
  }
}

/** 共用战斗状态机只接收原始事件一次，避免每名队员各叠一层。 */
export function compileCustomEffects(effects:Effect[]) {
  const entries=effects.filter(e=>e.kind!=='abyss'&&e.kind!=='butterflyReduction'&&Number.isFinite(e.value)&&e.value!==0);
  if(!entries.length)return;
  const critical=entries.filter(e=>e.trigger?.event==='critical');
  const regular=entries.filter(e=>e.trigger?.event!=='critical');
  const scoped=new Set<string>();
  const rules:Trigger[]=regular.map(({id,trigger:t,scope,durationMs,stacks})=>{
    if(scope==='target'&&t)scoped.add(id);
    const max=Math.max(1,Math.floor(stacks));
    return {id,on:t?effectQuery(t):{kind:'enter'},
      when:t?.marks?{marks:t.marks,atLeast:t.minimum??1}:undefined,
      limit:t?.cooldownMs?{cooldown:t.cooldownMs/1000}:undefined,
      actions:[{grant:{id,mode:'add',max,seconds:durationMs>0?durationMs/1000:undefined,independent:t?.independent},
        amount:!t?max:t.perMark?'event':Math.max(1,t.perEvent??1)}]};
  });
  const battle=createBattle(rules,undefined,undefined,undefined,scoped);
  battle.advance(0);
  battle.dispatch({kind:'enter',actor:'main'});
  const listens=new Set(rules.map(r=>r.on.kind));
  return {battle,regular,scoped,critical,listens,now:0};
}
