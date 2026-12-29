// node node_modules/vite-node/vite-node.mjs scripts/client/mechanism-audit.ts
// 从恢复副本反查运行输入。只在对应字段上给出验证结论；无轨道/多分支不自动按零命中处理。
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {sourceTables,collectMechanisms} from './mechanism-source.mjs';
import {combatSource} from './combat-source.mjs';
import {resolveHeroFormula} from '../../src/combat/formulas/hero';
import {compileSkills} from '../../src/combat/axisCompiler';
import type {DamageComponent} from '../../src/logic/skills';
import {assembleTeam,targetWave,type Catalog} from './rotation-execution';
import {simulateRotation} from '../../src/rotation/engine';
import {petHealFrames,petShieldFrames,supportFrames} from '../../src/rotation/contacts';
import {misaLeaveHeals} from '../../src/combat/formulas/healing';
import {delayedCast} from '../../src/rotation/replay';
import {solveRotation} from '../../src/rotation/solve';
import {computeDamage,DEFAULT_TARGET,enemyBreakBonus} from '../../src/logic/damage';
import {executeComponent} from '../../src/logic/petOutput';
import {heatRoutes,petPrograms} from '../../src/combat/rules/petProgram';
import {ailmentContacts,cycleFrames,petPaymentContacts,techniqueParts} from '../../src/combat/rules/petHits';
import {openingClock} from '../../src/combat/rules/petTiming';
import {triggerCount} from '../../src/combat/rules/petConditions';
import {leechDisabled} from '../../src/combat/formulas/petAfterHit';
import {petTimings} from '../../src/data/combatRules';
import {petTechniques} from '../../src/logic/team';
import {bleedTiming,contactDots} from '../../src/combat/rules/petSecondary';
import {insightChance} from '../../src/combat/rules/petOpening';
import {bridgeWindows,contactFrames,damageTags} from '../../src/data/combatRules';
import {packPanel} from '../../src/logic/damageBatch';
import {petEffectAt} from '../../src/logic/petEffects';
import {resolveAmount,resolvedVulnerability} from '../../src/logic/effects';
import {mainSkillProgram} from '../../src/combat/rules/mainSkills';
import {willProgram} from '../../src/combat/rules/will';
import {defaultPetBuild,mutableFactors,shinyFactors} from '../../src/logic/petBuild';
import {valuesFor} from '../../src/combat/rules/values';
import manifest from '../../src/data/combat-manifest.json';
import rules from '../../src/data/combat-rules.json';

const read=(p:string)=>JSON.parse(readFileSync(p,'utf8'));
const asset=(name:string)=>read(`public/data/${name}.json`);
const cn=(name:string):Record<string,string|number>[]=>read(`${process.env.SYMPHORIA_CN_DIR??`tmp/cn-${combatSource.cn}`}/tables/${name}.json`).rows;
const db=sourceTables(combatSource.directory);
const raw=collectMechanisms(db);
const formulas=asset('hero-formulas');
const catalog:Catalog={heroes:asset('hero-skills'),pets:asset('pet-skills'),builds:asset('pet-builds'),data:asset('rotation'),
  loadout:asset('loadout'),souls:asset('soulessence'),bundle:{formulas,local:asset('hero-damage-local'),attrs:asset('hero-element-attrs'),
    names:asset('hero-element-names'),tree:asset('hero-skill-tree')}};
const data=catalog.data;
const errors:string[]=[];
const verify=(test:boolean,where:string)=>{if(!test) errors.push(where);};
const values=(s:string,sep:string)=>Object.fromEntries(s.split('|').filter(Boolean).map(v=>{const [k,n]=v.split(sep);return [k,+n];}));
const nums=(s:string):number[]=>(s.match(/-?\d+/g)??[]).map(Number);
const unique=<T>(a:T[])=>[...new Set(a)];
const group=<T>(rows:T[],key:(v:T)=>string)=>{
  const map=new Map<string,T[]>();
  for(const v of rows){const k=key(v);if(!map.has(k))map.set(k,[]);map.get(k)!.push(v);}
  return map;
};
const distribution=<T>(rows:T[],key:(v:T)=>string)=>Object.fromEntries([...group(rows,key)].map(([k,v])=>[k,v.length]));
verify(raw.row===combatSource.precisionRows && raw.slotCount===combatSource.slots,'精度分母');
verify(same([...raw.heroes].sort(),Object.keys(catalog.heroes).sort()),'角色名册');
verify(same(raw.techniques.map(String).sort(),Object.keys(data.petTechniques!).sort()),'奇波特技名册');
verify(same(raw.joint.map(String).sort(),Object.keys(data.joint!.skills).sort()),'奇波合击名册');
const configs=new Map<number,{el:number;params:number[];formula:number;type:number;weak:number;sp:number[]}>();
const penetrationByElement=new Map<number,number>();
const oneBreak=new Map<number,boolean>();
for(const [row,id,...fields] of db.rows('element-config')) {
  const cell=(name:string)=>fields.find(s=>s.startsWith(`get_${name}=`))?.slice(name.length+5)??'';
  if(cell('isValidConfig')!=='true'||cell('elementConfigId')!==id) continue;
  if(cell('useOneBreak')!=='') {
    const value=cell('useOneBreak')==='true';
    verify(!oneBreak.has(+id)||oneBreak.get(+id)===value,`跨档单次击破 ${id}`);
    oneBreak.set(+id,value);
  }
  if(cell('armerPenetration')!=='') {
    const bp=+cell('armerPenetration');
    verify(!penetrationByElement.has(+id)||penetrationByElement.get(+id)===bp,`跨档穿透 ${id}`);
    penetrationByElement.set(+id,bp);
  }
  configs.set(+row,{el:+id,params:nums(cell('functionParams')),formula:Number(/get_function_2=(\d+)/.exec(cell('formulaParams'))?.[1]),
    type:+cell('damageType'),weak:+cell('weakBreakDamageRate'),sp:['recoverSP','petRecoverSP','recoverInterval'].map(k=>+cell(k))});
}
const pcFormula=db.table('elementFormula');
verify([...oneBreak.values()].filter(Boolean).length===243,'单次击破总数');
verify(data.oneBreak?.length===238 && data.oneBreak.every(el=>oneBreak.get(el)===true) &&
  Object.values(data.joint!.skills).every(spec=>data.oneBreak!.includes(spec.elementId)) &&
  data.oneBreak.includes(107001148) && !data.oneBreak.includes(107001244),'排轴单次击破标志');
for(const [skill,spec] of Object.entries(data.joint!.skills)) {
  verify(penetrationByElement.get(spec.elementId)===(spec.penetrationBp??-1),`合击穿透 ${skill}`);
  verify(oneBreak.get(spec.elementId)===true,`合击单次击破 ${skill}`);
}
verify(Object.values(data.joint!.skills).filter(s=>s.penetrationBp===0).length===49,'固定零穿透合击');
for(const row of cn('element_formula')) verify(pcFormula.get(+row.id)?.functionOutput===row.functionOutput,`公式 ${row.id}`);
const levelReport={raw:0,linked:0,checks:0,unresolved:new Set<number>(),outside:0};
const levels=cn('skillsub_ele_value'), levelIndex=new Map(levels.map(x=>[+x.id,x]));
const references=new Set<string>(), resourceElements=new Set<number>(),ratios=new Map<string,number>();
for(const [row,skill,el,lv,duration,state,params] of db.rows('skill-element-values')) {
  levelReport.raw++;
  const record=levelIndex.get(+row),key=`${skill}:${lv}:${el}`;
  verify(!!record && +record.skillId===+skill && +record.level===+lv && +record.elementId===+el && +record.overrideDuration===+duration &&
    same(values(String(record.valueParam),'#'),values(params.replaceAll(';','|'),'=')),`双端等级 ${row}/${key}`);
  if(!record) continue;
  const cfg=configs.get(+row);
  if(cfg && cfg.el===+el && [1,2,6,7].includes(cfg.type)) references.add(`${skill}:${el}`);
  if(cfg && (raw.groups[skill]==='hero'||raw.groups[skill]==='joint'||raw.groups[skill]==='technique') &&
    (data.weakBreak[el]!==undefined || data.recovery?.[el]!==undefined)) {
    verify((data.weakBreak[el]??0)===cfg.weak,`削韧 ${key}`);
    if(cfg.sp[0] || cfg.sp[1] || data.recovery?.[el]) verify(same(data.recovery?.[el],cfg.sp),`回能 ${key}`);
    resourceElements.add(+el);
  }
  if(!['hero','field'].includes(raw.groups[skill]) && !formulas.overrides[key]) {levelReport.outside++;continue;}
  if(!formulas.overrides[key]) {verify(false,`未导入 ${key}`);continue;}
  levelReport.linked++;
  if(!cfg || !cfg.formula || state!=='OK') {levelReport.unresolved.add(+el);continue;}
  const overrides=values(String(record.valueParam),'#');
  const n=(slot:number)=>overrides[slot]??cfg.params[slot-1];
  for(let grade=0;grade<=6;grade++) {
    const actual=resolveHeroFormula(formulas,{skillId:skill,level:+lv,elementId:+el},grade);
    const basis=cfg.formula===23?'DEF':[104,2053].includes(cfg.formula)?'MAXHP':'ATK';
    const bonus=cfg.formula===2?((grade>=1?n(17):0)+(grade>=2?n(18):0)+(grade>=4?n(19):0)+(grade>=6?n(21):0)):0;
    const ratio=n(1)/100*(1+bonus/10000);
    ratios.set(`${key}:${grade}`,ratio);
    verify(cfg.el===+el && [2,23,101,104,2053].includes(cfg.formula) && actual?.basis===basis && Math.abs(actual.ratio-ratio)<1e-8 &&
      actual.evidence.formula===cfg.formula && actual.evidence.rows.includes(+row),`独立反算 ${key} 弦${grade}`);
    levelReport.checks++;
  }
}
verify(levelReport.raw===levels.length && levelReport.linked===Object.keys(formulas.overrides).length,'等级总数');
const logic=db.table('skillsubLogic'),cnLogic=new Map(cn('skillsub_logic').map(r=>[+r.skillId,r]));
const resources=[...raw.playable,...raw.techniques,...raw.joint].map(id=>{
  const row=logic.get(id)!,other=cnLogic.get(id)!;
  const cost=+row.spCost,cd=+row.coolDown;
  verify(+other.spCost===cost && +other.coolDown===cd,`双端费用 ${id}`);
  if(raw.techniques.includes(id)) {
    const pet=data.petEnergy![id];
    verify(pet.cooldownMs===cd && pet.max===+other.kiBoSpMax && pet.initial===+other.kiBoInitialSp && pet.cost===+other.kiBoSpMax*cost/100,`奇波资源 ${id}`);
  } else if(raw.joint.includes(id)) verify(data.joint!.skills[id].cooldownMs===cd,`合击 ${id}`);
  else {
    const h=(rules.heroCosts as Record<string,{energyCost:number;cooldownMs:number;charges?:number}>)[id];
    verify(h.energyCost===cost && h.cooldownMs===cd && (h.charges??1)===Math.max(1,+other.coolDownCount),`角色费用 ${id}`);
  }
  return {id,cost,cd};
});
const template=db.table('template-value'),units=new Map(cn('unit_property').map(x=>[+x.id,+x.baseAttributeId]));
const elementsPC=new Map([...db.table('elementType').values()].map(row=>[+row.id,row])),elementNames='无火风地木冰水雷光暗';
const restraintChecks=cn('element_type').map(r=>{
  const pc=elementsPC.get(+r.id)!,ordinary=values(String(r.restraint),'#'),special=values(String(r.kiboRestraint),'#');
  for(const key of ['restraint','kiboRestraint'])verify(pc[key]==='['+String(r[key]).split('|').map(v=>'['+v.replace('#','|')+']').join('|')+']',`双端克制表 ${r.id} ${key}`);
  const expected=(rules.restraint as Record<string,Record<string,number>>)[elementNames[+r.id]];
  verify(Object.keys(ordinary).length===10&&Object.entries(ordinary).every(([id,n])=>expected[elementNames[+id]]===n&&special[id]===n/2500*3300),`普通与特殊克制 ${r.id}`);
  return {id:+r.id,ordinary,special};
});
verify(restraintChecks.length===10&&elementsPC.size===10,'克制表行数');
const cnAttributes=new Map(cn('template_value').map(x=>[+x.id,values(String(x.baseAttribute),'#')]));
const criticalFields=['CRI','CRI_DMG','CRI_SUFFERDMGDOWN','CRI_DEFENSE','MASTERY_INC'];
const pcCombatFields=[...db.table('battleInfo').values()];
for(const [i,attrID] of criticalFields.entries()){
  const id=[7,8,101,102,231][i],ratio=[0,1,1,0,0][i];
  const matches=(r:Record<string,string|number>)=>r.attrID===attrID&&+r.attrVal===id&&+r.isCalRatio===ratio&&(i<2||+r.attrDefault===0);
  verify(pcCombatFields.some(matches)&&cn('battle_info').some(matches),`暴击字段单位 ${attrID}`);
}
const criticalDefense=raw.inventory.filter(t=>[101,102].includes(t.attr)||t.changes?.some((v:{attr:number})=>[101,102].includes(v.attr)));
verify(same(criticalDefense.map(t=>t.el).sort((a,b)=>a-b),[5102014,51020058,510131002]),'抗暴变化来源');
for (const [key,row] of template) {
  const id=Number(key),attrs=cnAttributes.get(id)!,pc=values(row.baseAttribute,'#');
  verify(!pc[232]&&!pc[233]&&!attrs[232]&&!attrs[233],`克制额外初值 ${id}`);
  verify(!pc[101]&&!pc[102]&&!attrs[101]&&!attrs[102],`抗暴额外初值 ${id}`);
}
verify(!raw.inventory.some(t=>[232,233].includes(t.attr)||t.changes?.some((v:{attr:number})=>[232,233].includes(v.attr))),'额外克制属性注入');
const difficulty=cn('template_difficulty').filter(x=>+x.difficulty===1001&&+x.level<=110);
const missing:number[]=[],enemies=new Map<number,number[][]>(asset('enemies').map((x:{id:string;levels:number[][]})=>[+x.id,x.levels]));
let curves=0;
const enemySource=db.table('enemy');
// 包配置只决定候选曲线。模式 1 还需要当前战斗的运行时开关，不能从敌人名推导。
const packs=db.table('enemyPack'),packRows=cn('enemy_pack');
const dynamicSteps=Array.from({length:10},(_,i)=>[i+1,(i+1)*6000]);
verify(packs.size===packRows.length,'敌人包总数');
for(const row of packRows) {
  const pc=packs.get(+row.id),mode=+row.EnableDynamicToughness;
  const steps=mode===1?dynamicSteps:[];
  verify(!!pc && +pc.enemyId===+row.enemyId && +pc.enableDynamicToughness===mode && [0,1].includes(mode) &&
    pc.nmax===`{${steps.map(pair=>pair.join('=')).join(',')}}` && row.Nmax===steps.map(pair=>pair.join('#')).join('|') &&
    pc.resetPolicy==='[]' && !row.ResetPolicy,`动态架势包 ${row.id}`);
}
const packsByEnemy=group(packRows,row=>String(row.enemyId));
const dynamicTargets=cn('enemy').filter(e=>enemies.has(+e.id)&&enemySource.get(+e.id)?.isCanBreak==='true').map(e=>({
  id:+e.id,modes:unique((packsByEnemy.get(String(e.id))??[]).map(p=>+p.EnableDynamicToughness)).sort(),
}));
const scenes=cn('scene_mode'),multiplayer=scenes.filter(s=>+s.isMultiPlay===1).map(s=>+s.id);
verify(scenes.length===34&&same(multiplayer,[2,8,11,13,20,21,22,24,25])&&same(data.dynamicToughness?.multiplayer,multiplayer)&&
  same(data.dynamicToughness?.growthBp,dynamicSteps.map(x=>x[1])),'场景多人标志与动态上限');
for(const {id,modes} of dynamicTargets) {
  const phase=data.enemyPhases![id],packs=packsByEnemy.get(String(id))??[];
  verify(phase.preBreakBp===Number(enemySource.get(id)?.breakPoint)&&[2500,2750].includes(phase.preBreakBp),`预破阈值 ${id}`);
  verify((phase.dynamicPacks==='all')===(modes.length===1&&modes[0]===1)&&packs.every(p=>
    (phase.dynamicPacks==='all'||!!phase.dynamicPacks?.includes(+p.id))===(+p.EnableDynamicToughness===1)),`动态架势包归属 ${id}`);
}
const dynamicToughness={multiplayer,steps:dynamicSteps,packages:distribution(packRows,p=>String(p.EnableDynamicToughness)),
  targets:distribution(dynamicTargets,t=>t.modes.join(',')||'无包'),records:dynamicTargets};
const enemyRecords=cn('enemy').map(e=>{
  const id=+e.id,phase=data.enemyPhases![id],hp=nums(String(e.hpIndex)),points=nums(String(e.kinsAtkPoint));
  const pc=enemySource.get(id),collision=+e.collisionType,worldCollision=+e.worldCollisionType;
  verify(!!pc && +pc.collisionType===collision && +pc.worldCollisionType===worldCollision,`敌人碰撞类型 ${id}`);
  const property=units.get(+e.propertyId)??+e.propertyId,base=template.get(property);
  verify(same(phase.hpBars,hp.length?hp:[1]) && same(phase.joint?.points??[],base?points:[]),`首领节点 ${id}`);
  const thresholds=hp.slice(1).map((_,i)=>Math.round(1e4*hp.slice(i+1).reduce((a,b)=>a+b,0)/hp.reduce((a,b)=>a+b,0))/1e4);
  verify(same(phase.rageStages.filter(s=>s.trigger==='bar').map(s=>s.thresholdRatio),thresholds),`换血条 ${id}`);
  if(!base) missing.push(id);
  else {
    const attrs=values(base.baseAttribute,'#');
    const breakable=enemySource.get(id)?.isCanBreak==='true';
    verify(breakable===(+e.hpBarWeakness===1),`架势条开关 ${id}`);
    if(breakable) verify([217,218,219,220].every(k=>attrs[k]===cnAttributes.get(property)?.[k]) &&
      same(phase.recovery,{delayMs:attrs[217],rateBp:attrs[218],endMs:attrs[220]}) &&
      +e.kinsHitTime===1000 && +enemySource.get(id)!.kinsHitTime===1000,`架势延迟、速率、回填、结束和合击受击时间 ${id}`);
    if(breakable) for(const k of [202,205,206,207,208,209,210,211,212,213,214,215,216]) {
      verify(attrs[k]===cnAttributes.get(property)?.[k] && attrs[k]===(k>=215?-1:10000),`削韧倍率和上下限 ${id}/${k}`);
    }
    verify(attrs[221]===5000 && attrs[221]===cnAttributes.get(property)?.[221] && enemyBreakBonus===attrs[221]/100 &&
      !attrs[234] && !cnAttributes.get(property)?.[234] && !!phase.breakDurationMs,`破架势基础倍率 ${id}/${property}`);
    verify((phase.breakDurationMs??0)===(attrs[219]||0)&&(!points.length||phase.joint?.toughnessRate===attrs[224]),`架势 ${id}`);
    const curve=enemies.get(id);
    for(const row of difficulty.filter(r=>r.type===e.enemyType)) {
      const grow=values(template.get(+row.baseAttribute)!.baseAttribute,'#');
      const round=(k:number)=>Math.floor((attrs[k]*grow[k]+5000)/10000);
      const canBreak=enemySource.get(id)?.isCanBreak==='true';
      const ceiling=canBreak?round(201):0;
      verify(attrs[201]===cnAttributes.get(property)?.[201]&&grow[201]===cnAttributes.get(+row.baseAttribute)?.[201]&&
        (!canBreak||ceiling>0)&&same(curve?.[+row.level-1],[+row.level,round(3),round(5),ceiling]),`防御生命架势 ${id}/${row.level}`);curves++;
    }
  }
  return {id,property,points,thresholds,collision,worldCollision,recovery:phase.recovery,excluded:!base?'缺属性模板，原始合击节点不可用':undefined};
});
const usableEnemies=enemyRecords.filter(r=>!r.excluded).map(r=>r.id);
verify(same(missing.slice().sort(),[320001,320002,320003]) && curves===usableEnemies.length*110 &&
  same(new Set(usableEnemies),new Set(enemies.keys()))&&asset('enemies').length===usableEnemies.length,'敌人可用名册');
const active=(skill:number)=>['hero','technique','joint','field'].includes(raw.groups[skill]);
const direct=group(raw.tracks.filter(t=>active(t.skill)&&references.has(`${t.skill}:${t.el}`)&&t.enabled&&t.group===0),t=>`${t.skill}:${t.el}`);
const compiled=new Map<string,Set<number>>();
const object=(el:number)=>raw.inventory.find(e=>e.el===el)!;
type Ref=typeof raw.tracks[number];
const refs=(el:number,skill:number,player:number):Ref[]=>object(el).refs.filter((r:Ref)=>r.enabled&&r.skill===skill&&r.player===player);
const areaClocks=[...group(raw.inventory.filter(t=>t.type==='ConfigTAreaElementParams'),t=>String(t.el)).values()].map(rows=>{
  const {el,areaMs,checkMs,onEnter,radius,areaTarget}=rows[0];
  verify(rows.every(t=>same([t.areaMs,t.checkMs,t.onEnter,t.radius,t.areaTarget],[areaMs,checkMs,onEnter,radius,areaTarget]))&&
    +checkMs>0&&(+areaMs===-1||+areaMs>0)&&['true','false'].includes(onEnter),`范围时钟 ${el}`);
  return {el,ms:+areaMs,interval:+checkMs,onEnter:onEnter==='true',radius:+radius,target:+areaTarget,rows:rows.map(t=>t.row)};
});
verify(areaClocks.length===43&&same(areaClocks.filter(t=>[199008312,500537001].includes(t.el)).sort((a,b)=>a.el-b.el)
  .map(t=>[t.el,t.ms,t.interval,t.onEnter,t.radius,t.target]),[[199008312,10000,500,false,8.5,2],[500537001,7600,500,false,12,16805130]]),'法阵、丰收领域首检及续检配置');
const fieldPower=object(199008313);
verify(fieldPower.path.endsWith('.get_ElementAddListWithoutDelete[0].get_ElementParamsUID.resolved.view')&&
  same([fieldPower.attr,fieldPower.mode,fieldPower.formula,fieldPower.params[0],fieldPower.time],[229,'2',3,600,'10000']),'法阵独立留存强度');
verify([500537001,500537005,500537002,500537009,500537004].every((el,i)=>refs(el,50053701,0).some(t=>
  t.frame===122&&t.slot===5&&t.route==='get_elementDataList[0]'+(i?`.resolved.view.get_ElementAddListWithDelete[${i-1}].get_ElementParamsUID`:'')))&&
  object(500537002).formula===2053&&[500537009,500537004].every((el,i)=>object(el).formula===2073&&object(el).attr===(i?1:3)&&object(el).time==='-1'),'丰收领域治疗与随领域清除的防御、攻击');
// 先按客户端配置编号核对副本，再统计；时间哨兵先于毫秒换算。子属性仍可被父对象清除。
const effectClocks=['ConfigTBuffElementParams','ConfigTChangePropertyElementParams'].map(type=>{
  const byId=group(raw.inventory.filter(t=>t.type===type),t=>String(t.el));
  const elements=[...byId.values()].map(rows=>{
    const {el,time,combine,max,pauseOnLeave}=rows[0];
    verify(rows.every(t=>same([t.time,t.combine,t.max,t.pauseOnLeave],[time,combine,max,pauseOnLeave])),`效果时钟副本 ${el}`);
    return {el,ms:+time,combine:+combine,max:+max,pauseOnLeave,rows:rows.map(t=>t.row)};
  });
  const permanent=elements.filter(t=>t.ms===-1||t.ms===114514);
  const timed=elements.filter(t=>t.ms>0&&t.ms!==114514);
  const sentinel=permanent.filter(t=>t.ms===114514);
  const buff=type==='ConfigTBuffElementParams';
  verify(elements.length===(buff?736:1982)&&sentinel.length===10&&permanent.length===(buff?219:889)&&
    elements.every(t=>Number.isFinite(t.ms)&&(!buff||t.pauseOnLeave==='false')),`时钟、永久或离场暂停 ${type}`);
  return {type,count:elements.length,permanent:permanent.length,sentinel,timed:timed.length,independent:elements.filter(e=>e.combine===1&&e.max>1),
    timedModes:distribution(timed,t=>String(t.combine)),pauseOnLeave:buff?elements.filter(t=>t.pauseOnLeave==='true').length:undefined};
});
verify(object(107001046).time==='12000'&&object(107001048).time==='114514'&&refs(107001048,48004301,0).some(t=>
  t.route.endsWith('.get_injectElementDataList[0]'))&&object(109002400).time==='114514'&&
  object(500098013).time==='114514'&&!object(500098013).refs.some((t:Ref)=>t.enabled&&t.skill===50009801)&&
  object(500098015).time==='16000'&&refs(500098015,50009801,0).some(t=>t.frame===19),'永久子属性与实际父节点');
type PropertyChange={row:number;attr:number;formula:number;params?:number[]};
const nestedProperties=raw.inventory.filter(x=>x.changeCount||x.changes?.length).map(({el,row,time,baseInts,params,changes,changeCount})=>
  ({el,row,time,gate:baseInts?.[0],grade:params?.[11],changeCount,changes:(changes??[]) as PropertyChange[]}));
for(const [el,first,value,gate,grade] of [[199001217,61,-1000,107215,4],[199001267,61,-2000,107214,4],[199001266,51,1500,107214,2]]) {
  const effect=nestedProperties.find(x=>x.el===el);
  verify(!!effect&&+effect.time===24000&&effect.gate===gate&&effect.grade===grade&&effect.changes.length===10&&
    Array.from(effect.changes).every((c,i)=>c?.attr===first+i&&c.formula===5&&c.params?.[0]===value),`星临者嵌套属性 ${el}`);
}
verify(pcFormula.get(5)?.functionOutput==='A'&&pcFormula.get(107215)?.functionOutput==='IF(source.HERO_GRADE<L,1,0)'&&
  pcFormula.get(107214)?.functionOutput==='IF(source.HERO_GRADE>=L,1,0)','星临者定弦与常数公式');
for(const skill of [19900112,19900212]) {
  const hits=raw.tracks.filter(t=>t.enabled&&t.skill===skill&&t.player===0&&t.group===0);
  const start=refs(199001266,skill,0);
  verify(start.length===1&&start[0].frame===0&&hits.length===27&&hits.every((t,i)=>t.frame===16+6*Math.floor(i/3)&&
    (i%3===0?object(t.el).type==='ConfigTDamageElementParams':t.el===(i%3===1?199001217:199001267))),`星鸣伤害与减抗顺序 ${skill}`);
}
const prankSelection=[533802003,533802004,533802002].map((el,i)=>{
  const {path,row,attr,time,params}=object(el);
  verify(path.includes(`get_triggerDataList[${i}].get_triggerEffectList[0]`)&&+time===10000&&attr===[3,3,62][i]&&params[0]===[-70,-200,-100][i],`捣蛋鬼资源分支 ${el}`);
  return {el,path,row,attr,time,value:params[0]};
});
verify(refs(533802001,533802,0).length===1&&refs(533802005,533802,0).some(r=>r.route.endsWith('get_triggerEffectList[0].get_targetElementUID')),'捣蛋鬼触发选择器');
const heavyChecks:{id:string;grade:number;lv:number;hits:number}[]=[];
const release=Math.max(...refs(112001169,11200110,3).map(r=>r.frame));
verify(release===92 && raw.bridges.some(r=>r.enabled&&r.skill===11200110&&r.player===3&&r.target===11200141&&r.index===3&&r.frame<=release&&release<r.end),'满蓄松键窗口');
const heavyLinks=raw.bridges.filter(t=>t.enabled&&t.skill===11200112&&t.target===11200110);
verify(same(heavyLinks.map(t=>[t.frame,t.end,t.group,t.index,t.offset]),[[67,298,10,1,0],[67,298,11,4,0]])&&
  object(112001280).firstSkill==='11200112'&&object(112001280).whitelist==='1025','姬瑟贝露星鸣直连重击与基础白名单');
verify(pcFormula.get(1007)?.functionOutput==='IF(self.ELEMENT_LAYERS[J]>K,G,0)'&&object(112001267).condition===1007&&
  object(112001267).params[9]===112001132&&object(112001267).params[0]===-3&&object(112001267).formula===5&&
  refs(112001132,11200161,0)[0].frame===0&&object(112001132).time==='-1'&&object(112001287).time==='12000'&&
  object(112001256).attr===222&&object(112001256).params[0]===3000&&refs(112001256,11200141,1)[0].route.includes('get_injectElementDataList'),
  '满蓄减秒的天赋标记和怪力子属性');
for(const [player,first,frame,grant,root] of [[1,112001207,21,45,112001305],[3,112001190,19,32,112001264]]) {
  const own=(el:number,f:number)=>refs(el,11200141,player).filter(t=>t.frame===f&&t.route==='get_toOwnElementBaseDatas[0]');
  verify(own(112001267,frame).length===1&&own(112001267,frame)[0].slot===refs(first,11200141,player)[0].slot&&
    own(112001287,grant).length===1&&own(112001287,grant)[0].slot===refs(root,11200141,player)[0].slot,`释放减秒和怪力两次注入 ${player}`);
  const trigger=player===1?112001166:112001184,at=player===1?99:97;
  verify([player,player+1].every(p=>refs(trigger,11200110,p)[0].frame===at&&refs(trigger+1,11200110,p)[0].frame===at)&&
    raw.triggerSkills.some(t=>t.skill===11200110&&t.target===11200141&&t.param3===player&&t.path.startsWith(object(trigger).path+'.'))&&
    raw.conditions.some(t=>t.skill===11200110&&t.path.startsWith(object(trigger).path+'.')&&same(t.params,[7,trigger+1,0,0])),`持续长按自动跳转 ${player}`);
}
verify(raw.bridges.some(r=>r.skill===11200113&&r.target===11200110&&r.offset===8)&&
  !bridgeWindows['11200113']?.some(w=>w.target==='11200110'),'星决重击偏移不可作零帧衔接');
function checkHeavy(id:string,grade:number,lv:number,damage:DamageComponent[]) {
  const abby=id==='107003';
  const actual=damage.filter(d=>abby?d.castGroup==='10700301:3':d.key==='11200101:4').flatMap(d=>d.nativeHits??[]);
  const groups=abby?[[10700310,107003042,10],[10700310,107003154,6],[10700310,107003125,4]]:
    [[11200110,112001180,1],[11200110,112001169,8],[11200141,112001190,1],[11200141,112001264,1],[11200141,112001196,2]];
  const expected=groups.flatMap(([skill,el,count])=>{
    const sources=refs(el,skill,abby?2:3).filter(r=>!r.route.includes('List_2'));
    const fps=fpsBySkill.get(skill)!,offset=skill===11200141?release:0;
    const frames=sources.flatMap(r=>{
      if(sources.length===count)return [r.frame];
      verify(sources.length===1 && (count-1)*r.interval*fps<r.frames*1000,`满蓄持续接触 ${el}`);
      return Array.from({length:count},(_,i)=>r.frame+i*r.interval*fps/1000);
    });
    return frames.map(frame=>[frame+offset,el,ratios.get(`${skill}:${lv}:${el}:${grade}`)!]);
  });
  verify(actual.length===expected.length && expected.every(([f,el,n],i)=>actual[i][1]===el && Math.abs(actual[i][0]-f)<1e-7 && Math.abs(actual[i][2]-n)<1e-7),`满蓄逐击 ${id}/${lv}/${grade}`);
  heavyChecks.push({id,grade,lv,hits:actual.length});
}
function add(d:Pick<DamageComponent,'nativeSkillId'|'nativeElementId'|'hits'>) {
  if(!d.nativeSkillId||!d.nativeElementId) return;
  const key=`${d.nativeSkillId}:${d.nativeElementId}`;
  if(!compiled.has(key)) compiled.set(key,new Set());compiled.get(key)!.add(d.hits);
}
const fpsBySkill=new Map(Array.from(db.rows('skill-timing'),r=>[+r[0],+r[6]]));
const rawLengths=new Map(Array.from(db.rows('skill-timing'),r=>[+r[0],new Map((r[7]||'').split('|').map(s=>{const [player,,,frames]=s.split(':').map(Number);return [player,frames] as const;}))]));
// 互斥路径须属于同一次自身注入；排除保留名单、子触发器和未展开的其他播放器引用。
const injected:Ref[]=raw.inventory.filter(t=>t.type==='ConfigTDamageElementParams').flatMap(t=>t.refs.filter((r:Ref)=>r.enabled&&active(r.skill)&&r.route.includes('get_injectElementDataList_')));
const byParent=group(injected,t=>[t.skill,t.player,t.group,t.slot,t.frame,t.el,t.route.split('.resolved.view.get_injectElementDataList_')[0]].join(':'));
const sharedHits=[...byParent.values()].filter(list=>[1,2].every(i=>list.some(r=>r.route.includes(`get_injectElementDataList_${i}[`)))).map(list=>{
  const {skill,player,slot,frame,el,route}=list[0];
  const root=route.split('.')[0];
  const parents=raw.inventory.filter(t=>t.type==='ConfigTConsumePackElementParams'&&t.refs.some((r:Ref)=>r.enabled&&r.skill===skill&&r.player===player&&r.slot===slot&&r.frame===frame&&r.route===root));
  verify(parents.length===1&&parents[0].consume==='true'&&+parents[0].minimum===1&&list.length===2&&list.every(r=>/^get_toOwnElement(Base)?Datas\[\d+\]\.resolved\.view\.get_injectElementDataList_[12]\[\d+\]$/.test(r.route)),`两路共同伤害 ${skill}/${el}`);
  if(skill!==10800113)verify(+parents[0]?.maximum===1&&refs(199,skill,player).some(t=>t.slot===slot&&t.frame===frame&&t.route===root+'.resolved.view.get_injectElementDataList_2[0]'),`实付火超限 ${skill}`);
  return {skill,player,frame,el,gate:parents[0]?.el,rows:list.map(t=>t.row)};
});
verify(same(sharedHits.map(t=>[t.skill,t.player,t.frame,t.el,t.gate]).sort(),[
  [10800105,0,56,108001120,108001293],[10800110,1,153,108001186,108001268],[10800113,0,98,108001029,108001267],[10800113,0,128,108001246,108001262],
].sort()),'消费包共同伤害需逐项核实');
verify(pcFormula.get(102100)?.functionOutput==='IF(self.ELEMENT_LAYERS[M]>I,T,F)'&&+object(109001270).time===8000&&
  [109001049,109001362].every(el=>object(el).condition===102100&&object(el).params[12]===109001270&&!object(el).params[8])&&
  same(refs(250,10900105,0).map(t=>[t.slot,t.frame,t.route]),[[10,47,'get_toOwnElementBaseDatas[0].resolved.view.get_injectElementDataList[0]']])&&
  same(refs(109001049,10900105,0).map(t=>[t.slot,t.frame]),[[10,47]]),'末音普四消费及普五产印须有璀璨');
const basicChains=[];
for(const hero of [102001,107003,108001,109001,111001,112001,199001,199002]) {
  const first=hero*100+1,last=first+([107003,111001].includes(hero)?3:4),expected:number[][]=[],links:number[]=[];
  let offset=0;
  for(let skill=first;skill<=last;skill++) {
    const hits=[...raw.tracks.filter(t=>t.enabled&&t.skill===skill&&!t.player&&object(t.el)?.type==='ConfigTDamageElementParams'),...sharedHits.filter(t=>t.skill===skill)];
    verify(hits.length>0&&fpsBySkill.get(skill)===60,`普攻来源 ${skill}`);
    for(const t of hits)expected.push([offset+t.frame,skill,t.el]);
    if(skill===last)break;
    const bridge=raw.bridges.filter(t=>t.skill===skill&&t.enabled&&!t.player&&!t.offset&&t.target===skill+1&&!t.index&&t.mode==='010');
    verify(bridge.length===1&&hits.every(h=>h.frame<=bridge[0].frame),`普攻连续输入 ${skill}`);
    links.push(bridge[0].row);offset+=bridge[0].frame;
  }
  expected.sort((a,b)=>a[0]-b[0]);
  const duration=Math.round((offset+rawLengths.get(last)!.get(0)!)*1000/60);
  const team=assembleTeam(catalog,[{heroId:String(hero),grade:0,level:100,pet:null,equipment:[]}]);
  const basic=team.actions.find(a=>a.skillId===String(first)&&a.kind==='普攻'&&!a.requirePayment)!;
  const result=simulateRotation({actors:team.actors,data,effects:[],waves:targetWave(),segments:team.replay([basic]),strict:true});
  const actual=result.rows.filter(r=>r.type==='normal'&&!r.derived).map(r=>[r.timeMs,Number(r.calculations![0].result.component.nativeSkillId),r.calculations![0].result.component.nativeElementId]);
  verify(!!result.completed&&duration===result.killTimeMs&&same(actual,expected.map(([f,s,e])=>[Math.round(f*1000/60),s,e])),`完整连段回放 ${hero}`);
  basicChains.push({hero,duration,links,expected});
}
// 其余普攻从选定的输入路径反推。只指定动作、播放器和无法从发射数量唯一决定的次数，
// 不读运行时帧表。过渡动作参与时长，未选择可移动攻击时不叠加其伤害。
const paths:Record<number,number[]>={101003:[1,2,3,4,5],101007:[1,2,3,4,4.1,4.2,4.3,4.4,4.5],101008:[1,2,3,4],
  101010:[1,2,3,4,5],101014:[1,2,3,4],103002:[1,2,3],104001:[1,2,3,3.1,3.2,3.3,4,5],107001:[1,2.4,3,3.4],107002:[1,2,3,4],
  108002:[1,2,3],108003:[1,2,3],108005:[1,2,3],109002:[1,2,2.1,3,4,5],112002:[1,2,3],199003:[1,2,3,4,5],199008:[1,2,3,4]};
const roots=new Map(raw.inventory.map(e=>[e.el,e]));
const basicDamage=raw.tracks.filter(t=>t.enabled&&roots.get(t.el)?.type==='ConfigTDamageElementParams');
const ms60=(f:number)=>Math.round(f*1000/60);
// 普三和精准防御派生播放器1，二定弦星鸣派生3；3另带光减抗，不能只按同一攻击元素去重。
const healingShots=[1,3].map(player=>{
  const shots=raw.shots.filter(t=>t.skill===11200210&&t.enabled&&t.player===player);
  const elements=raw.bulletElements.filter(t=>t.skill===11200210&&t.player===player).map(t=>t.el);
  verify(same(elements,[112002116,...player===3?[112002416]:[],112002088,112002117,112002009])&&
    rawLengths.get(11200210)?.get(player)===242&&same(shots.map(t=>[t.frame,t.delay,t.bullet]),
      [35,98].flatMap(f=>Array.from({length:7},(_,i)=>[f,i*75,player===1?112002011:112002022]))),`艾妮丝第二型 ${player}`);
  return {player,elements,shots};
});
const inputLinks=(skill:number,player:number,target:number)=>raw.bridges.filter(b=>b.skill===skill&&b.enabled&&b.player===player&&b.target===target)
  .map(b=>[b.frame,b.end,b.index,b.offset,b.group,b.inputs,b.mode]);
verify(same(inputLinks(11200203,0,11200210),[[89,101,1,0,0,'1','301']])&&same(inputLinks(11200249,1,11200210),[[55,214,1,0,0,'1','301']])&&
  same(inputLinks(11200212,0,11200210),[[55,90,3,0,11,'1','311'],[90,294,3,0,11,'1','310']])&&
  [1,3].every(i=>inputLinks(11200210,i,0).some(b=>same(b,[158,322,0,0,0,'A123','300']))),'艾妮丝重击输入窗口');
verify(roots.get(112002009)?.damageType==='5'&&roots.get(112002009)?.formula===104&&roots.get(112002009)?.params[0]===30&&
  roots.get(112002416)?.attr===69&&roots.get(112002416)?.params[0]===-800,'艾妮丝治疗与减抗');
verify(same(roots.get(108001192)?.refs.filter((t:Ref)=>t.skill===10800110&&t.enabled&&t.player===1).map((t:Ref)=>t.frame),
  [19,28,37,46,55,64,73,82,91,100,109,118,153,159,163,167]),'忒拉拉每击自疗');
// 同一触发器还会在资源清单中重现。只认实际播放器路径；第二参数为零不足以选择播放器。
const petCalls=raw.triggerSkills.filter(t=>raw.techniques.includes(t.skill)&&t.path.startsWith('player['));
const callTuples=(id:number)=>petCalls.filter(t=>t.skill===id).map(t=>[t.target,t.param2,t.param3]).sort((a,b)=>a[2]-b[2]);
verify(petCalls.length===14&&petCalls.every(t=>t.interrupt==='false'),'特技跳转数量及中断标记');
for(const id of [50011701,50011801,50075301])verify(same(callTuples(id),[1,2,3].map(i=>[id+2,0,i])),`星光分支 ${id}`);
verify(same(callTuples(50013501),[[50013501,0,50013502]])&&same(callTuples(50013701),[[50013707,0,50013707]]),'普隆与磐甲兽调用参数');
const boxes=(id:number,player:number)=>basicDamage.filter(t=>t.skill===id&&t.player===player).map(t=>[t.el,t.frame,t.frames,t.interval]);
verify(same(boxes(50013701,1),boxes(50013707,0))&&boxes(50013707,0).length===8&&data.skills[50013707].frames===286&&data.skills[50013701].players?.[1]===256,'磐甲兽同框、不同结束帧');
const snapshotByType=(type:string)=>[...new Set(raw.inventory.filter(x=>x.type===type&&x.snapshot==='true').map(x=>x.el))].sort((a,b)=>a-b);
const snapshotAudit={damage:snapshotByType('ConfigTDamageElementParams'),dot:snapshotByType('ConfigTDotDamageElementParams'),
  change:snapshotByType('ConfigTChangePropertyElementParams'),trigger:snapshotByType('ConfigTTriggerElementParams')};
const snapshots=[...snapshotAudit.damage,...snapshotAudit.dot].sort((a,b)=>a-b);
const snapshotSources=raw.inventory.filter(e=>e.snapshot==='true').map(e=>({el:e.el,source:e.damageSource,row:e.row,
  enabled:unique(e.refs.filter((r:Ref)=>r.enabled&&active(r.skill)).map((r:Ref)=>`${r.skill}:${r.player}:${r.frame}`))}));
verify(snapshotSources.filter(s=>s.source==='0'&&snapshots.includes(s.el)).length===22,'快照伤害、治疗及持续伤害来源类型');
verify(same(snapshotAudit.damage.filter(id=>object(id).damageType==='5'),[112002099])&&object(112002099).formula===104&&object(112002099).params[0]===600&&
  pcFormula.get(104)?.functionOutput==='(self.MAXHP[0]*A)/10000','艾妮丝全队治疗快照');
const sorted=(a:number[])=>[...a].sort((x,y)=>x-y);
verify(same(snapshotAudit.damage,sorted([295,18001003,18009045,18009046,18009066,18009076,18009077,18011027,18011054,112002099]))&&
  same(snapshotAudit.dot,sorted([14001,14002,14003,14004,30101604,50901604,500007078,500602035,600002015,600002016,600002017,600002018]))&&
  same(snapshotAudit.change,sorted([421,422,423,424,425,426,427,428,429,430,851,853,199001267,199008405]))&&
  same(snapshotAudit.trigger,[19010403])&&raw.inventory.filter(x=>x.snapshot==='true').length===37,'快照配置分类与数量');
verify([14001,14002,14003,14004,500602035].every(id=>snapshots.includes(id)),'四类持续伤害和幽幽雾气的快照开关');
const layerDots=snapshotAudit.dot.map(id=>object(id)).filter(d=>d.formula===116);
verify(same([14002,14004,600002015,600002018].map(id=>{const e=object(id);return [+e.combine,+e.time,+e.dotInterval,+e.endFormula];}),
  [[3,16000,1000,0],[5,10000,2000,2],[3,16000,1000,0],[5,10000,2000,2]]),'燃烧替换、诅咒保留及结束伤害配置');
const tagConditions=raw.propertyChecks.filter(e=>e.condition===3&&[312,100].includes(e.element));
const targetTags=[14001,14002,14003,14004,14005,500602035,600075].map(id=>{const e=object(id);return [id,e.types,e.time];});
verify(same(targetTags.map(([,tags])=>[tags.includes(312),tags.includes(100)]),
  [[true,false],[true,false],[true,true],[true,false],[false,false],[false,false],[true,false]])&&object(600075).time==='9500', '通用持续伤害、麻痹和雾气的实际标签');
for(const [id,tag,value] of [[5101209,312,1400],[5101615,100,2200],[536019,312,2000]]){
  const rows=tagConditions.filter(t=>t.skill===id);
  verify(rows.length>0&&rows.every(t=>t.target===1&&t.element===tag)&&levels.some(r=>+r.skillId===id&&values(String(r.valueParam),'#')[1]===value),`后手奇波条件和等级覆盖 ${id}`);
}
const gatedProperties=raw.inventory.filter(e=>e.type==='ConfigTChangePropertyElementParams'&&e.condition===1);
const insight=object(510164205),trigger=object(510164201);
const insightChecks={gates:gatedProperties.length,partial:gatedProperties.filter(e=>e.params?.[6]!==10000).map(e=>[e.el,e.params?.[6]]),
  rolls:Array.from({length:10000},(_,i)=>i).filter(i=>i<=Math.fround(Math.fround(insight.params[6]/10000)*10000)).length,
  tags:raw.propertyChecks.filter(e=>e.el===insight.el),techniques:raw.techniques.length,joint:raw.joint.length,
  targets:raw.triggerEffects.filter(e=>e.skill===5101642&&e.path.startsWith(object(510164207).path+'.get_zeroEffectList[')).map(e=>e.target),
  conditions:raw.conditions.filter(c=>c.skill===5101642&&c.path.startsWith(trigger.path+'.get_triggerConditionList')).map(c=>c.params)};
verify(insightChecks.gates===1849&&same(insightChecks.partial.sort(),[[400065037,0],[510164205,2000]])&&insightChecks.rolls===2001&&insightChance===insightChecks.rolls/10000&&
  pcFormula.get(1)?.functionOutput==='G/10000'&&pcFormula.get(3)?.functionOutput==='A/10000'&&insight.attr===1&&insight.mode==='2'&&insight.formula===3&&insight.time==='16000'&&
  !levels.some(r=>+r.elementId===insight.el&&7 in values(String(r.valueParam),'#'))&&trigger.triggerEvent==='5'&&same(insightChecks.conditions,[[11,14,0,0]])&&
  insightChecks.tags.length>0&&insightChecks.tags.every(e=>e.condition===5)&&refs(insight.el,5101642,0).some(r=>r.route.endsWith('get_triggerEffectList[1].get_targetElementUID')),'超级智慧：属性随机预检、技能条件与攻击比例');
verify(same(insightChecks.targets,[0,8])&&object(510164203).time==='16000'&&same([510164204,510164206].map(id=>{const e=object(id);return [e.attr,e.params[0],e.params[6],e.time];}),
  [[59,1500,10000,'16000'],[8,1500,10000,'16000']])&&same(levels.filter(e=>+e.skillId===5101642).map(e=>[+e.elementId,values(String(e.valueParam),'#')[1]]),
  [[510164204,1500],[510164205,2000],[510164206,1500]]),'灵光狂闪：独立零时效果与双端等级值');
for(const [ids,tag] of [[raw.techniques,14],[raw.joint,15]] as const)verify(ids.length===214&&ids.every(id=>same(nums(logic.get(id)!.skillTag),[tag])&&String(cnLogic.get(id)!.skillTag)===String(tag)),`双端奇波技能标签 ${tag}`);
verify(same(raw.nebula.map(n=>n.weight),[1,1,1,1])&&same([510151501,510160401].map(id=>{const e=object(id);return [+e.triggerTimes,+e.triggerInv,+e.counter];}),[[1,500,-1],[1,5000,-1]]),'两项概率触发间隔与星云选择权重');
const randomChecks=raw.inventory.filter(x=>x.type==='ConfigTTriggerElementParams'&&[5101102,5101204,5101226,5101319,5101515,5101604,533824].includes(x.id)).map(x=>{
  const conditions=raw.conditions.filter(c=>c.skill===x.id&&c.path.startsWith(x.path+'.get_triggerConditionList')).map(c=>c.params);
  const threshold=x.params[25];
  const successes=Array.from({length:10000},(_,n)=>n).filter(n=>n>threshold).length;
  verify(conditions.some(params=>same(params,[10000,200001,0,0]))&&!levels.some(row=>+row.elementId===x.el&&26 in values(String(row.valueParam),'#')),`公式随机阈值及覆盖 ${x.el}`);
  return {skill:x.id,element:x.el,row:x.row,conditions,threshold,successes,interval:+x.triggerInv,event:+x.triggerEvent};
}).sort((a,b)=>a.skill-b.skill);
verify(pcFormula.get(200001)?.functionOutput==='IF(RANDOM>Z,1,0)'&&same(randomChecks.map(r=>[r.skill,r.successes]),
  [[533824,999],[5101102,999],[5101204,1999],[5101226,999],[5101319,2999],[5101515,1499],[5101604,1999]]),'七条公式随机条件与整数枚举');
verify(same(levels.filter(x=>+x.skillId===533824).map(x=>[+x.elementId,values(String(x.valueParam),'#')[1]]),[[533824002,3000],[533824003,3000]])&&
  same([533824002,533824003].map(id=>{const v=object(id);return [v.attr,v.mode,v.formula,v.time];}),[[229,'2',3,'10000'],[8,'1',5,'10000']])&&
  !Object.values(catalog.builds.pets).some(v=>v.shiny?.includes('533813')),'幸运两个效果覆盖与幸运星无闪光池');
verify(snapshotAudit.dot.every(id=>object(id).damageType==='9'&&object(id).dotImmediate==='false')&&
  same([14001,14002,14003,14004,500602035,510120402].map(id=>[+object(id).armorPenetration,+object(id).damageElement]),[[10000,0],[0,1],[0,0],[0,0],[10000,0],[0,0]])&&
  object(14004).endFormula==='2'&&object(510120402).damageType==='9'&&object(510120402).snapshot==='false'&&
  same(levels.filter(x=>+x.elementId===510120402).map(x=>values(String(x.valueParam),'#')[1]),[4600]),'九号伤害普通暴击入口、结束伤害、穿透和撕裂之爪等级覆盖');
verify(pcFormula.get(116)?.functionOutput==='target.ELEMENT_LAYERS[H]*source.ATK[0]*I/10000'&&
  same(layerDots.map(d=>[d.el,d.params[7],d.params[8],+d.max]),[[14001,14001,40,9],[14003,14003,200,3],[500602035,500602035,40,9],[600002016,600002016,40,9],[600002017,600002017,200,3]])&&
  layerDots.every(d=>d.combine==='4'&&d.time==='30000'&&d.dotImmediate==='false'&&d.dotClock==='2'&&d.dotCount==='0'&&d.dotInterval==='1000'),'公式116读取独立目标元素层数，每秒一跳、三十秒和合并上限');
// 暗属性 overdrive 499：消耗暗印记后按 notDelElementDataList 先结算 498 超限直伤，再叠 421～430 全属性残响。
const residueIds=[421,422,423,424,425,426,427,428,429,430];
const residueAttrs=[62,67,66,63,65,64,68,69,70,61];
const refKey=(r:Ref)=>`${r.skill}:${r.player}:${r.frame}`;
const liveRefs=(el:number):Ref[]=>(object(el).refs??[]).filter((r:Ref)=>r.enabled);
const asset499Skills=[11200113,11200141,50081501,50081601];
verify(same(unique(raw.residueAssets.filter(r=>r.el===499).map(r=>r.skill)).sort(),asset499Skills)&&
  same(raw.residueAssets.filter(r=>r.skill===50081601).map(r=>r.path),['resources.get_skillResourceMaps[0].get_elements[14]','resources.get_skillResourceMaps[1].get_elements[9]']),'暗属性 overdrive 资源映射 ast_499');
for(const el of [498,...residueIds]) {
  const copies:{formula?:number;params:number[]}[]=raw.residueParams.get(object(el).identity)??[];
  const complete=copies.filter(c=>c.formula!==undefined);
  verify(complete.length>0&&complete.every(c=>c.params[12]===450&&(el===498?c.formula===107205&&c.params[0]===4000:c.formula===107207&&c.params[8]===-40)),`暗属性同配置公式与参数 ${el}`);
}
verify(pcFormula.get(107207)?.functionOutput==='source.CONSUME_PACK_ELEMENT_COUNT [M]*I'&&
  pcFormula.get(107205)?.functionOutput==='source.CONSUME_PACK_ELEMENT_COUNT [M]*source.ATK[0]*A/10000','暗属性 overdrive 公式 107205/107207');
verify(object(499).type==='ConfigTBuffElementParams'&&object(499).time==='100'&&object(499).snapshot==='false'&&
  object(498).type==='ConfigTDamageElementParams'&&object(498).max==='-1'&&object(498).snapshot==='false','暗属性 overdrive 499/498');
const residueChecks=residueIds.map((el,i)=>{
  const effect=object(el),live=liveRefs(el);
  verify(effect.type==='ConfigTChangePropertyElementParams'&&effect.attr===residueAttrs[i]&&effect.mode==='1'&&
    effect.time==='15000'&&effect.max==='5'&&effect.snapshot==='true',`暗属性残响 ${el}`);
  verify(same(live.map(refKey).sort(),['11200113:0:234','11200113:0:240','50081501:0:184'])&&
    live.every((r:Ref)=>r.route.endsWith(`get_notDelElementDataList[${i+1}]`)),`暗属性残响 notDel 顺序 ${el}`);
  return {el,attr:effect.attr,time:+effect.time,max:+effect.max,snapshot:effect.snapshot,index:i+1};
});
verify(same(liveRefs(498).map(refKey).sort(),['11200113:0:234','11200113:0:240','50081501:0:184'])&&
  liveRefs(498).every((r:Ref)=>r.route.endsWith('get_notDelElementDataList[0]')),'暗共鸣超限 notDel 首项');
verify(same(liveRefs(499).map(refKey).sort(),['11200113:0:234','11200113:0:240','11200141:1:45','11200141:3:39','11200141:3:46','50081501:0:184']),
  '暗属性 overdrive 直接注入帧');
const packRefs=(id:number)=>liveRefs(id).map(refKey).sort().join();
const heroFlags=raw.heroes.map(id=>{
  const skill=Number(`${id}26`);
  const elements=raw.inventory.filter(e=>oneBreak.get(e.el)&&e.refs.some((r:Ref)=>r.skill===skill)).map(e=>e.el);
  verify(unique(elements).length===1,`英雄合击单次击破 ${id}`);
  return {skill,element:elements[0]};
});
const selected=new Set([...heroFlags.map(v=>v.element),...Object.values(data.joint!.skills).map(v=>v.elementId)]);
const otherFlags=[...oneBreak].filter(([id,on])=>on&&!selected.has(id)).map(([id])=>id).sort();
const owners18=cn('enemy').filter(e=>nums(String(e.passiveSkillList)).includes(40001100)).map(e=>+e.id);
verify(raw.specialStates===12249&&same(raw.forceBreak,[{skill:40001100,player:0,slot:1,frame:2,enabled:true}])&&
  same(owners18,[400068])&&!data.enemyPhases![400068].joint,'强制击破独立行为与持有者');
verify(same([...enemySource].filter(([,row])=>nums(row.passiveSkillList).includes(40001100)).map(([id])=>+id),owners18)&&
  logic.get(40001100)?.skillValidityCondition==='[]'&&cnLogic.get(40001100)?.skillValidityCondition===''&&
  data.skills[40001100]?.fps===60&&data.skills[40001100]?.frames===6&&data.enemyPhases![400068].recovery?.rateBp===0,
  '强制被动双端持有者、有效条件和帧率');
const breakFlags={specialStates:raw.specialStates,forceBreak:raw.forceBreak,owners18,total:oneBreak.size,enabled:[...oneBreak.values()].filter(Boolean).length,heroFlags,otherFlags,
  petSkills:raw.joint.length,thresholds:distribution(dynamicTargets,t=>String(enemySource.get(t.id)?.breakPoint))};
verify(same(otherFlags,[500024111,500039017,500065004,500082006,500264015]),'其他单次击破标记');
verify(packRefs(112001260)==='11200113:0:234,11200113:0:240'&&object(112001260).consume==='true'&&
  packRefs(112001284)==='11200113:0:234,11200113:0:240'&&object(112001284).consume==='false'&&
  object(112001284).maximum==='2'&&object(112001284).checkTarget==='1'&&object(112001284).judgment==='4'&&
  packRefs(112001305)==='11200141:1:45'&&object(112001305).consume==='true'&&
  packRefs(112001268)==='11200141:3:39,11200141:3:46'&&object(112001268).consume==='true'&&
  packRefs(500815003)==='50081501:0:184,50081601:0:200,50081601:1:204'&&object(500815003).consume==='true',
  '暗印记消费包与定弦6空注入包');
const waterRefs=liveRefs(899).map(refKey).sort();
verify(same(waterRefs,['1070030113:0:227','10700310:2:207','10700310:4:105','10700313:0:227','10800213:0:192','50006701:0:77','50006801:0:101']),'水共鸣启用注入帧');
verify(same(unique(raw.residueAssets.filter(r=>r.el===899).map(r=>r.skill)).sort(),[1070030113,10700310,10700313,10800213,50006701,50006801])&&
  pcFormula.get(107203)?.functionOutput==='source.CONSUME_PACK_ELEMENT_COUNT [M]*I/10000','水共鸣入口和来源枚数');
for(const el of [897,898]) {
  const copies:{formula?:number;params:number[]}[]=raw.residueParams.get(object(el).identity)??[];
  const complete=copies.filter(c=>c.formula!==undefined);
  verify(complete.length>0&&complete.every(c=>c.params[12]===850&&(el===897?c.formula===107205&&c.params[0]===4000:c.formula===107203&&c.params[8]===-50))&&
    liveRefs(el).length>0&&liveRefs(el).every((r:Ref)=>r.route.endsWith(`get_notDelElementDataList[${el-897}]`)),`水共鸣实付比例与顺序 ${el}`);
}
verify(object(898).attr===3&&object(898).mode==='2'&&object(898).time==='15000'&&object(898).max==='5','水共鸣防御百分比与层数');
const resonanceChecks=[[293,250,107207,30,29],[595,550,107203,60,229],[695,650,107207,20,202],[793,750,107203,3000,0],[394,350,107207,500,0],
  ...[296,395,596,697,796].map(el=>[el,Math.floor(el/100)*100+50,107205,4000,0])].map(([el,pack,formula,value,attr])=>{
  const effect=object(el);
  const copies:{formula?:number;params:number[]}[]=raw.residueParams.get(effect.identity)??[];
  const complete=copies.filter(c=>c.formula!==undefined);
  verify(complete.length>0&&complete.every(c=>c.formula===formula&&c.params[12]===pack&&c.params[formula===107205?0:8]===value),`共鸣子效果 ${el}`);
  if(attr)verify(effect.attr===attr&&effect.time==='15000'&&+effect.max===(el===695?5:1)&&+effect.mode===(el===595?2:1),`共鸣属性 ${el}`);
  return {el,pack,formula,value,attr,copies:complete.length};
});
const secondList=[...raw.secondList].map(([el,refs])=>({el,refs,type:object(el)?.type,name:object(el)?.name,enabled:object(el)?liveRefs(el).length:0}));
const zeroDispatch=[[294,293],[594,595],[794,793]].map(([el,child])=>{
  const copies=[...raw.zeroDispatch.values()].filter(x=>x.el===el&&x.child!==undefined);
  verify(copies.length>0&&copies.every(x=>x.get_zeroTriggerConditionList===0&&x.get_zeroEffectList===1&&x.target===2&&x.type===0&&x.child===child),`共鸣零时目标 ${el}`);
  return {el,child,copies:copies.length};
});
const resonanceFrames=[199,299,399,499,599,699,799,899,999].map(el=>({el,frames:object(el)?liveRefs(el).map(refKey).sort():[]}));
const residueAudit={secondList,zeroDispatch,resonanceFrames,resonanceChecks,waterRefs,overdrive:499,damage:498,residue:residueChecks,packs:[112001260,112001284,112001305,112001268,500815003],
  refs:liveRefs(499).map(refKey).sort()};
for(const [id,period,bp] of [[520168002,20000,500],[520168004,40000,1000]]){
  verify(+object(id).period===period&&object(id).immediate==='false'&&object(id+1).attr===7&&
    levels.some(x=>+x.skillId===520168&&+x.elementId===id+1&&x.valueParam===`1#${bp}|2#0`),`蓄力燃烧 ${id}`);
}
const heatChecks=[];
for(const [id,trigger] of [[50029301,500293101],[50029401,500294001],[50029501,500295001]]){
  const parent=object(trigger),route=heatRoutes[id];
  const condition=raw.zeroConditions.filter(t=>t.skill===id&&t.path.startsWith(parent.path+'.get_zeroTriggerConditionList['));
  verify(same(condition.map(t=>t.params),[[1,520168005,0,0]])&&same(callTuples(id),[[id+1,0,0]])&&
    petCalls.some(t=>t.skill===id&&t.path===parent.path+'.get_zeroEffectList[0]')&&same(refs(trigger,id,0).map(t=>t.frame),[route.check]),`高热授权 ${id}`);
  const [fire]=basicDamage.filter(t=>t.skill===id+1),[water]=refs(route.water,id,0);
  verify(fire.frame===route.first&&fire.interval===water.interval&&fire.frames===water.frames&&[water,fire].every(t=>object(t.el).snapshot==='false'),`高热窗口 ${id}`);
  for(let lv=1;lv<=5;lv++){
    const lookup=(skill:number,el:number)=>levels.find(x=>+x.skillId===skill&&+x.elementId===el&&+x.level===lv)!;
    const a=lookup(id,water.el),b=lookup(id+1,fire.el),cold=configs.get(+a.id)!,hot=configs.get(+b.id)!;
    verify(a.valueParam===b.valueParam&&cold.el===water.el&&hot.el===fire.el&&cold.formula===hot.formula&&cold.weak===hot.weak&&
      cold.weak===data.weakBreak[water.el]&&same(cold.sp,hot.sp)&&same(hot.sp,[0,0,9999]),`高热共用资源 ${id}/${lv}`);
    heatChecks.push({id,lv,trigger,check:route.check,water:water.el,fire:fire.el,first:fire.frame,interval:fire.interval,weak:hot.weak,sp:hot.sp});
  }
}
const directFrames=(el:number,skill:number,player=0)=>refs(el,skill,player).filter(r=>/^get_elementDataList\[\d+\]$/.test(r.route)).map(r=>r.frame);
verify(same(directFrames(199003170,19900361),[0])&&object(199003173).params[9]===199003170&&object(199003173).condition===1007&&
  object(199003173).time==='24000'&&object(199003171).params[0]===1500&&object(199003171).attr===1&&
  [0,1].every(p=>same(refs(199003173,19900343,p).map(r=>r.frame),[78,95])&&same(refs(199003150,19900343,p).map(r=>r.frame),[78])),
  '诺诺两种满蓄均于78帧授予全队攻击并检查地印，95帧刷新');
verify(same(raw.bridges.filter(t=>t.enabled&&t.skill===19900310&&t.mode==='400'&&!t.player).map(t=>[t.frame,t.target,t.index,t.offset]),
  [[0,19900341,0,0],[38,19900342,0,0],[75,19900343,0,0]])&&same(raw.bridges.filter(t=>t.enabled&&t.target===19900343&&t.index===1).map(t=>[t.skill,t.frame,t.end]),
  [[19900312,125,244],[19900313,206,318]]),'诺诺普通蓄力与星鸣星决直放');
verify(object(104001340).skill==='10400110'&&object(104001340).index==='3'&&object(104001340).time==='-1'&&
  same(directFrames(104001340,10400105),[0])&&same(refs(104001340,10400112,0).map(r=>r.frame),[20])&&same(refs(104001340,10400113,0).map(r=>r.frame),[100,110])&&
  same(directFrames(104001246,10400110,3),[0])&&refs(104001340,10400110,3)[0].route.includes('.resolved.view.get_elementDataList')&&
  same(raw.tracks.filter(t=>t.enabled&&t.skill===10400110&&t.player===3&&[104001115,104001317,104001113].includes(t.el)).sort((a,b)=>a.frame-b.frame).map(t=>[t.frame,t.el]),
    [[58,104001115],[64,104001317],[70,104001317],...[118,125,132,139,146,153].map(f=>[f,104001113])]),'源千代三处授权、加速满蓄九击和零帧清除');
// 取真正引用技能的名册，不能按元素编号的位数判断。来源可选不代表所有条件均能触发。
const tagProfiles=Object.values(catalog.builds.pets);
const petSources=new Set([...tagProfiles.flatMap(p=>p.traits.map(t=>+t.id)),...catalog.builds.factors.map(f=>+f.id)]);
const leechChecks=Object.entries(catalog.builds.pets).filter(([,p])=>p.traits.some(t=>t.id==='5101210')).map(([id])=>{
  const skill=petTechniques(catalog.pets[id])[0].id;
  const tiers=petPrograms[skill].map(p=>p.parts.map(part=>[part.nativeElementId,part.hits,object(part.nativeElementId!).leech]));
  verify(tiers.length===5&&tiers.every(t=>same(t,tiers[0])&&t.every(([el,,flag])=>flag===(el===leechDisabled?'0':'-1'))),`逐击吸血覆盖 ${id}`);
  return {id,skill,tiers};
});
verify(leechChecks.length===6&&leechDisabled===500575000&&object(510121001).attr===31&&object(14003).leech==='-1'&&object(796).leech==='-1'&&
  same(object(500120011).pack,[750])&&levels.some(r=>+r.elementId===510121001&&values(String(r.valueParam),'#')[1]===700),'吸血属性、风超限及裂伤开关');
// 通用麻痹在其他技能中已展开，不能用第一次展开的技能号代替实际引用者。
verify(raw.timerLinks.some(t=>t.path.endsWith('get_triggerDataList[3].get_triggerEffectList[0].get_targetElementUID.resolved.view.get_injectElementDataList[0]')),'星云第四个分支引用通用麻痹监听');
const petTimers=raw.inventory.filter(e=>e.triggerType==='0'&&e.triggerEvent==='1'&&
  (petSources.has(e.id)||e.refs.some((r:Ref)=>r.enabled&&petSources.has(r.skill))||raw.timerLinks.some(t=>t.el===e.el))).map(e=>({
  id:e.id,owners:unique([...e.refs.filter((r:Ref)=>r.enabled&&petSources.has(r.skill)).map((r:Ref)=>r.skill),...raw.timerLinks.filter(t=>t.el===e.el).map(t=>t.id)]),
  el:e.el,row:e.row,first:e.immediate==='true',period:Number(e.period),duration:Number(e.time),frequency:Number(e.frequency),
}));
for(const [period,first,...ids] of [[60000,1,53105302,53105402],[10000,1,532062001,532063001,532064001,533802001],
  [20000,1,532077001,532078001,532079001,510140401],[8000,1,533803001],[1000,1,510140102],
  [1000,0,532095001,532096001,532097001,536028001],[3000,0,536017003,600070],[2000,1,510161601]]){
  verify(same(sorted(petTimers.filter(t=>t.period===period&&Number(t.first)===first).map(t=>t.el)),sorted(ids)),`首帧开关与周期 ${period}/${first}`);
  for(const ms of [0,1,period-1,period,period+1,period*3,period*3+1]){
    let expected=0;
    for(let due=first?0:period;due<ms;due+=period)expected++;
    verify(triggerCount(ms,period,!!first)===expected,`定时检查边界 ${period}/${first}/${ms}`);
  }
}
verify(petTimers.length===19&&petTimers.every(t=>!t.frequency)&&object(536017001).time==='3200'&&object(53105301).time==='15000'&&
  [532062002,532062003,532063002,532063003,532064002,532064003].every(el=>object(el).time==='5000'),'奇波定时检查与属性持续期');
const castEvents=raw.inventory.filter(e=>petSources.has(e.id)&&e.triggerType==='1'&&['5','6'].includes(e.triggerEvent)).map(e=>{
  const conditions=raw.conditions.filter(c=>c.skill===e.id&&c.path.startsWith(e.path+'.get_triggerConditionList[')).map(c=>c.params);
  const targets=raw.triggerEffects.filter(c=>c.skill===e.id&&c.path.startsWith(e.path+'.get_triggerEffectList[')&&!c.path.slice(e.path.length+1).includes('.')).map(c=>c.target);
  const tags=conditions.filter(c=>c[0]===11).map(c=>c[1]);
  return {id:e.id,el:e.el,row:e.row,event:+e.triggerEvent,mode:+e.conditionMode,conditions,targets,tags};
});
const castGroup=(event:number,tag:number)=>castEvents.filter(e=>e.event===event&&e.tags.length===1&&e.tags[0]===tag).map(e=>e.id).sort((a,b)=>a-b);
verify(castEvents.length===51&&same(castGroup(5,14),[531067,531068,531069,532086,532087,532088,5101642])&&
  same(castGroup(6,13),[532068,532069,532070,532098,532099,532100])&&
  same(castGroup(6,14),[520169,532050,532051,532052,532074,532075,532076,532083,532084,532085,532101,532102,532103,
    533810,533812,533813,536001,536005,536014,5101111,5101219,5101308,5101312,5101313,5101322,5101403,5101405,5101516,5101601,5101617]),'奇波施放：起手与结束、普技与特技');
verify(same(castEvents.filter(e=>e.tags.length>1).map(e=>[e.el,e.mode,...e.tags]).sort(),
  [[520174001,1,13,15],[533820001,0,14,13],[510130401,1,13,14]].sort())&&
  same(castEvents.filter(e=>e.event===6&&!e.tags.length).map(e=>[e.id,e.targets]).sort(),[[533824,[0,0]],[5101604,[19]]].sort()),'双标签条件的与、或以及无标签触发器');
const hitFlags=raw.inventory.filter(e=>e.ignoreDamageEvent==='true').map(e=>e.el);
const independent=effectClocks.flatMap(group=>group.independent);
verify(independent.length===45&&same(sorted(independent.filter(e=>e.ms>=15000).map(e=>e.el)),sorted([...residueIds,695,898,111001569,111001570,510131302])), '独立实例上限、暗水地共鸣、六弦风雷减抗与演奏家');
const stopTargets=castEvents.filter(e=>e.event===6);
for(const [ids,targets] of [[[532074,532075,532076],[0,15]],[[532083,532084,532085],[0,0]],[[5101111],[15,15,16,16]],
  [[5101304,5101308,5101313,5101516],[15,16]],[[5101405],[0,0,3,3]],[[5101312,5101322,5101601],[0,8]]] as const){
  for(const id of ids)verify(same(stopTargets.find(e=>e.id===id)?.targets,targets),`施放后受益者 ${id}`);
}
const lightningMasks=raw.propertyChecks.filter(t=>t.el===510151602);
verify(lightningMasks.length>0&&lightningMasks.every(t=>t.target===1&&t.condition===1&&t.mask===128),'蓄变电芯读取受益者雷属性掩码');
for(const [id,bp,duration] of [[510151602,2200,16000],[510111102,650,15000],[510111103,650,15000],[510130402,130,30000],
  [510130802,290,-1],[510131302,200,24000],[510140502,400,5000],[510131202,1400,15000],[510132202,900,8000],[510160102,170,30000]]){
  const row=levels.find(r=>+r.elementId===id);
  verify(!!row&&!+row.overrideDuration&&values(String(row.valueParam),'#')[1]===bp&&+object(id).time===duration,`团队与自身后置属性 ${id}`);
}
verify(!Object.values(data.joint!.skills).some(s=>hitFlags.includes(s.elementId))&&
  !Object.values(petPrograms).some(os=>os.some(o=>o.parts.some(p=>p.nativeElementId&&hitFlags.includes(p.nativeElementId)||p.nativeHits?.some(h=>hitFlags.includes(h[1]))))), '奇波默认直击与合击无事件屏蔽元素');
for(const [skill,[stop,launch]] of Object.entries(cycleFrames)){
  const clock=data.skills[skill];
  const frame=({50008503:55,50082001:30,50024901:175} as Record<string,number>)[skill]??clock.frames;
  verify(clock.fps===60&&clock.frames===stop&&launch===frame,`离体周期启动与结束 ${skill}`);
}
for(const [skill,count,bp] of [[531067,1,-150],[531068,10,-250],[531069,1,-170],[532050,1,1000],[532051,1,1500],[532052,1,2000],[536005,1,380]]){
  const overrides=levels.filter(x=>+x.skillId===skill);
  verify(overrides.length===count&&overrides.every(x=>!+x.overrideDuration&&values(String(x.valueParam),'#')[1]===bp&&
    +object(+x.elementId).time===(skill===536005?30000:8000)),`起止属性倍率及时限 ${skill}`);
  if(count===10)verify(same(sorted(overrides.map(x=>object(+x.elementId).attr)),[51,52,53,54,55,56,57,58,59,60]),'后遗症作用于十种属性增伤');
}
for(const [skill,frame] of [[50060901,40],[50061001,55],[50061101,70]])for(const player of [0,1]){
  const grants=refs(520174004,skill,player).filter(r=>/^get_elementDataList\[\d+\]$/.test(r.route));
  verify(grants.length===6&&grants.every(r=>r.frame===frame)&&new Set(grants.map(r=>r.slot)).size===2,`缘聚两个对象各三层 ${skill}/${player}`);
}
verify(hitFlags.length===23&&[14001,14002,14003,14004,510120402,500602035].every(el=>object(el).ignoreDamageEvent==='false'),'伤害事件屏蔽标志与附伤来源');
const tagPools=new Set(tagProfiles.flatMap(p=>[...p.innate,...shinyFactors(catalog.builds,p).map(f=>f.id),...mutableFactors(catalog.builds,p).map(f=>f.id)]));
const tagArena=new Set(cn('pet').flatMap(p=>nums(`${p.kiboSkillList}|${p.kiboBPropertyskillList}`)));
const tagSkills=db.table('skill');
const tagHeroes=new Set(Object.values(catalog.heroes).flatMap(h=>h.skills.map(s=>s.id)));
function tagOrigin(ids:number[]){
  if(!ids.length)return '无启用轨道';
  for(const id of ids){
    const key=String(id);
    if(tagHeroes.has(key)||tagHeroes.has(catalog.bundle.tree.skills[key]?.[1]))return '角色';
    if(Object.values(catalog.souls.items).some(item=>item.skill?.id===key))return '灵子';
    if(tagProfiles.some(p=>p.traits.some(t=>t.id===key)))return '奇波固有特性';
    if(catalog.builds.factors.some(f=>f.id===key))return tagPools.has(key)?'可选因子':'无物种池因子';
    if(catalog.loadout.equipment.some(eq=>eq.set?.effects.some(e=>e.id===key)))return '可选套装';
    if(catalog.loadout.equipment.some(eq=>eq.entries.some(e=>`1999${e.id}`===key)))return '装备词条';
    if(tagArena.has(id))return '奇波擂台槽';
    if(id===19998217)return '未开放套装';
    if(id===40009208)return '敌方技能';
    if(+tagSkills.get(id)?.skillModuleTag===4)return '擂台模块未绑定';
  }
  return '其他未绑定技能';
}
const tagProperties=raw.inventory.filter(e=>e.propertyTags?.length).map(e=>{
  const enabled:Ref[]=e.refs.filter((r:Ref)=>r.enabled),ids=unique(enabled.map(r=>r.skill));
  const tiers=levels.filter(r=>+r.elementId===e.el).map(r=>({row:+r.id,skill:+r.skillId,level:+r.level,a:values(String(r.valueParam),'#')[1]}));
  return {el:e.el,row:e.row,attr:e.attr,tags:e.propertyTags,mode:e.mode,formula:e.formula,tiers,
    time:e.time,condition:e.condition,refs:enabled.map(r=>[r.skill,r.player,r.frame,r.slot,r.removeOnEnd,r.route]),source:tagOrigin(ids)};
});
verify(tagProperties.length===61&&new Set(tagProperties.map(e=>e.el)).size===61,'独立标签属性名册');
const origins=distribution(tagProperties,t=>t.source);
verify(origins['角色']===13&&origins['灵子']===13&&origins['奇波固有特性']===2&&origins['装备词条']===2&&origins['可选套装']===2&&
  origins['无物种池因子']===2&&origins['无启用轨道']===2&&origins['奇波擂台槽']===12&&origins['未开放套装']===1&&
  origins['敌方技能']===1&&origins['擂台模块未绑定']===1&&origins['其他未绑定技能']===10,`标签来源 ${JSON.stringify(origins)}`);
const taggedGear=tagProperties.filter(e=>e.source==='灵子'||e.source==='装备词条');
for(const e of taggedGear){
  const slot=[19001008,19002402,19006506,19010107].includes(e.el)?1:0;
  verify(e.tiers.length===(e.source==='灵子'?5:10)&&e.tiers.every(t=>e.refs.some(r=>r[0]===t.skill)&&
    valuesFor(e.source==='灵子'?String(t.skill):String(t.skill).slice(4),t.level)[slot]===t.a),`逐档限定属性 ${e.el}`);
}
const noPool=tagProperties.filter(e=>e.source==='无物种池因子').map(e=>[e.el,e.tiers[0]?.a]);
verify(same(noPool,[[533812003,1500],[533814001,-500]])&&same(object(510121301).propertyTags,[309])&&
  tagProperties.find(t=>t.el===510121301)?.tiers[0]?.a===8000,'未开放因子的等级差异及普通技能限定');
const earth=object(199003245);
verify(earth.mode==='2'&&earth.attr===222&&same(earth.propertyTags,[303])&&earth.time==='-1'&&object(199003240).time==='2000'&&
  earth.formula===107202&&earth.params[8]===2000&&earth.params[12]===650&&pcFormula.get(107202)?.functionOutput==='self.CONSUME_PACK_ELEMENT_COUNT [M]*I/10000'&&
  db.table('battleInfoDefault').get(222)?.attrDefault==='10000'&&cn('battle_info_default').some(r=>+r.id===222&&+r.attrDefault===10000)&&
  [199003239,199003241].every((id,i)=>{const e=object(id),[r]=refs(id,19900313,0);return same(e.pack,[650])&&e.minimum==='1'&&e.maximum==='3'&&
    e.consume===String(!!i)&&r.slot===9&&r.frame===94&&r.route===`get_toOwnElementBaseDatas[${i}]`;})&&
  refs(199003245,19900313,0)[0].route===refs(199003240,19900313,0)[0].route+'.resolved.view.get_injectElementDataList[0]'&&
  [199003423,199003424,199003058,199003061,199003063].every(id=>damageTags[id].includes(303)),'诺诺地印检查、实付与两秒限定削韧');
verify(object(19011901).mode==='2'&&object(19011901).attr===229&&same(directFrames(19011901,1901190),[0])&&
  levels.filter(r=>+r.elementId===19011901).length===5&&levels.filter(r=>+r.elementId===19011901).every(r=>valuesFor('1901190',+r.level)[0]===values(String(r.valueParam),'#')[1])&&
  [19998200,19998210].every(id=>cn('skillsub_attrup').some(r=>+r.id===id&&r.attributeList==='2229#120')),'苍鹰图腾战斗百分比及两套养成强度');
for(const [tag,...ids] of [[300,103002292,103002434,19009002],[301,101007404,101007226,107003412,109002400,112002418,112002409,199003413,19001008,19002802,19006506,19006602,19006702,19010107],
  [310,533812003,533814001],[307,101010224,109001316,107001262]])for(const id of ids){
  verify(object(id).attr===21&&same(object(id).propertyTags,[tag]),`单独增伤标签 ${id}`);
}
for(const [id,a,b] of [[199999184,300,301],[199999185,302,303],[19004601,302,303],[199999089,307,308],[199999108,307,308]])
  verify(object(id).attr===21&&same(object(id).propertyTags,[a,b]),`多标签增伤 ${id}`);
const tagNodes=raw.inventory.filter(e=>e.type==='ConfigTDamageElementParams'&&e.types&&damageTags[e.el]);
for(const e of tagNodes)verify(same(e.types.filter((n:number)=>[38,300,301,302,303,310].includes(n)),damageTags[e.el]),`逐击标签 ${e.el}`);
verify(new Set(tagNodes.map(e=>e.el)).size===Object.keys(damageTags).length,'逐击标签去重范围');
for(const [el,e] of Object.entries(formulas.elements) as [string,{tags?:number[]}][])if(e.tags&&+el>=100000000&&+el<200000000)
  verify(same(e.tags.filter(n=>[38,300,301,302,303,310].includes(n)),damageTags[+el]),`独立元素表标签 ${el}`);
const prism=object(510131101);
verify(prism.attr===229&&prism.mode==='2'&&prism.formula===3&&prism.condition===1&&prism.params[0]===2200&&prism.time==='-1'&&
  same(prism.propertyTags,[38])&&same(directFrames(510131101,5101311),[0])&&object(997).types.includes(38)&&!object(996).types.includes(38)&&
  damageTags[109002040].includes(38)&&!damageTags[112002022].includes(38)&&!damageTags[112002053].includes(38),'折光表皮：光标签强度与元素显示差异');
const petTagIds=unique(Object.values(data.petTechniques??{}).flatMap(levels=>levels.flatMap(l=>l.parts.map(p=>p.nativeElementId!))));
const untaggedPet=petTagIds.filter(el=>!damageTags[el]?.includes(310)).sort((a,b)=>a-b);
verify(petTagIds.length===295&&petTagIds.every(el=>damageTags[el])&&same(untaggedPet,[500186002,500220002,500639002,500639007]),'奇波逐击特技标签');
verify(petTagIds.every(id=>!object(id).types.includes(309)),'普通技能标签未混入可选奇波特技');
const tagAudit={tagProperties,origins,gearTiers:taggedGear.flatMap(e=>e.tiers).length,damageElements:Object.keys(damageTags).length,petParts:petTagIds.length,untaggedPet};
verify(tagAudit.gearTiers===85&&tagProperties.flatMap(e=>e.tiers).length===111&&same(sorted(tagProperties.filter(t=>!t.refs.length).map(t=>t.el)),[53201703,107001262]),'带标签等级行和无启用引用项');
verify([109002400,109002418].every(id=>refs(id,10900210,0).concat(refs(id,10900241,1),refs(id,10900241,2)).filter(r=>!r.frame&&r.removeOnEnd==='true').length===3)&&
  refs(199003413,19900343,0)[0].removeOnEnd==='false'&&object(199003413).time==='15000','夏儿动作结束清除与诺诺持续增益');
verify(refs(101007220,10100712,1)[0].slot===12&&refs(101007424,10100712,1)[0].slot===13&&refs(650,10100712,1)[0].slot===13,'芃芃第七帧命中槽与直接注入槽');
const castInjections=[
  [10800112,0,108001191,54],[10800121,0,108001191,65],[10800149,1,108001191,9],[10800113,0,108001191,95],
  [10800113,0,108001269,95],[10800121,0,150,89],[10800112,0,750,19],[10800110,1,108001204,17],
  [10700222,0,107002240,...misaLeaveHeals],[10700213,0,107002022,143,155,167,181,193],
  [10700313,0,107003412,227],[10700321,0,107003402,0,75],[19900343,0,199003413,0],[19900343,1,199003413,0],
  ...[0,1,2,4].map(p=>[10700310,p,107003412,0]),
  ...[19900110,19900210,19900149,19900249].flatMap(skill=>[[skill,1,199001189,0],[skill,1,199001271,0]]),
  [11200212,0,112002099,0],[11200212,0,112002419,0],[11200212,0,112002420,0],[11200212,0,950,0],
  [10800212,0,108002157,0],[10800212,0,108002304,0],[10800212,0,108002273,0],
  [10800312,0,108003163,0],[10800312,0,108003143,0],[10800312,0,250,0],
  [10800312,0,108003118,80],[10800312,0,108003170,80],[10800313,0,108003189,0],
  [10800313,0,108003200,114],[10800313,0,108003118,114],[10800313,0,108003170,114],[10800322,0,250,37],
  [10800342,0,108003191,0],[10800342,0,108003190,1],[10800342,0,108003210,0],[10800342,0,108003120,4],
  [10200112,0,750,0],[10200112,0,102001422,1],[10200113,0,102001422,243],[10200122,0,102001405,0],
  [19900321,0,199003404,0,30],[19900321,0,199003411,87],[11200121,0,112001279,0],
  [10100712,1,101007405,0],[10100712,1,101007406,0],[10100712,1,101007424,7],[10100712,1,101007425,7],[10100712,1,650,7,31],
  [11200222,0,112002094,48],[11200222,0,112002091,55],
  ...[199001,199002].flatMap(h=>[[h*100+12,0,199001189,0],[h*100+12,0,199001271,0],[h*100+12,0,199001266,0],
    [h*100+13,0,199001272,0],[h*100+22,0,199001260,44]]),
].map(([skill,player,el,...frames])=>{
  const observed=directFrames(el,skill,player);
  verify(same(observed,frames),`直接施加帧 ${skill}/${player}/${el}：${observed}`);
  return {skill,player,el,frames:observed,rows:refs(el,skill,player).filter(r=>/^get_elementDataList\[\d+\]$/.test(r.route)).map(r=>r.row)};
});
verify(object(108001191).time==='15000'&&object(108001280).time==='15000'&&object(108001280).condition===107214&&
  object(108001280).params[11]===2&&object(108001280).params[0]===800&&refs(108001280,10800161,0)[0].route.includes('notDelElementDataList')&&
  object(108001216).params[0]===3&&object(108001216).formula===5&&refs(108001216,10800161,0)[0].route.includes('triggerEffectList')&&
  refs(150,10800112,0).some(t=>t.frame===19&&t.route==='get_toOwnElementBaseDatas[0]')&&refs(750,10800112,0)[0].group===12&&
  refs(150,10800121,0)[0].slot===13&&refs(108001255,10800121,0).some(r=>r.frame===89&&r.slot===12)&&
  !directFrames(108001191,10800110,1).length,'炽腾持续、二弦增攻、回能、入场末击与清除引用');
for(const p of [0,1]){
  verify([101010189,101010212].every((el,i)=>object(el).params[0]===(i?3:5)&&same(refs(el,10101010,p).map(t=>t.frame),[43,48,53,58,63]))&&
    same(raw.tracks.filter(t=>t.enabled&&t.skill===10101010&&t.player===p&&t.el===101010004).map(t=>t.frame),[43,48,53,58,63])&&
    same(raw.shots.filter(t=>t.enabled&&t.skill===10101010&&t.player===p&&t.bullet===101010010).map(t=>t.frame),p?[12,19]:[10,21])&&
    raw.bridges.some(t=>t.enabled&&t.skill===10101010&&t.player===p&&t.target===10101010&&t.index===1-p&&t.frame===75&&t.end===100&&t.mode==='301'),`涂山小玉左右滑 ${p}`);
}
verify(same(directFrames(101010113,10101010),[8])&&same(directFrames(101010114,10101010,1),[7])&&object(101010113).index==='1','涂山小玉切换右滑及清除');
verify(raw.selectors.some(t=>t.enabled&&t.skill===10800210&&t.player===2&&t.group==='4'&&t.params[9]===108002271)&&
  object(108002271).time==='1200'&&[3,4].every(p=>same(directFrames(108002271,10800210,p),[46]))&&
  same(directFrames(108002271,10800210,0),[]),'璐璐卡速蓄二段终结许可、普通二段无注入');
verify(same(raw.bridges.filter(t=>t.enabled&&t.target===10800210&&t.mode==='301'&&[10800203,10800212].includes(t.skill)).map(t=>[t.skill,t.frame,t.end,t.index]),
  [[10800203,47,221,3],[10800212,52,232,4]])&&same(raw.bridges.filter(t=>t.enabled&&t.skill===10800210&&t.mode==='400').map(t=>[t.player,t.frame,t.end,t.index,t.offset]),
  [[0,0,95,1,30],[0,94,163,2,10],[3,0,49,1,15],[3,48,100,2,5],[4,0,49,1,15],[4,48,100,2,5]]),'璐璐卡普三星鸣入口与普通速蓄松手窗');
for(const [skill,player,groupId,frame,delay] of [[10800210,0,1,184,500],[10800210,1,1,10,110],[10800210,2,1,23,110],[10800210,2,2,23,110],
  [10800210,3,1,116,500],[10800210,4,1,116,500],[10800242,0,1,10,500]])
  verify(same(raw.shots.filter(t=>t.enabled&&t.skill===skill&&t.player===player&&t.group===groupId).map(t=>[t.frame,t.delay]),[[frame,0],[frame,delay]]),`璐璐卡两次发射 ${skill}/${player}/${groupId}`);
verify([108002157,108002304].every((el,i)=>object(el).time==='24000'&&object(el).inherit==='true'&&refs(el,10800212,0)[0].group===10+i)&&
  same(refs(108002158,10800212,0).map(t=>t.group),[10,11])&&object(108002158).formula===2063&&object(108002273).time==='24000','智慧之灵两组父增益、属性与召唤分时');
verify(object(112002094).type==='ConfigTImmuneElementParams'&&object(199001240).type==='ConfigTImmuneElementParams'&&
  [[112002094,112002091,11200222,48,55],[199001240,199001048,19900122,37,44]].every(([id,el,skill,first,second])=>
    object(id).params[0]===500&&refs(el,skill,0).some(r=>r.frame===first&&r.route.includes('.'))&&refs(el,skill,0).some(r=>r.frame===second&&!r.route.includes('.'))),'艾妮丝和星临者离场本人先免疫再授予');
verify(object(108003188).whitelist==='65537'&&object(108003188).firstSkill==='10800310'&&refs(108003188,10800313,0).some(t=>t.route.includes('get_injectElementDataList'))&&
  [108003190,108003191].every(el=>object(el).refs.every((t:Ref)=>!t.enabled||t.skill!==10800310&&t.skill!==10800341))&&
  same(raw.bridges.filter(t=>t.enabled&&t.skill===10800310&&t.mode==='400').map(t=>[t.group,t.frame,t.end,t.target,t.index,t.offset]),
    [[0,0,29,10800310,1,0],[10,25,67,10800341,0,0],[10,52,209,10800342,0,0],[16,14,211,10800342,0,0]])&&
  same(raw.shots.filter(t=>t.enabled&&[10800310,10800341].includes(t.skill)).map(t=>[t.skill,t.player,t.frame]),[[10800310,1,1],[10800341,0,1]]),'米蒂加速只开放组零与十六，满蓄子动作清许可');
verify(object(108003189).time==='-1'&&object(108003191).params[12]===108003189&&object(108003191).attr===229&&object(108003191).mode==='2'&&
  same(object(108003210).params.slice(12,14),[108003118,108003170])&&[108003118,108003170].every(el=>object(el).time==='24000'&&refs(el,10800342,0)[0].frame===4)&&
  same(raw.shots.filter(t=>t.enabled&&t.skill===10800342).map(t=>t.frame),[3,3,3,3,3,3]),'米蒂释放、箭矢发射和清除次序');
verify(object(102001421).time==='24000'&&object(102001424).time==='-1'&&same(refs(102001429,10200112,0).map(t=>t.frame),[32,37,42,48,54])&&
  raw.summons.some(t=>t.skill===10200122&&t.enabled&&t.frame===51&&t.unit===480122&&!t.delay),'莉莉意志时限、命中风伤与守护生成');
for(const [el,attr,bp,ms] of [[112002123,1,800,24000],[112002405,1,1600,24000],[108002273,8,2000,24000],[108003199,58,2000,24000],
  [199003412,222,2000,15000],[112001279,222,2000,15000],[101007405,52,800,24000],[101007406,54,800,24000],[101007424,52,1000,24000],[101007425,54,1000,24000]]){
  const e=object(el);verify(e.attr===attr&&e.params[0]===bp&&+e.time===ms,`施放属性和持续时间 ${el}`);
}
verify(object(199003404).params[12]===199003403&&[199003411,101007405,101007406,112001279].every((el,i)=>object(el).condition===107214&&object(el).params[11]===(i===3?1:2)),'入场及强化分组定弦授权');
const shieldClock=[[10800510,2,108005424],[10800549,1,108005424],[10800513,0,108005425]].map(([skill,player,el])=>({
  skill,player,shield:directFrames(el,skill,player),marker:directFrames(108005428,skill,player)}));
verify(shieldClock.every(t=>same(t.shield,[0])&&same(t.marker,[1]))&&same(directFrames(650,10800513),[230]),'卡塔露实际反击、星决、冷却标记和地印');
const shieldTrigger=object(108005179),shieldCooldown=object(108005180);
verify(shieldTrigger.triggerInv==='10000'&&same(raw.conditions.filter(t=>t.skill===10800561&&t.path.startsWith(shieldTrigger.path+'.')).map(t=>t.params),[[7,108005428,0,0]])&&
  raw.triggerEffects.some(t=>t.skill===10800561&&t.path===shieldTrigger.path+'.get_triggerEffectList[0]'&&t.target===15&&t.type===0)&&
  shieldCooldown.path.startsWith(shieldTrigger.path+'.get_triggerEffectList[0].get_targetElementUID.')&&shieldCooldown.recoverType==='3'&&shieldCooldown.formula===5&&shieldCooldown.params[0]===-1,'持盾全队减秒、目标及冷却');
verify(pcFormula.get(24)?.functionOutput==='(source.DEF[4]*A)/10000'&&pcFormula.get(2052)?.functionOutput==='(source.DEF[4]*A)/10000+H'&&
  [108005401,108005151,108005402,108005160].every((id,i)=>{
    const e=object(id);return e.condition===24&&e.formula===12&&e.teamShield==='true'&&e.snapshot==='false'&&same(e.params.slice(0,2),[i<2?20000:40000,i%2?24000:-1]);
  }),'四种团队盾公式、时限与来源');
for(const [parent,id,amount,group] of [[108005438,108005150,2000,1],[108005439,108005422,4000,2]]){
  const e=object(id),r=refs(parent,10800522,0)[0];
  verify(r.frame===0&&r.recipient==='1'&&r.group===group&&object(parent).time==='24000'&&e.path.startsWith(object(parent).path+'.get_injectElementDataList[0].')&&
    e.attr===1&&e.mode==='1'&&e.formula===2052&&e.params[0]===amount&&e.params[7]===0,`卡塔露离场按来源防御加攻 ${id}`);
}
const mapleClock={
  grants:liveRefs(199008401).map(r=>[r.skill,r.player,r.frame]),
  body:basicDamage.filter(t=>t.skill===19900813&&!t.player).map(t=>[t.frame,t.el]),
  field:raw.shots.filter(t=>t.skill===19900813&&t.enabled),
  burst:raw.triggerSkills.filter(t=>t.skill===19900810&&t.path.startsWith(object(199008413).path+'.get_triggerEffectList[')),
  blast:refs(199008412,19900842,0).map(t=>t.frame),
};
const mapleBonus=object(199008405);
verify(mapleBonus.snapshot==='true'&&mapleBonus.formula===123&&mapleBonus.params[0]===800&&mapleBonus.attr===1&&mapleBonus.mode==='1'&&
  mapleBonus.condition===102100&&mapleBonus.params[12]===199008404&&mapleBonus.params[8]===0&&mapleBonus.time==='24000'&&
  pcFormula.get(123)?.functionOutput==='(source.ATK[4]*A)/10000'&&
  same(mapleClock.grants.sort(),[[19900810,0,41],[19900813,0,139],[19900825,0,30],[19900849,1,19]].sort()),'枫糖二定弦固定攻击快照和授予入口');
verify(same(mapleClock.body.map(t=>t[0]),[120,123,126,129,132,135,138])&&
  same(mapleClock.field.map(t=>[t.frame,t.delay,t.bullet]),[[131,0,199008015]])&&
  same(raw.bulletElements.filter(r=>r.skill===19900813).map(r=>r.el),[199008038,199008312])&&
  same(refs(550,19900813,0).map(t=>t.frame),[116])&&same(refs(950,19900813,0).map(t=>t.frame),[138,138]),'枫糖星决逐击、法阵发射和产印');
verify(same(mapleClock.burst.map(t=>[t.target,t.param2,t.interrupt]),[[19900842,0,'true']])&&same(mapleClock.blast,[55,58,61,64])&&
  +object(199008414).time===10000&&object(199008413).params[12]===199008414,'枫糖二定弦子技能、冷却和爆炸四击');
verify([199008300,199008401].every((el,i)=>+object(el).time===[10000,24000][i]&&refs(el,19900813,0)[0].frame===139&&refs(el,19900810,0)[0].frame===41)&&
  [199008314,199008315].every(el=>object(el).condition===107217&&same(object(el).params.slice(12,14),[199008300,199008401])&&refs(el,19900813,0)[0].frame===141)&&
  pcFormula.get(107217)?.functionOutput==='source.ELEMENT_LAYERS[M]+source.ELEMENT_LAYERS[N]','枫糖连击先于星决天赋');
verify(refs(199008023,19900812,0)[0].frame===1&&+object(199008023).time===10000&&refs(199008024,19900812,1)[0].frame===0&&
  [0,1].every(p=>refs(950,19900812,p)[0].frame===52+p&&refs(199008409,19900812,p)[0].frame===0&&
    refs(p?199008028:199008026,19900812,p)[0].frame===54-p)&&raw.bridges.some(r=>r.enabled&&r.skill===19900812&&!r.player&&r.inputs==='A123'&&r.frame===60),
  '枫糖星鸣第一段授权、两段印记、增益与连按');
for(const [key,route] of [...Object.entries(paths),['101010',[1.1,4.1,5.1]] as const]){
  const hero=+key,enhanced=route[0]===1.1,expected:number[][]=[],links:number[]=[],sources:number[]=[];
  let offset=0,duration=0;
  for(const [i,node] of route.entries()){
    const id=(n:number)=>hero*100+Math.floor(n),track=(n:number)=>Math.round(n*10)%10;
    const skill=id(node),player=track(node),next=route[i+1];
    const boxes=basicDamage.filter(t=>t.skill===skill&&t.player===player&&(hero!==104001||!t.group));
    for(const b of boxes)expected.push([offset+b.frame,skill,b.el]);
    const shots=raw.shots.filter(t=>t.enabled&&t.skill===skill&&t.player===player&&t.bullet);
    const resources=raw.bulletElements.filter(r=>r.skill===skill&&r.player===player);
    for(const s of shots){
      if(skill===19900804){verify(!resources.length&&boxes.length===9&&s.frame===11,'枫糖普四无独立弹道伤害资源');continue;}
      if(skill===10700103&&!player)continue;
      sources.push(s.row);
      const at=offset+s.frame+s.delay*0.06;
      if(skill===10100304||skill===10100305){
        const spawn=resources.map(t=>roots.get(t.el)).find(t=>t?.type==='ConfigTSummonElementParams')!;
        verify(+spawn.life===2500&&!Number(spawn.delay),`普攻地爆 ${skill}`);
        for(const r of basicDamage.filter(t=>t.skill===Number(spawn.unit)*100+1&&!t.player))expected.push([at+r.frame,r.skill,r.el]);
      }else{
        const attacks=resources.filter(t=>roots.get(t.el)?.type==='ConfigTDamageElementParams'&&references.has(`${skill}:${t.el}`));
        verify(attacks.length===(skill===10101404?2:1),`普攻弹道资源 ${skill}/${player}`);
        for(const {el} of attacks){
          const n=({101010091:10,101014032:3,108002002:2,108002005:2} as Record<number,number>)[el]??1;
          for(let j=0;j<n;j++)expected.push([at,skill,el]);
        }
      }
    }
    if(skill===10100804){
      const source=object(101008023),parent=refs(101008023,skill,0)[0],child=refs(101008022,skill,0)[0];
      verify(source.immediate==='false'&&+source.frequency===4&&+source.period===100&&parent.slot===child.slot&&child.route.startsWith(parent.route+'.resolved.view.get_triggerEffectList'),'佩佩定时追击');
      for(let j=1;j<=+source.frequency;j++)expected.push([offset+parent.frame+j*+source.period*.06,skill,child.el]);
    }
    verify(fpsBySkill.get(skill)===60&&!!(shots.length+boxes.length),`连段输入 ${skill}/${player}`);
    if(next===undefined){duration=ms60(offset+rawLengths.get(skill)!.get(player)!);break;}
    if(skill===10100701){offset+=shots[0].frame;continue;}
    const options=raw.bridges.filter(t=>t.enabled&&t.skill===skill&&t.player===player&&t.target===id(next)&&t.index===track(next)&&!t.offset&&(!t.inputs||t.inputs.includes('A')));
    verify(options.length===1,`连段入口 ${skill}/${player}→${next}`);
    const bridge=options[0];
    if(!bridge)continue;
    const wait=skill===10101403||skill===10101004&&enhanced?Math.max(...boxes.map(t=>t.frame)):0;
    verify(wait<bridge.end,`连段后半 ${skill}`);
    links.push(bridge.row);offset+=Math.max(bridge.frame,wait);
  }
  const team=assembleTeam(catalog,[{heroId:key,grade:0,level:100,pet:null,equipment:[]}]);
  const basic=team.actions.find(a=>a.kind==='普攻'&&!a.component.rubyStage&&!a.requirePayment&&(a.component.block==='10101001:1')===enhanced)!;
  const segments=team.replay(enhanced?[team.actions.find(a=>a.kind==='星决技'&&!a.requirePayment)!,basic]:[basic]);
  const result=simulateRotation({actors:team.actors,data,effects:[],waves:targetWave(),segments,strict:true});
  const actual=result.rows.filter(r=>r.category==='普攻'&&!r.skipped&&!r.derived&&r.type==='normal').map(r=>[r.timeMs-r.startMs,Number(r.calculations![0].result.component.nativeSkillId),r.calculations![0].result.component.nativeElementId]);
  expected.sort((a,b)=>a[0]-b[0]);
  verify(!!result.completed&&basic.durationMs===duration&&same(actual,expected.map(([f,s,e])=>[ms60(f),s,e])),`完整连段 ${key}/${enhanced} ${actual.length}/${expected.length} ${basic.durationMs}/${duration}`);
  basicChains.push({hero,enhanced,duration,links,expected,sources});
}
verify(same(new Set(basicChains.map(c=>String(c.hero))),new Set(raw.heroes)),'全角色基础普攻回放名册');
const timedReceipts=[[10100313,150,193,207,223],[10100322,150,57],[10400112,450,20],[10400113,450,100,110],[10100713,650,157,171,240],
  [10700312,850,21,94],[10900205,850,26],[10900213,950,156],[10100812,650,11],[10100813,650,208],[10101005,750,31]].map(([skill,el,...frames])=>{
  const direct=refs(el,skill,0).filter(t=>/^get_toOwnElement(Base)?Datas\[\d+\]$/.test(t.route));
  verify(same(direct.map(t=>t.frame),frames)&&direct.every(t=>basicDamage.some(b=>b.skill===skill&&!b.player&&b.slot===t.slot&&b.frame===t.frame)),`同槽产印 ${skill}`);
  return {skill,el,frames,rows:direct.map(t=>t.row)};
});
verify(+object(101014134).frequency===2&&+object(101014134).period===125&&object(101014134).immediate==='false'&&refs(101014133,10101449,1)[0].frame===18,'兰香子精准防御追击');
verify(refs(101014086,10101404,0)[0].frame===28&&refs(109001270,10900125,0)[0].frame===31,'木棺与璀璨注入');
const abbyEnergy=[107003163,107003164].flatMap(el=>refs(el,10700312,0).map(t=>{
  const e=object(el);
  verify(e.condition===1&&e.formula===3&&basicDamage.some(b=>b.skill===t.skill&&b.slot===t.slot&&b.frame===t.frame&&!b.player),'阿比星鸣同槽额外回能');
  return [t.frame,e.params[0]/10000];
})).sort((a,b)=>a[0]-b[0]);
verify(same(abbyEnergy.map(t=>t[1]),[.5,.5,.5,.5,.5,1,.5,.5,.5])&&abbyEnergy[5][0]===94,'阿比星鸣九次额外蓄能');
verify([1,2].every(p=>[109002425,109002407,109002426].every(el=>refs(el,10900241,p)[0]?.frame===0))&&+object(109002426).time===10000&&
  [109002425,109002407].every(el=>object(el).condition===107212&&object(el).params[13]===109002426)&&refs(109001171,10900113,0)[0].frame===0&&
  [0,1].every(p=>refs(199003407,19900343,p)[0].frame===0),'夏儿四弦起手回能与共享冷却、末音刷新及诺诺减秒');
verify(refs(101008189,10100813,0)[0].frame===214&&object(101008189).snapshot==='false'&&object(101008189).consume==='false'&&+object(101008189).minimum===2,'星决产地后检查两枚同属性印记');
verify(refs(109002182,10900212,0)[0].slot===refs(109002116,10900212,0)[0].slot&&object(109002182).params[0]===2000&&+object(109002181).time===16000&&object(109002181).params[9]===109002180,'夏儿第七击后攻击提升');
for(const el of [109002157,109002438])verify(+object(el).time===8000&&refs(el,10900212,0)[0].frame===0&&refs(el,10900213,0)[0].frame===220,'夏儿技能后8秒 '+el);
for(const player of [1,2])verify(refs(109002375,10900241,player)[0].frame===54&&raw.bridges.some(b=>b.enabled&&b.skill===10900241&&b.player===player&&b.target===10900204&&b.offset===8&&b.frame===(player===1?103:148)),'投枪持印及衔接 '+player);
const heavyThrust=[...raw.tracks.filter(t=>t.skill===10800110&&t.player===1&&t.enabled&&object(t.el)?.type==='ConfigTDamageElementParams'),...sharedHits.filter(t=>t.skill===10800110)].sort((a,b)=>a.frame-b.frame);
// 原始轨道按动作、播放器、元素分别数，不让两组同倍率的错配被总和抵消。
const directBasics = new Set(['102001','111001','112001','199001','199002']);
const groupedTracks=group(raw.tracks.filter(t=>t.enabled&&t.group!==0&&raw.groups[t.skill]==='hero'&&object(t.el)?.type==='ConfigTDamageElementParams'),
  t=>[t.skill,t.player,t.group,t.el].join(':'));
const branchInputs=[[10100705,0],[10100749,1],[10800149,1],[10800501,0],[10800502,0],[10800503,0],[11200121,0]].map(([skill,player])=>({skill,player,
  frames:raw.tracks.filter(t=>t.enabled&&t.skill===skill&&t.player===player&&references.has(`${skill}:${t.el}`)).sort((a,b)=>a.frame-b.frame)}));
let branchHits=0, fireHits=0;
const fireSources=[[10100310,101003066,101003103,48012401,101003104,101003110],[10100341,101003017,101003107,48012501,101003105,101003111]].map(([skill,ball,spawn,owner,ground,burst])=>{
  const launch=raw.shots.filter(t=>t.enabled&&t.skill===skill&&!t.player);
  const links=raw.bulletElements.filter(t=>t.skill===skill&&!t.player).map(t=>t.el);
  verify(launch.length===1&&!launch[0].delay&&same(links,[ball,spawn])&&+object(spawn).unit*100+1===owner&&+object(spawn).life===2500,`球体生成 ${skill}`);
  const start=launch[0].frame;
  const frames=(el:number)=>raw.tracks.filter(t=>t.enabled&&t.skill===owner&&t.el===el&&!t.player).map(t=>t.frame+start).sort((a,b)=>a-b);
  return {skill,ball,owner,ground,burst,start,frames:frames(ground),extra:frames(burst)};
});
const boxingBridges=raw.bridges.filter(t=>t.enabled&&t.skill===10100704&&t.target===10100704&&t.mode==='010');
verify(same(boxingBridges.map(t=>[t.player,t.frame,t.index]),[[0,13,1],[1,36,2],[2,28,3],[3,28,4],[4,28,5]]),'芃芃连续输入五个阶段');
verify([101007219,101007225].every(el=>refs(el,10100705,0).some(t=>t.frame===41))&&object(101007219).params[0]===-1&&object(101007225).params[0]===20000,'派生重击冷却与回能注入');
const fourthShots=raw.shots.filter(s=>s.skill===10101004 && s.player===0 && !s.group && s.enabled && s.bullet===101010001);
verify(same(fourthShots.map(s=>s.frame),[10,14,18,22]),'涂山小玉第四段发射次数');
for(const owner of [19900101,19900201]) for(const parent of [owner+9,owner+11]) {
  verify(raw.bridges.some(w=>w.enabled && w.skill===parent && w.target===owner && w.index===1 && w.inputs==='A' && !w.offset),`突刺衔接 ${parent}`);
}
verify(same(raw.shots.filter(s=>s.skill===10101042&&s.enabled&&!s.group).map(s=>[s.player,s.frame,s.bullet]),[[0,53,101010015],[1,31,101010016]]),'特殊重击两种发射源');
let heroBuilds=0, checkedFrames=0, patternFrames=0, aggregateChecks=0, wisdomHits=0;
const wisdomTracks=raw.summons.filter(s=>s.enabled&&s.skill===10800212&&s.player===0).map(s=>{
  const owner=s.unit*100+1;
  const track=raw.tracks.filter(t=>t.enabled&&t.skill===owner&&t.player===0).sort((a,b)=>a.frame-b.frame);
  verify(s.frame===30&&s.cap===2&&s.count===1&&!s.delay&&track.length===(s.group===10?40:80)&&
    track.every(t=>t.frames===1&&object(t.el).formula===2&&t.frame*1000/60<s.life),`智慧之灵来源 ${owner}`);
  return {owner,track,group:s.group};
}).sort((a,b)=>a.group-b.group);
verify(same(wisdomTracks.map(t=>t.owner),[48006801,48006101]),'智慧之灵两组互斥召唤');
// 先从对敌注入反查完整分支，不从页面候选推断该分支应有的元素。
const selectedTracks: [string,number,number][] = [
  ['01:0',1,0],['01:0',2,0],['01:0',3,0],['01:0',3,1],['01:0',3,2],['01:0',3,3],['01:0',4,0],['01:0',5,0],
  ['01:2',10,1],['01:3',10,0],['01:4',15,0],['01:5',11,0],['12:0',12,0],['12:1',26,0],['13:0',13,0],
  ['21:0',21,0],['21:1',25,0],['21:2',49,1],
];
const expectedTracks=selectedTracks.map(([block,suffix,player])=>{
  const owner=10400100+suffix;
  const events=raw.tracks.filter(t=>t.skill===owner && t.enabled && t.group===0 && t.player===player && references.has(`${owner}:${t.el}`))
    .sort((a,b)=>a.frame-b.frame).map(t=>[t.el,t.frame]);
  return {block:`104001${block}`,owner:String(owner),player,events};
});
const hands=[[10400103,0],[10400103,1],[10400103,2],[10400103,3],[10400104,0],[10400105,0],[10400111,1]].map(([skill,player],i)=>({
  skill,player,stage:i<4?i:0,window:['third','third','third','third','fourth','fifth','jump'][i],
  events:raw.tracks.filter(t=>t.skill===skill&&t.enabled&&t.player===player&&t.group===1).sort((a,b)=>a.frame-b.frame),
}));
const fireCosts=hands.map(({skill,player,events},i)=>{
  const [marker]=refs(104001631,skill,player),[payment]=refs(104001641,skill,player);
  verify(marker.frame+1===payment.frame&&payment.frame===[17,12,10,12,7,24,7][i]&&marker.slot===payment.slot&&
    payment.route==='get_elementDataList[0]'&&events.every(t=>t.frame>payment.frame),`鬼手消费 ${skill}/${player}`);
  return {skill,player,at:payment.frame,row:payment.row};
});
verify([104001631,104001641].every(el=>object(el).condition===102100&&object(el).params[12]===104001132&&object(el).params[19]===1)&&
  [104001597,104001581].every((el,i)=>refs(el,10400103,0).some(t=>t.frame===17&&t.route.endsWith(`get_notDelElementDataList[${i}]`)))&&
  object(104001581).destroySelf==='1'&&refs(104001132,10400103,0)[0].route.endsWith('get_notDelElementDataList[1].resolved.view.get_elementDataList[0]')&&
  object(104001132).max==='6'&&object(104001132).time==='-1'&&[104001597,104001605].every((el,i)=>object(el).time==='15000'&&object(el).max==='6'&&
    object(el).attr===[60,7][i]&&object(el).params[0]===[800,500][i]&&object(el).params[11]===[4,1][i]),'鬼手扣一层与独立叠层属性');
for(const [skill,player,frame,el,count] of [[10400105,0,84,104001628,2],[10400112,0,20,104001582,3],[10400113,0,100,104001583,4],
  [10400121,0,61,104001593,2],[10400121,0,61,104001599,3],[10400110,0,120,104001627,4],[10400110,0,120,104001629,3],
  [10400110,3,58,104001627,4],[10400110,3,58,104001629,3],[10400149,0,3,104001626,2]]){
  verify(object(el).params[0]===count&&refs(el,skill,player).some(t=>t.frame===frame&&t.route.startsWith('get_toOwnElementBaseDatas[')),`业火命中 ${el}/${player}`);
}
verify(inputLinks(10400149,0,10400149).some(t=>same(t,[20,348,1,0,0,'A','011']))&&rawLengths.get(10400149)?.get(1)===207&&
  same(inputLinks(10400125,0,10400111),[[40,135,1,0,0,'A','301']])&&!refs(104001641,10400111,0).length&&
  same(refs(104001626,10400149,0).map(t=>t.group),[1,2,3]),'招架与反击跃击跳转');
const refill=object(104001601);
const exhausted=object(104001541);
verify([refill,exhausted].every(t=>t.combine==='3'&&t.counter==='1'&&t.frequency==='1'&&t.triggerTimes==='1'&&t.triggerInv==='0')&&
  object(104001132).combine==='4'&&object(104001602).combine==='3','业火合层及四弦六弦监听替换、计数和触发间隔');
verify(same(raw.inventory.filter(t=>t.triggerType==='1'&&t.triggerEvent==='55').map(t=>t.el),[510200701]),'伤害附加事件55仅见独立触发器');
const removalListeners=raw.inventory.filter(x=>x.triggerType==='1'&&x.triggerEvent==='12').map(x=>({el:x.el,row:x.row,name:x.name,
  conditions:raw.conditions.filter(t=>t.skill===x.id&&t.path.startsWith(x.path+'.get_triggerConditionList')).map(t=>t.params)}));
verify(removalListeners.length===11&&removalListeners.filter(t=>t.conditions.some(c=>c[0]===13)).length===10&&
  removalListeners.filter(t=>t.conditions.some(c=>c[0]===13&&c[1]===104001132)).length===2,'事件12与条件13的同类监听');
verify(refill.triggerType==='1'&&refill.triggerEvent==='12'&&refill.time==='-1'&&refill.frequency==='1'&&refill.immediate==='false'&&
  refill.params[11]===6&&refs(104001601,10400113,0).some(t=>t.frame===105&&t.route==='get_elementDataList[0]')&&
  raw.conditions.some(t=>t.skill===10400113&&t.path.startsWith(refill.path+'.get_triggerConditionList')&&same(t.params,[13,104001132,0,0]))&&
  refs(104001602,10400113,0).some(t=>t.route.endsWith('get_triggerEffectList[0].get_targetElementUID'))&&object(104001602).params[0]===6&&
  refs(104001601,10400113,0).some(t=>t.route.endsWith('get_triggerEffectList[1].get_targetElementUID.resolved.view.get_elementDataList[0]'))&&
  !refs(104001581,10400113,0).length,'六弦挂载一次性监听与自清除，不在星决预扣业火');
let handHits=0;
const boundGroups=new Map<string,Set<string>>();
// 对跨播放器、旧键拆行和实付替换，从原始事件重新拼完整路径，再与实队分享回放逐击对照。
// 仅在整条路径通过时登记该档位，时钟相同的其他播放器不随之登记。
const replayGroups=new Map<string,Set<string>>();
const tapTrigger=object(108001190);
verify(same(directFrames(108001190,10800110,0),[0])&&tapTrigger.immediate==='true'&&
  raw.conditions.some(t=>t.skill===10800110&&t.path.startsWith(tapTrigger.path+'.')&&same(t.params,[1,108001191,0,0]))&&
  raw.triggerSkills.some(t=>t.skill===10800110&&t.target===10800110&&t.param3===1&&t.path.startsWith(tapTrigger.path+'.'))&&
  refs(108001191,10800110,1).some(r=>r.frame===17&&r.slot===36&&r.route.endsWith('get_elementDataList[2]'))&&
  same(inputLinks(10800110,1,10800110).filter(t=>t[6]==='400'),[[0,19,3,0,0,'A123','400'],[17,120,2,0,0,'A123','400']]),'炽腾起手跳转、松手和许可消耗');
const tapHits=(player:number)=>basicDamage.filter(t=>t.skill===10800110&&t.player===player).map(t=>[t.frame,t.skill,t.el]);
for(const p of [0,3])verify(rawLengths.get(10800110)?.get(p)===190&&same(tapHits(p),[9,16,23,30,51].map(f=>[f,10800110,f===51?108001024:108001020]))&&
  inputLinks(10800110,p,0).some(t=>same(t,[65,275,0,0,1,'A123','300']))&&[108001192,108001204,108001268].every(el=>!refs(el,10800110,p).length),`普通重击与早松手 ${p}`);
verify(rawLengths.get(10800110)?.get(2)===197&&same(refs(108001268,10800110,2).map(t=>[t.frame,t.route]),[[33,'get_toOwnElementBaseDatas[1]']])&&same(refs(108001192,10800110,2).map(t=>t.frame),[33,39,43,47])&&
  same(refs(108001206,10800110,2).map(t=>t.frame),[39,43,47]),'中途松手独立收尾');
const chiyoEntries=[[10400149,1,0,0,0,32,40],[10400112,0,104001630,1,20,79,115],
  [10400110,0,104001140,2,120,186,222],[10400110,3,104001140,2,58,126,162],[10400113,0,104001607,6,280,294,330]]
  .map(([skill,player,el,rank,frame,start,end])=>{
    const bridge=raw.bridges.find(t=>t.enabled&&t.skill===skill&&t.player===player&&t.target===10400103&&!t.index&&!t.offset&&t.mode==='001'&&t.inputs==='A');
    verify(bridge?.frame===start&&bridge.end===end&&bridge.group===(el?4:0),`源千代普三入口 ${skill}/${player}`);
    if(el)verify(object(el).time==='5000'&&object(el).condition===107214&&object(el).params[11]===rank&&
      refs(el,skill,player).some(r=>r.frame===frame&&r.route.startsWith('get_toOwnElementBaseDatas['))&&
      raw.selectors.some(t=>t.enabled&&t.skill===skill&&t.player===player&&t.params[12]===el)&&
      raw.bridges.some(t=>t.enabled&&t.skill===skill&&t.player===player&&t.group===3&&t.target===10400101&&t.frame===start&&t.end===end),`普三定弦与组选择 ${el}/${player}`);
    const last=Math.max(...basicDamage.filter(t=>t.skill===skill&&t.player===player&&!t.group).map(t=>t.frame));
    return {skill,player,rank,frame,el,start,end,last,bridge:bridge?.row,checks:0};
  });
const chiyoBody=basicChains.find(c=>c.hero===104001)!.expected.filter(([,s])=>s>=10400103).map(([f,s,e])=>[f-56,s,e]);
const boxingChain=basicChains.find(c=>c.hero===101007)!.expected.filter(([,s])=>s===10100704);
const enhancedHits=basicDamage.filter(t=>t.skill===10100712&&t.player===1).map(t=>[t.frame,t.skill,t.el]);
const guardHits=basicDamage.filter(t=>t.skill===10100749&&t.player===1).map(t=>[t.frame,t.skill,t.el]);
const fullCharge=basicDamage.filter(t=>t.player===3&&(t.skill===11200110||t.skill===11200141))
  .map(t=>[t.frame+(t.skill===11200141?release:0),t.skill,t.el]);
for(const t of refs(112001196,11200141,3).filter(t=>t.route.includes('List_1')))fullCharge.push([release+t.frame,t.skill,t.el]);
const secondBall=fireSources[1];
const groundHits=[...secondBall.frames.map(f=>[f,secondBall.owner,secondBall.ground]),...secondBall.extra.map(f=>[f,secondBall.owner,secondBall.burst])].sort((a,b)=>a[0]-b[0]);
const wingSwitch=object(111001500),wingGrant=object(111001553);
verify(+wingSwitch.time===2000&&+wingSwitch.skill===11100105&&+wingSwitch.index===3&&
  same(refs(111001500,11100112,0).map(t=>t.frame),[11,29,38,46,69,73])&&refs(111001578,11100105,3)[0].frame===0&&
  +wingGrant.time===20000&&+wingGrant.max===6&&[11100112,11100113].every(s=>refs(111001550,s,0)[0].frame===0),'追击入口替换及一定弦起手层数');
const wingLinks=raw.bridges.filter(t=>t.enabled&&t.skill===11100105&&t.player>=3&&t.target===11100105&&t.inputs==='A'&&!t.offset);
verify(same(wingLinks.map(t=>[t.player,t.index,t.frame,t.end]),[[3,4,31,69],[4,5,73,109]]),'星鸣追击后两段输入窗口');
const wingFrames=(p:number)=>basicDamage.filter(t=>t.skill===11100105&&t.player===p).map(t=>[t.frame,t.group,t.el]);
verify([0,1,2].every(p=>same(wingFrames(p),wingFrames(p+3))&&rawLengths.get(11100105)!.get(p)===rawLengths.get(11100105)!.get(p+3))&&
  [111001501,111001502,111001503,111001504,111001505,111001506].every(el=>{
    const p=el<111001504?1:2;
    return [p,p+3].every(n=>same(refs(el,11100105,n).map(t=>t.frame),[p===1?60:25]));
  }),'两套追击时钟、实付判断及分支一致');
const chaseHits=[2,5].flatMap(player=>[1,2].map(group=>{
  const root=refs(111001504,11100105,player)[0];
  const first=refs(group===1?111001505:111001506,11100105,player).filter(t=>t.slot===root.slot&&t.route.includes(`List_${group}[`));
  verify(first.length===1&&first[0].frame===root.frame&&root.frame===25,'第三段追击消费与首击');
  const hits=[...first,...basicDamage.filter(t=>t.skill===11100105&&t.player===player&&t.group===group)].map(t=>[t.frame,t.skill,t.el]);
  return {player,group,hits};
}));
function checkGroupReplay(id:string,lv:number,grade:number,selected:Record<string,number>){
  const team=assembleTeam(catalog,[{heroId:id,grade,level:100,pet:null,equipment:[]}],{[id]:selected});
  const run=(...ids:string[])=>{
    const segments=team.replay(ids.map(s=>team.actions.find(a=>a.id===`0:${id}${s}`)!));
    const result=simulateRotation({actors:team.actors,data,effects:[],waves:targetWave(),segments,strict:true});
    verify(!!result.completed,`条件组实队 ${id}/${lv}/${grade} ${ids}`);
    return result.rows.filter(t=>!t.skipped&&t.type==='normal');
  };
  function compare(rows:ReturnType<typeof run>,expected:number[][],groups:string[]){
    const sources=new Set(expected.map(([,s])=>s));
    const actual=rows.flatMap(r=>{
      const d=r.calculations?.[0]?.result.component;
      return d&&sources.has(Number(d.nativeSkillId))?[[r.timeMs-r.startMs,Number(d.nativeSkillId),d.nativeElementId,d.ratio]]:[];
    });
    const ok=actual.length===expected.length&&expected.length>0&&expected.every(([frame,skill,el],i)=>{
      const [at,owner,element,ratio]=actual[i];
      return ms60(frame)===at&&skill===owner&&el===element&&Math.abs(ratio!-ratios.get(`${skill}:${lv}:${el}:${grade}`)!)<1e-7;
    });
    verify(ok,`条件组回放 ${groups} ${lv}/${grade} ${actual.length}/${expected.length}`);
    if(!ok)return;
    for(const key of groups){
      const source=groupedTracks.get(key);
      if(!source||!source.every(t=>expected.some(([,s,el])=>t.el===el&&s===t.skill))){verify(false,`条件来源 ${key}`);continue;}
      if(!replayGroups.has(key))replayGroups.set(key,new Set());
      replayGroups.get(key)!.add(`${lv}:${grade}`);
    }
  }
  if(id==='104001'){
    const third=team.actions.find(a=>a.id.endsWith(':third'))??{...team.actions.find(a=>a.kind==='普攻')!,parts:team.actions.find(a=>a.kind==='普攻')!.parts!.slice(4).filter(p=>!p.component.ghostHand)};
    for(const entry of chiyoEntries){
      if(grade<entry.rank)continue;
      const {skill,player,start,last}=entry;
      const action=(s:string)=>team.plans.find(p=>p.id===`0:${id}${s}`)!.segment;
      const lead=action(skill===10400149?'21:2':skill===10400110?'01:2':skill===10400112?'12:0':'13:0');
      const segments=team.replay([...(player===3?[action('12:0')]:[]),lead,third]);
      const result=simulateRotation({actors:team.actors,data,effects:[],waves:targetWave(),segments,strict:true});
      const rows=result.rows.filter(t=>t.category==='普攻');
      const pre=result.rows.find(t=>t.calculations?.[0]?.result.component.nativeSkillId===String(skill));
      verify(!!result.completed&&rows.length===27&&!!pre&&rows[0].startMs-pre.startMs===ms60(Math.max(last,start)+(skill===10400149?20:0))&&Math.max(last,start)<entry.end,`普三起点 ${skill}/${player}/${grade}/${lv}`);
      compare(rows,chiyoBody,[]);
      entry.checks++;
    }
  }else if(id==='108001'){
    const rows=run('12:0','01:1','01:2').filter(t=>t.category==='重击');
    const taps=rows.slice(0,5),held=rows.slice(5);
    verify(taps.every(r=>r.calculations?.[0]?.result.component.hitPlayer===3)&&held.length===16&&held[0].startMs-taps[0].startMs===ms60(65),`炽腾点按再长按 ${lv}/${grade}`);
    compare(taps,tapHits(3),[108001020,108001024].map(el=>`10800110:3:1:${el}`));
    compare(held,heavyThrust.map(t=>[t.frame,t.skill,t.el]),[]);
    const release=run('12:0','01:2:release').filter(t=>t.category==='重击');
    verify(release.length===4&&release.every(t=>t.calculations?.[0]?.result.component.hitPlayer===2),`炽腾中途松手 ${lv}/${grade}`);
    compare(release,refs(108001192,10800110,2).map(t=>[17+t.frame,t.skill,t.frame===33?108001186:108001206]),[]);
  }else if(id==='101007'){
    const rows=run('01:0','01:2','12:0');
    compare(rows,boxingChain,['2:1:101007017','3:1:101007017','4:1:101007116','5:1:101007204','5:1:101007185'].map(k=>`10100704:${k}`));
    compare(rows,enhancedHits,[101007220,101007141,101007144].map(el=>`10100712:1:1:${el}`));
  } else if(id==='101003')compare(run('12:0','01:2'),groundHits,['48012501:0:1:101003105','48012501:0:2:101003111']);
  else if(id==='112001'){
    compare(run('13:0','01:4'),fullCharge,['11200110:3:1:112001180','11200141:3:1:112001190','11200141:3:1:112001264']);
    if(grade){
      const fourth=basicDamage.filter(t=>t.player===4&&t.skill===11200110).map(t=>[t.frame,t.skill,t.el]);
      const expected=[...fourth,...fullCharge.filter(([,s])=>s===11200141)];
      const rows=run('12:0','01:4').filter(t=>t.category==='重击');
      verify(fourth.length===9&&rows.every(t=>t.startMs===ms60(heavyLinks[1].frame)),`星鸣接第三型起手 ${lv}/${grade}`);
      compare(rows,expected,['11200110:4:1:112001180']);
    }
  }
  else for(const {player,group,hits} of chaseHits){
    if(player===5&&grade)continue;
    const rows=run('12:0',...(!grade&&player===2?['01:0']:[]),'01:1','01:2',group===2?'01:3:paid:风1':'01:3');
    const start=rows.at(-1)!.startMs;
    compare(rows.filter(r=>r.startMs===start),hits,[`11100105:${player}:${group}:${group===2?111001250:111001222}`]);
  }
}
const byElement=group([...groupedTracks.keys()],key=>{const [skill,,,el]=key.split(':');return `${skill}:${el}`;});
const lumiChecks=[];
// 非默认条件组之外，按原始攻击框单独核对编辑顺序与时间先后相反的常规动作。
const reverseChecks=[[10100825,0,3],[10700325,0,4],[10700349,1,4],[11100149,1,5],[19900110,0,3]].map(([skill,player,hits])=>{
  const track=basicDamage.filter(t=>t.skill===skill&&t.player===player).sort((a,b)=>a.frame-b.frame);
  verify(track.length===hits&&track.every(t=>!t.group),`反序动作直接攻击框 ${skill}`);
  return {skill,player,track:track.map(t=>({frame:t.frame,element:t.el,row:t.row})),samples:0};
});
for(const id of raw.heroes) for(let grade=0;grade<=6;grade++) for(let lv=1;lv<=12;lv++) {
  const selected=Object.fromEntries(catalog.heroes[id].skills.map(s=>[s.id,Math.min(lv,s.levels.length)]));
  const damage=compileSkills(id,catalog.heroes[id],selected,catalog.bundle,grade).flatMap(s=>s.damage);
  const reverse=reverseChecks.filter(r=>Math.floor(r.skill/100)===+id);
  if(reverse.length){
    const team=assembleTeam(catalog,[{heroId:id,level:100,grade,pet:null,equipment:[]}],{[id]:selected});
    for(const check of reverse){
      const {skill,player,track}=check;
      const plan=team.plans.find(p=>Number(p.parts[0].component.nativeSkillId)===skill&&p.parts.some(t=>t.component.nativeElementId===track[0].element))!;
      const segments=team.replay([plan.segment]);
      const result=simulateRotation({actors:team.actors,data,waves:targetWave(),effects:[],segments,strict:true});
      const ok=result.completed&&segments.length===1&&plan.durationMs===ms60(rawLengths.get(skill)!.get(player)!)&&
        result.rows.length===track.length&&track.every(({frame,element},i)=>{
          const row=result.rows[i],d=row.calculations?.[0]?.result.component;
          return row.timeMs-row.startMs===ms60(frame)&&d?.nativeElementId===element&&
            Math.abs(d.ratio-ratios.get(`${skill}:${lv}:${element}:${grade}`)!)<1e-7&&
            row.segmentId===segments[0].parts?.find(p=>p.component.nativeElementId===element)?.id;
        });
      verify(!!ok,`反序动作逐击与原编辑行 ${skill}/${lv}/${grade}`);
      if(ok)check.samples++;
    }
  }
  if(['101003','101007','104001','108001','111001','112001'].includes(id))checkGroupReplay(id,lv,grade,selected);
  if(id==='107001') {
    const team=assembleTeam(catalog,[{heroId:id,level:100,grade,pet:null,equipment:[]}],{[id]:selected});
    const basic=team.actions.find(a=>a.kind==='普攻')!;
    const echo=team.actions.find(a=>a.kind==='星鸣技'&&!a.requirePayment)!;
    for(const wind of [2,3]) {
      const supply={...basic,parts:basic.parts!.map((p,i)=>i?p:{...p,produce:{风:wind-Number(grade>=1)}})};
      const result=simulateRotation({actors:team.actors,data,waves:targetWave(),effects:[],segments:team.replay([supply,echo]),strict:true});
      const rows=result.rows.filter(r=>r.derived==='露米响应');
      const hits=rows.map(r=>r.calculations![0].result.component);
      verify(!!result.completed&&hits.length===5 && hits.every((h,i)=>{
        const el=i===0||wind<3?107001138:107001159;
        return h.nativeElementId===el && h.ratio===ratios.get(`48005603:${lv}:${el}:${grade}`) && rows[i].marks.风===wind &&
          rows[i].timeMs-rows[i].startMs===Math.round((53+80+i*5)*1000/60);
      }),`露米三枚风印分支 ${lv}/${grade}/${wind}`);
      lumiChecks.push({lv,grade,wind,hits:hits.map(h=>[h.nativeElementId,h.ratio])});
    }
  }
  if(id==='103002'){
    const burst=damage.filter(d=>d.rubyStage&&!d.reference);
    verify(burst.length===12&&burst.every((d,i)=>{
      const skill=Number(d.nativeSkillId),player=d.hitPlayer!;
      const frames=basicDamage.filter(t=>t.skill===skill&&t.player===player).map(t=>[t.frame,t.el]);
      const next=burst[i+1];
      return same(frames,d.hitFrames?.map(f=>[f,d.nativeElementId]))&&(!next||[208,209].every(n=>{
        const change=object(103002000+n+2*i);
        return change.skill===next.nativeSkillId&&+change.index===next.hitPlayer&&refs(change.el,skill,player).some(t=>!t.route.includes('notDel'));
      }));
    }),`红宝石十二段 ${grade}/${lv}`);
  }
  if(id==='108001') {
    const actual=damage.filter(d=>d.block==='10800101:2'&&!d.reference).flatMap(d=>d.hitFrames?.map(f=>[f,d.nativeElementId,d.hitPlayer,d.ratio])??[]).sort((a,b)=>a[0]!-b[0]!);
    verify(same(actual,heavyThrust.map(t=>[t.frame,t.el,t.player,ratios.get(`${t.skill}:${lv}:${t.el}:${grade}`)])),`炽腾长按 ${lv}/${grade}`);
  }
  for(const {skill,player,frames} of branchInputs) if(Math.floor(skill/100)===+id){
    const actual=damage.filter(d=>!d.reference&&d.nativeSkillId===String(skill)).flatMap(d=>d.hitFrames?.map(f=>[d.hitPlayer,f,d.nativeElementId])??[]);
    verify(frames.length>0&&same(actual,frames.map(t=>[player,t.frame,t.el])),`非默认组 ${skill}@${lv}:${grade}`);
    branchHits+=actual.length;
  }
  if(id==='101003')for(const {skill,ball,owner,ground,burst,start,frames,extra} of fireSources){
    const row=damage.find(d=>d.nativeElementId===ground && !d.reference);
    const attacks=[[start,ball,ratios.get(`${skill}:${lv}:${ball}:${grade}`)],...frames.map(f=>[f,ground,ratios.get(`${owner}:${lv}:${ground}:${grade}`)])];
    verify(row?.launchHit?.skill===String(skill)&&same(row.nativeHits,attacks)&&row.firework?.nativeElementId===burst&&same(row.firework.hitFrames,extra)&&
      extra.length===5&&object(burst).condition===101100,`球体与条件引爆 ${skill}@${lv}:${grade}`);
    fireHits+=attacks.length+extra.length;
  }
  if(id==='101007') {
    const guard=damage.filter(d=>!d.reference&&d.nativeSkillId==='10100749').flatMap(d=>d.hitFrames?.map(f=>[f,d.nativeElementId,d.ratio])??[]);
    const valid=guard.length===4&&guardHits.length===4&&guardHits.every(([frame,skill,el],i)=>guard[i][0]===frame&&guard[i][1]===el&&Math.abs(guard[i][2]!-ratios.get(`${skill}:${lv}:${el}:${grade}`)!)<1e-7);
    verify(valid,`精准防御四个旧键 ${lv}/${grade}`);
    if(valid)for(const el of [101007196,101007197]){
      const key=`10100749:1:1:${el}`;
      if(!boundGroups.has(key))boundGroups.set(key,new Set());
      boundGroups.get(key)!.add(`${lv}:${grade}`);
    }
    const sources=raw.tracks.filter(t=>t.skill===10100704&&t.enabled&&references.has(`${t.skill}:${t.el}`)).sort((a,b)=>a.player-b.player||a.frame-b.frame);
    const actual=damage.filter(d=>d.nativeSkillId==='10100704'&&!d.reference).flatMap(d=>Array(d.hits).fill(d.nativeElementId));
    verify(same(actual,sources.map(t=>t.el))&&actual.length===30,`芃芃六播放器 ${grade}/${lv}`);
  }
  const totals=damage.filter(d=>d.reference);
  for(const ref of totals) {
    const parts=damage.filter(d=>!d.reference && (d.referenceKey??d.block)===ref.key);
    const total=parts.reduce((n,d)=>{
      if(d.key==='10800212:0')return n+wisdomTracks[0].track.reduce((s,t)=>s+ratios.get(`${t.skill}:${lv}:${t.el}:0`)!,0);
      if(d.nativeHits) return n+d.nativeHits.reduce((s,[,el])=>s+ratios.get(`${[112001169,112001180].includes(el)?11200110:d.nativeSkillId}:${lv}:${el}:0`)!,0);
      return n+ratios.get(`${d.nativeSkillId}:${lv}:${d.nativeElementId}:0`)!*d.hits;
    },0);
    verify(parts.length>0 && (parts.length>1||parts[0].hits>1) && Math.abs(total-ref.ratio)<=0.501,`正文独立反算 ${ref.key}@${lv}:${grade} ${total}/${ref.ratio}`);
    aggregateChecks++;
  }
  if(id==='108002') {
    const d=damage.find(d=>d.key==='10800212:0');
    const {owner,track}=wisdomTracks[grade?1:0];
    verify(d?.nativeSkillId===String(owner)&&d.hits===track.length&&!!d.summonCast&&same(d.nativeHits,track.map(t=>[t.frame,t.el,ratios.get(`${owner}:${lv}:${t.el}:${grade}`)])),`智慧之灵 ${grade}/${lv}`);
    wisdomHits+=track.length;
  }
  if(id==='104001') {
    for(const {skill,player,stage,window,events} of hands)for(const condition of [1008,1007]) {
      const normal=damage.find(d=>d.ghostHand===window)?.handStages?.[stage];
      const chosen=condition===1007?normal?.chargedVariant:normal;
      const frames=events.filter(t=>object(t.el)?.condition===condition);
      const expected=frames.map(t=>[t.frame,t.el,ratios.get(`${skill}:${lv}:${t.el}:${grade}`)]);
      verify(frames.length>0&&chosen?.hitPlayer===player&&same(chosen.nativeHits,expected),`鬼手 ${skill}/${player}/${condition}@${lv}:${grade}`);
      handHits+=frames.length;
    }
    const actual=damage.filter(d=>!d.reference&&!d.secondary);
    for(const {owner,player,block,events} of expectedTracks) {
      const rows=actual.filter(d=>d.block===block&&d.nativeSkillId===owner && (d.hitPlayer??contactFrames[owner]?.[d.nativeElementId!]?.player)===player);
      const compiledHits=rows.flatMap(d=>d.hitFrames?.map(frame=>[d.nativeElementId,frame])??[]);
      verify(events.length>0 && same(events,compiledHits),`源千代分支 ${block}/${owner}/${player}@${lv}:${grade}`);
      patternFrames+=events.length;
    }
    verify(actual.reduce((n,d)=>n+d.hits,0)===expectedTracks.reduce((n,t)=>n+t.events.length,0),`源千代额外判定 ${lv}:${grade}`);
  }
  if(id==='107003'||id==='112001')checkHeavy(id,grade,lv,damage);
  if(id==='199001'||id==='199002') {
    const el=id==='199001'?199001075:199002006;
    const frames=direct.get(`${id}01:${el}`)?.filter(t=>t.player===1).map(t=>t.frame);
    const stabs=damage.filter(d=>d.tag==='突刺'&&!d.reference);
    verify(stabs.length===2 && stabs.every(d=>d.nativeElementId===el && d.hits===1 && same(d.hitFrames,frames) &&
      d.ratio===ratios.get(`${id}01:${lv}:${el}:${grade}`)),`突刺归属 ${id}/${lv}/${grade}`);
  }
  if(id==='101010') {
    verify(damage.find(d=>d.nativeElementId===101010107)?.hits===fourthShots.length,'第四段按每发一次接触估算');
    for(const [index,first,last,hits] of [[4,101010130,101010157,8],[5,101010155,101010156,12]]) {
      const row=damage.find(d=>d.key===`10101001:${index}`);
      verify(row?.hits===hits && row.nativeElementId===first && row.finalElement?.id===last && !row.hitFrames &&
        [first,last].every(el=>Math.abs(row.ratio-ratios.get(`10101042:${lv}:${el}:${grade}`)!)<1e-7),`特殊重击估算分组 ${index}/${lv}/${grade}`);
    }
  }
  if(id==='101007'||id==='107003'||id==='101010') {
    const groups = id==='101007' ? [[10100710,1,0,[101007098,101007029,101007104]]] as const
      : id==='101010' ? [[10101002,0,0,[101010084,101010150]]] as const
      : [[10700301,0,1,[107003122]],[10700302,0,0,[107003008,107003010]],[10700303,0,0,[107003116,107003202]]] as const;
    for(const [owner,player,trackGroup,els] of groups) for(const el of els) {
      const frames=object(el).refs.filter((r:Ref)=>r.enabled&&r.player===player&&r.group===trackGroup&&r.skill===owner&&/^get_element(Base|Id)Datas\[\d+\]$/.test(r.route));
      const row=damage.find(d=>d.nativeSkillId===String(owner)&&d.nativeElementId===el);
      verify(frames.length>0&&frames.length===row?.hits,`分支命中 ${owner}/${el}@${lv}:${grade}`);
    }
  }
  if(directBasics.has(id)) {
    const rows=damage.filter(d=>d.block===`${id}01:0`);
    const byStage=new Map<string,number>();
    for(const d of rows) {
      const owner=d.nativeSkillId!;
      const frames=direct.get(`${owner}:${d.nativeElementId}`)?.filter(t=>t.player===0).map(t=>t.frame).sort((a,b)=>a-b)??[];
      if(owner===id+'01' && id!=='102001' && id!=='111001') verify(d.hits===1,`首段 ${id}`);
      else {
        verify(frames.length>0 && d.hits===frames.length && same(frames,d.hitFrames),`普攻判定 ${owner}/${d.nativeElementId}@${lv}:${grade}`);
        checkedFrames+=frames.length;
      }
      byStage.set(owner,(byStage.get(owner)??0)+d.hits);
    }
    const stages=id==='102001'?[3,4,6,5,5]:id==='111001'?[2,6,5,5]:id==='112001'?[1,2,3,3,8]:[1,4,6,4,5];
    verify(same([...byStage.values()],stages),`普攻阶段 ${id}@${lv}:${grade}`);
  }
  for(const d of damage) if(!d.reference&&!d.inactiveVariant) {
    // 独立按播放器、元素和帧核对，合计横跨多个组时只比较该组在整条轨道的实际位置。
    for(const part of d.handStages?.flatMap(p=>[p,p.chargedVariant!])??[d]) {
      const skill=part.nativeSkillId,player=part.hitPlayer??contactFrames[skill!]?.[part.nativeElementId!]?.player;
      const hits=part.nativeHits??part.hitFrames?.map(f=>[f,part.nativeElementId!,part.ratio] as const);
      if(!skill||!hits)continue;
      for(const el of unique(hits.map(h=>h[1])))for(const key of byElement.get(`${skill}:${el}`)??[]) {
        const source=groupedTracks.get(key)!;
        if(source[0].player!==(player??0))continue;
        const expected=ratios.get(`${skill}:${lv}:${el}:${grade}`);
        const actual=hits.filter(t=>t[1]===el);
        const available=actual.slice();
        if(source.every(t=>{
          const index=available.findIndex(h=>h[0]===t.frame&&Math.abs(h[2]-expected!)<1e-7);
          if(index<0)return false;
          available.splice(index,1);return true;
        })) {
          if(!boundGroups.has(key))boundGroups.set(key,new Set());
          boundGroups.get(key)!.add(`${lv}:${grade}`);
        }
      }
    }
    if(d.finalElement) {
      add({...d,hits:d.hits-1});
      add({...d,nativeElementId:d.finalElement.id,hits:1});
    } else if(!d.nativeHits)add(d);
    else for(const [el,rows] of group(d.nativeHits.map(t=>t[1]),String))add({nativeSkillId:[112001169,112001180].includes(+el)?'11200110':
      d.launchHit && +el===d.nativeHits[0][1]?d.launchHit.skill:d.nativeSkillId,nativeElementId:+el,hits:rows.length});
  }
  heroBuilds++;
}
// 触发包下两条互斥子路径均包含首击，只取一次；其他直接判定从原始轨道读入。
const multiPayments=[];
for(const [id,gates] of [[10800113,[[108001267,'火'],[108001262,'风']]],[10300213,[[103002273,'雷'],[103002274,'火']]],[10101013,[[101010210,'风'],[101010209,'光']]]] as const) {
  const expected=raw.tracks.filter(t=>t.skill===id&&t.enabled&&!t.group&&!t.player&&references.has(`${id}:${t.el}`)).map(t=>[t.frame,t.el]);
  if(id===10800113)for(const el of [108001029,108001246]) {
    const pair=refs(el,id,0).filter(t=>t.route.includes('.get_injectElementDataList_'));
    verify(pair.length===2 && pair[0].frame===pair[1].frame && pair.every((t,i)=>t.route.endsWith(`List_${i+1}[0]`)),`忒拉拉互斥首击 ${el}`);
    expected.push([pair[0].frame,el]);
  }
  if(id===10300213)for(const player of [0,1]) {
    const buff=object(103002420);
    verify(same(refs(103002420,id,player).map(t=>t.frame),[300]) && buff.attr===1 && buff.params[0]===1000 && +buff.time===30000 && buff.params[11]===2,'红宝石二弦爆炸后加攻');
    verify(same(raw.tracks.filter(t=>t.skill===id&&t.enabled&&!t.group&&t.player===player&&references.has(`${id}:${t.el}`)).map(t=>[t.frame,t.el]),expected),'红宝石两播放器');
  }
  expected.sort((a,b)=>a[0]-b[0]);
  const costs=gates.flatMap(([el,element])=>refs(el,id,0).map(t=>({frame:t.frame,element,el})));
  const team=assembleTeam(catalog,[{heroId:String(id).slice(0,6),grade:0,level:100,pet:null,equipment:[]}]);
  const give=team.actions.find(a=>a.kind==='星鸣技'&&!a.requirePayment)!;
  const gift={...give,parts:give.parts!.map((p,i)=>i?p:{...p,produce:{火:2,雷:1,光:3,风:3}})};
  for(const action of team.actions.filter(a=>a.skillId===String(id)&&a.kind==='星决技')) {
    const payment=action.parts!.filter(p=>p.component.mark);
    const paid=gates.flatMap(([,el])=>costs.filter(c=>c.element===el).slice(0,payment.find(p=>p.component.element===el)?.consume[el]??0));
    const result=simulateRotation({actors:team.actors,data,effects:[],waves:targetWave(),segments:[gift,...team.replay([action])],strict:true});
    const rows=result.rows.filter(r=>r.skillId===String(id)&&!r.derived);
    const at=(f:number)=>Math.round(f*1000/60);
    verify(!!result.completed&&same(rows.filter(r=>r.type==='normal').map(r=>[r.timeMs-r.startMs,r.calculations?.[0].result.component.nativeElementId]),expected.map(([f,el])=>[at(f),el])),`星决原始判定 ${action.id}`);
    verify(same(rows.filter(r=>r.type==='overload').map(r=>[r.timeMs-r.startMs,r.element]),paid.map(c=>[at(c.frame),c.element])),`星决原始支付 ${action.id}`);
    multiPayments.push({id,variant:action.id,expected,paid});
  }
}
const hitRows=new Map<string,number[]>(),petAudit=[];
const paymentHits=new Map<number,number[][][]>();
const clawChecks:{id:number;level:number;times:number[]}[]=[];
verify(same(refs(250,50007001,0).map(t=>t.frame),[7])&&data.petTechniques!['50007001'].every(t=>t.gain?.雷===1&&t.parts[0].nativeHits?.[0][0]===29),'电锯螳首击前产雷');
const damageIds=new Set<number>(raw.inventory.filter(e=>e.type==='ConfigTDamageElementParams'&&[2,101].includes(e.formula)).map(e=>e.el));
const bySkill=group(levels,x=>String(x.skillId));
const utilityMarks=raw.techniques.filter(id=>!data.petTechniques![id][0].parts.length&&data.petTechniques![id][0].gain).map(id=>{
  const rows=raw.inventory.filter(e=>e.el<1000&&e.type==='ConfigTStackElementParams').flatMap(e=>refs(e.el,id,0).filter(r=>r.route==='get_elementDataList[0]'));
  verify(rows.length===1&&rows[0].frame===supportFrames[id]?.[0]&&rows[0].recipient==='1',`辅助特技产印 ${id}`);
  return {id,rows};
});
verify(utilityMarks.length===17,'无直伤特技产印分母');
const petRecoveryChecks=[];
const healingSources:Record<number,number[]>={50000202:[500002002],50000302:[500003002],50000404:[500004023],50035701:[500357002],
  50035801:[500358004],50036401:[500364016],50036503:[500365001,500365002],50036603:[500366001,500366002],50036703:[500367001,500367002],
  50036801:[500368007],50036901:[500369007],50037001:[500370017,500370018],50037101:[500371015]};
const shieldSources:Record<number,number>={50036503:500365003,50036603:500366003,50036703:500367006,50004805:500048019,50075401:500754001};
const areaShots:Record<number,number>={50004604:500046008,50004705:500047006,50004805:500048003,50039901:500399001};
for(const [id,programs] of Object.entries(petPrograms)){
  if(!programs[0]?.recovery)continue;
  const skill=+id,els=healingSources[skill]??[],shield=shieldSources[skill];
  const entry=(el:number)=>unique(refs(el,skill,0).map(t=>t.frame)).sort((a,b)=>a-b);
  const shots=raw.shots.filter(t=>t.skill===skill&&t.enabled&&!t.player);
  const projectile=(el:number)=>shots.length===1&&raw.bulletElements.some(t=>t.skill===skill&&t.el===el&&!t.player);
  const frames=els.flatMap(entry);
  verify(els.every(el=>object(el).formula===104&&entry(el).length>0),`特技治疗来源 ${id}`);
  if(areaShots[skill]){
    verify(projectile(areaShots[skill]),`范围治疗发射 ${id}`);
    for(let i=1;i<=5;i++)frames.push(shots[0].frame+120*i);
  }else if(skill===50009305){
    const trigger=object(500093012);
    verify(trigger.immediate==='true'&&trigger.period==='1000'&&trigger.time==='5000'&&trigger.frequency==='5'&&
      same(entry(500093006),[22])&&object(500093006).formula===101,'攻击治疗触发器');
    for(let i=0;i<5;i++)frames.push(22+i*60);
  }else if(skill===50053701){
    const area=areaClocks.find(a=>a.el===500537001)!;
    for(let ms=0;ms<area.ms;ms+=area.interval)frames.push(entry(500537001)[0]+ms*60/1000);
  }
  const shieldFrame=shield?(entry(shield)[0]??(projectile(shield)?shots[0].frame:undefined)):undefined;
  verify((!shield||object(shield).formula===12&&shieldFrame!==undefined)&&shieldFrame===petShieldFrames[id]&&same(frames,petHealFrames[id]??[]),`特技治疗与获盾帧 ${id}`);
  for(const p of programs){
    const entries=p.recovery??[];
    verify(entries.filter(r=>r.kind!=='shield').reduce((n,r)=>n+r.ticks,0)===frames.length&&
      entries.filter(r=>r.kind==='shield').length===Number(!!shield),`特技治疗与护盾次数 ${id}/${p.level}`);
  }
  petRecoveryChecks.push({skill,frames,shieldFrame,tiers:programs.length,estimated:!!shots.length||skill===50053701||skill===50009305});
}
verify(petRecoveryChecks.length===20&&petRecoveryChecks.filter(t=>t.frames.length).length===19&&petRecoveryChecks.filter(t=>t.shieldFrame!==undefined).length===5,'特技治疗、获盾范围');
const songChecks=[];
for(const id of [50036801,50036901,50037001]){
  const el=(id-1)*10,sp=object(el),hits=refs(el,id,0);
  const recipients=[3,4].map(who=>hits.filter(h=>Number(h.recipient)===who).map(h=>h.frame));
  verify(sp.type==='ConfigTSpElementParams'&&sp.formula===3&&hits.every(h=>h.elementMask==='4'&&h.route==='get_elementDataList[0]')&&
    same(recipients,[supportFrames[id],supportFrames[id]]),`风属性双路回能 ${id}`);
  for(const [tier,program] of data.petTechniques![id].entries()){
    const row=bySkill.get(String(id))!.find(v=>+v.level===tier+1&&+v.elementId===el)!;
    const amount=values(String(row.valueParam),'#')[1]/10000;
    const pet=String(Math.floor(id/100)),level=data.joint!.pets[pet].levels[tier];
    const team=assembleTeam(catalog,[{heroId:'107001',grade:0,level:100,pet,equipment:[],petBuild:{...defaultPetBuild(catalog.builds.pets[pet]),level}}]);
    const action=team.actions.find(t=>t.source==='pet')!;
    const r=simulateRotation({actors:team.actors.map(a=>({...a,energyInitial:0})),segments:team.replay([action]),data,effects:[],waves:targetWave(),strict:true});
    verify(program.recovery?.[0].energyPercent===amount&&same(r.rows.map(t=>t.timeMs),recipients[0].map(ms60))&&r.rows.every((t,i)=>
      t.marks.风===1&&!t.damage&&Math.abs(t.energy[0].hero-amount*(i+1))<1e-6&&Math.abs(t.energy[0].pet-amount*(i+1))<1e-6),`乐曲逐档回放 ${id}/${tier+1}`);
    songChecks.push({id,el,tier:tier+1,amount,recipients});
  }
}
// 根据正文上限在同名判定框间等分，余数先给较早的窗口。每一框都另按长度与间隔检查容量。
const capByElement:Record<number,number>={500070001:6,500070002:4,500070003:1,500072001:3,500091005:3,
  500137001:1,500137009:3,500319001:7,500764010:1,500764014:12,500764016:1,500764022:2,
  500765057:1,500765059:10,500765066:1,500765068:5,500765060:6};
const flightIds=[50013801,50013901,50014001,50051601,50055701,50074801,50075001];
const mixedIds=[50003801,50003901,50020701,50020801,50020901];
// 独立逐招核对：后缀、同一目标的采用次数、对应第几条正文倍率及其重复数。
// 直接框与发射资源分开建立，不能从运行目录取期望次数或时间。
type Stage=[suffix:number,hits:number,line?:number,repeat?:number];
const projectileStages:Record<number,Stage[]>={
  50000102:[[32,18,0,18]],50004302:[[7,1]],50004401:[[9,1]],50004501:[[38,3]],50005401:[[0,6,0,6]],
  50005504:[[11,6,0,6]],50005601:[[0,9,0,9],[1,27,1,9]],50005801:[[4,7,0,7]],
  50007903:[[1,4,0,4]],50008003:[[1,4,0,4]],50008102:[[36,7,0,7]],50008201:[[1,3],[2,1,1]],
  50008503:[[31,3,0,3],[33,10,1,10]],50009203:[[1,6,0,6]],50011701:[[6,3,0,3],[5,1,1]],50011801:[[2,6,0,6],[3,1,1]],
  50012602:[[6,3]],50012702:[[6,7]],50012802:[[0,7]],50015702:[[6,1],[8,9]],50015802:[[7,1],[8,9]],
  50016701:[[1,3]],50018001:[[0,6],[1,1]],50018502:[[3,8]],50022001:[[2,10,0,10],[6,9,1],[4,1,2]],
  50025801:[[4,3]],50025901:[[4,2]],50026001:[[4,3,0,3]],50030401:[[1,10],[3,4,1]],50030501:[[1,20],[3,4,1]],50030601:[[1,28],[3,4,1]],
  50031302:[[1,25,0,25],[2,4,1]],50035601:[[1,27,0,27],[3,1,1],[7,1,2]],50046701:[[3,1]],50046801:[[1,3]],
  50051701:[[7,8,0,8],[8,1,1]],50051801:[[1,15,0,15],[8,1,1]],50054401:[[0,6,0,6]],50057501:[[0,9],[6,1]],
  50060201:[[6,10,0,10],[19,1,1]],50060901:[[0,1]],50061001:[[2,3,0,3]],50061101:[[0,9,0,9]],
  50071401:[[0,3],[1,1,1],[5,1,2]],50071501:[[0,4],[20,1,1],[1,1,2]],50074702:[[100,5],[102,2,1]],
  50075301:[[20,6,0,6],[18,1,1]],50087101:[[9,1],[1,13,1,13],[10,1,2]],50089601:[[0,1]],
};
const conflicts:Record<number,Stage[]>={50017502:[[10,8,0,8]],50076601:[[32,1],[40,4],[14,1,1],[23,4,1],[42,10,1],[24,2,2],[41,3,2]]};
const branchChecks:{id:number;level:number;player:number;hits:number;duration:number}[]=[];
const burstAudit=[];
function projectileEvidence(id:number,pet:string,player=0) {
  const fps=fpsBySkill.get(id)!,base=Math.floor(id/100)*1000;
  const ms=(f:number)=>Math.round(f*1000/fps),duration=ms(rawLengths.get(id)!.get(player)!);
  const shots=raw.shots.filter(t=>t.skill===id&&t.enabled&&!t.group&&t.player===player&&t.bullet).sort((a,b)=>ms(a.frame)+a.delay-ms(b.frame)-b.delay);
  const launch=shots.map(s=>ms(s.frame)+s.delay);
  const resources=raw.bulletElements.filter(t=>t.skill===id&&t.player===player);
  const direct=raw.tracks.filter(t=>t.skill===id&&t.enabled&&!t.group&&t.player===player&&references.has(`${id}:${t.el}`)&&damageIds.has(t.el));
  const stages=projectileStages[id]??conflicts[id],conflict=!!conflicts[id];
  const star=[50011701,50011801,50075301].includes(id),fox=[50060901,50061001,50061101].includes(id);
  const elements=stages.map(([suffix])=>base+suffix);
  const template=catalog.pets[pet].skills.find(s=>s.id===String(id))!.descriptions[0];
  const windows=direct.map(t=>({el:t.el,frame:t.frame,row:t.row,capacity:t.interval?Math.ceil(t.frames*1000/(fps*t.interval)):1}));
  const capacity=(el:number)=>windows.filter(w=>w.el===el).reduce((n,w)=>n+w.capacity,0);
  if(conflict)verify(!launch.length && (id===50017502?capacity(500175010)===6:capacity(500766040)===2&&capacity(500766021)>0),`窗口冲突变化 ${id}`);
  else verify(launch.length>0 && launch.every(at=>at>0&&at<=duration)&&direct.every(t=>elements.includes(t.el)),`发射或直接框遗漏 ${id}`);
  const collision=shots.flatMap(s=>raw.collisions.filter(b=>b.bullet===s.bullet));
  verify(collision.length===(id===50018502?2:0),`碰撞根归属 ${id}`);
  const repeat=(n:number,t:number)=>Array<number>(n).fill(t);
  const contacts=stages.map(([suffix,n],j)=>{
    const el=base+suffix,boxes=direct.filter(t=>t.el===el).sort((a,b)=>a.frame-b.frame);
    verify(references.has(`${id}:${el}`)&&damageIds.has(el)&&(!!boxes.length||resources.some(t=>t.el===el)),`弹道或直接元素 ${id}/${el}`);
    if(conflict){
      // 与执行端分离：用各框起点、有效时长和间隔推导容量，轮流取各框直至该阶段正文上限。
      const rounds=boxes.map(b=>Array.from({length:Math.ceil(b.frames*1000/fps/b.interval)},(_,k)=>ms(b.frame)+k*b.interval));
      const possible=Array.from({length:Math.max(...rounds.map(r=>r.length))},(_,k)=>rounds.flatMap(r=>r.slice(k,k+1))).flat().slice(0,n);
      const fallback=id===50017502?duration:ms(boxes[0].frame+boxes[0].frames);
      return [...possible,...repeat(n-possible.length,fallback)].sort((a,b)=>a-b);
    }
    if(boxes.length) {
      if(boxes.length===n)return boxes.map(t=>ms(t.frame));
      verify(boxes.length===1&&capacity(el)>=n&&boxes[0].interval>0,`重复接触容量 ${id}/${el}`);
      return Array.from({length:n},(_,k)=>ms(boxes[0].frame)+k*boxes[0].interval);
    }
    if(star) return j?[duration]:launch.slice(0,-1).map(t=>duration+t-launch.at(-1)!);
    if(fox)return launch.slice(id===50061101&&player?1:0).slice(0,n);
    if(id===50000102||id===50009203)return Array.from({length:6},(_,k)=>shots.map(s=>duration+500*(k+1)+s.delay)).flat();
    if(id===50008503)return Array.from({length:10},(_,k)=>launch[0]+1000*(k+1));
    if(id===50060201)return j?[duration+3500]:Array.from({length:10},(_,k)=>duration+500*(k+1));
    if(id===50018502)return Array.from({length:4},(_,k)=>collision.map(c=>duration-(3-k)*c.repeat)).flat();
    if(id===50005504||id===50074702)return launch;
    if(id===50005601)return j?repeat(n,ms(refs(500056002,id,0)[0].frame)):launch;
    if(id===50022001&&!j)return shots.filter(s=>s.bullet===50022002).map(s=>ms(s.frame)+s.delay);
    if(id===50031302&&!j)return shots.filter(s=>[500313002,500313003,500313004].includes(s.bullet)).map(s=>ms(s.frame)+s.delay);
    if(id===50035601&&j<2)return shots.filter(s=>(s.bullet===500356002)===!!j).map(s=>ms(s.frame)+s.delay);
    if(id===50025901){
      verify(same(shots.map(s=>[s.frame,s.delay]),[[21,0],[31,0],[31,250],[31,250]]),'蓬尾狐两轮与侧翼延迟');
      return shots.filter(t=>!t.delay).map(t=>ms(t.frame));
    }
    if([50004302,50004401,50005401,50005801,50046701,50054401,50089601].includes(id))return launch;
    if(id===50026001)return unique(launch);
    if(id===50087101&&!j)return [ms(shots.find(s=>s.bullet===500871020)!.frame)];
    if(id===50051701&&!j)return launch;
    if(id===50051801&&!j)return launch.map(t=>duration-launch.at(-1)!+t);
    if([50030401,50030501,50030601].includes(id)) {
      const stop=ms(Math.min(...direct.map(t=>t.frame)));
      return Array.from({length:n},(_,k)=>{
        const batch=Math.floor(k*launch.length/n),weight=(k*launch.length%n)/n;
        return launch[batch]+Math.round(((launch[batch+1]??stop)-launch[batch])*weight);
      });
    }
    return repeat(n,duration);
  });
  if(fox&&player) {
    const extra=id===50060901?500609000:id===50061001?500610003:500611002;
    verify(resources.some(r=>r.el===extra)&&references.has(`${id}:${extra}`),`缘聚追加元素 ${id}`);
    elements.push(extra);
    contacts.push(id===50061101?repeat(3,duration):launch.slice(stages[0][1]));
  }
  const expected=template.map((text,i)=>{
    const terms=Array.from(text.matchAll(/([\d.]+)%攻击力的(?:大范围|范围|直线)?[火风地木冰水雷光暗无]属性伤害/g),m=>+m[1]);
    const rate=(el:number)=>values(String(bySkill.get(String(id))!.find(t=>+t.elementId===el&&+t.level===i+1)?.valueParam),'#')[1]/100;
    const sums=new Map<number,number>();
    for(const [index,[suffix,n,line=0,multiplier=1]] of stages.entries()) {
      sums.set(line,(sums.get(line)??0)+rate(base+suffix)*n/multiplier);
      verify(contacts[index].length===n*(star&&!index?player+1:1),`同目标次数 ${id}/${player}/${suffix}`);
    }
    for(const [line,total] of sums)verify(Math.abs(total-terms[line])<1e-6,`正文反算 ${id}/${i+1}/${line}`);
    if(fox&&player)verify(rate(elements[1])===terms[1],`强化火焰倍率 ${id}/${i+1}`);
    return contacts.flatMap((list,j)=>list.map(t=>[t,elements[j],rate(elements[j])])).sort((a,b)=>a[0]-b[0]);
  });
  return {id,player,duration,launch,windows,collision,expected,resources,conflict};
}
const rings=raw.rings.filter(s=>raw.techniques.includes(s.skill)&&s.enabled).map(s=>{
  const cap=s.mode===0?Math.trunc(s.duration/s.interval):s.rounds;
  return {...s,cap,nominalMs:Array.from({length:cap},(_,i)=>Math.round(s.frame*1000/fpsBySkill.get(s.skill)!)+i*s.interval)};
});
verify(same(rings.map(t=>[t.mode,t.pointLife,t.cap,t.nominalMs[0],t.nominalMs.at(-1)]),[[0,650,10,1400,3650],[0,800,6,1400,3400]]),
  '原生环形模式零按总时长整数除间隔，含首轮；点位寿命不是重复命中间隔');
verify(same(rings.map(s=>[s.skill,s.frame,s.bullet,s.interval,s.duration,s.perShot]),[[50030901,84,500309011,250,2500,1],[50030901,84,500309013,400,2500,1]]),'奇波环形发射分母');
for(const id of raw.techniques) {
  const definitions=bySkill.get(String(id))??[];
  const candidates=group(raw.tracks.filter(t=>t.skill===id&&t.enabled&&!t.group&&damageIds.has(t.el)&&references.has(`${id}:${t.el}`)),t=>String(t.player));
  const programs=data.petTechniques![id];
  const evidence=programs[0].parts.some(p=>p.nativeHits);
  const link=Object.entries(data.joint!.pets).find(([,p])=>p.techniqueId===String(id))!;
  const [pet,profile]=link;
  if(projectileStages[id]||conflicts[id]) {
    const star=[50011701,50011801,50075301].includes(id),fox=[50060901,50061001,50061101].includes(id);
    const evidence=Array.from({length:star?3:fox?2:1},(_,player)=>projectileEvidence(id,pet,player));
    const base=evidence[0],checked:number[]=[],fallback:number[]=[];
    for(const [i,lv] of programs.entries()) {
      const grouping=lv.parts.flatMap(p=>Array.from({length:p.hits},()=>[p.nativeElementId,p.ratio])).sort();
      verify(same(grouping,base.expected[i].map(h=>h.slice(1)).sort()),`独立分组 ${id}/${i+1}`);
      for(const p of lv.parts)add({...p,nativeSkillId:String(id)});
      if(!profile.levels[i])continue;
      const team=assembleTeam(catalog,[{heroId:'107001',level:100,grade:0,pet,equipment:[],petBuild:{...defaultPetBuild(catalog.builds.pets[pet]),level:profile.levels[i]}}]);
      const action=team.actions.find(a=>a.source==='pet'&&!a.requirePayment)!;
      for(const {player,duration,expected} of evidence) {
        // 灵狐额外分支仅测试已有九层的授权与逐击，隔离能量和冷却，不能作实际连放证据。
        const free={...action,cooldownMs:0,hitCooldownMs:undefined,energyCost:0};
        const segments=fox&&player?Array(4).fill(free):team.replay([player?delayedCast(action,player*20000):action]);
        const result=simulateRotation({actors:team.actors,data,waves:targetWave(),effects:[],segments,strict:true});
        const start=fox&&player?3*base.duration:player*20000;
        const rows=result.rows.filter(t=>t.type==='normal' && (!t.derived||t.derived==='奇波周期') && t.calculations?.length && t.startMs>=start);
        const hits=rows.map(t=>[t.timeMs-start,t.calculations![0].result.component.nativeElementId,t.calculations![0].result.component.ratio]);
        verify(!!result.completed&&same(hits,expected[i]),`弹道实队 ${id}/${i+1}/${player} ${hits.length}/${expected[i].length}`);
        if(star||fox)verify(rows[0]?.durationMs===duration,`分支时长 ${id}/${i+1}/${player}`);
        if(player)branchChecks.push({id,level:i+1,player,hits:hits.length,duration});
        else (base.conflict?fallback:checked).push(hits.length);
      }
    }
    const scope=base.conflict?'单目标容量与正文冲突，按窗口分摊并补估两击':base.collision.length?'原生碰撞间隔，首击估算':
      [50018001,50057501].includes(id)?'接触估算与原始窗口':base.windows.length?'直接框与弹道混合估算':
      [50000102,50009203,50060201].includes(id)?'周期与起点估算':star||fox?'条件播放器与接触估算':
      base.expected[0].every(h=>h[0]===base.duration)?'仅资源与次数，接触回退动作末':'分批发射与接触估算';
    burstAudit.push({id,scope,evidence,fallback});
    petAudit.push({id,pet,checked,branches:[],scope:base.conflict?scope:`${scope}及分享回放${checked.length}档`});
    continue;
  }
  const repeat=Object.hasOwn(rules.precision.repeatWindows,id),harvest=[50081501,50081601].includes(id);
  const fullWindow=[50006901,50032001,50046903,50047001,50093301].includes(id);
  const discharge=[50024801,50024901].includes(id);
  const fps=fpsBySkill.get(id)!;
  const flight=flightIds.includes(id),mixed=mixedIds.includes(id);
  const seed=id===50081901||id===50082001;
  if(seed) {
    const el=Math.floor(id/100)*1000, trigger=object(el);
    const start=id===50082001?refs(el,id,0)[0].frame:data.skills[id].frames;
    const nested=object(el+1);
    verify(trigger.immediate==='true'&&nested.path.startsWith(trigger.path+'.get_triggerEffectList[')&&
      (id===50081901?raw.bulletElements.some(t=>t.skill===id&&t.el===el):start===30&&refs(500820008,id,0)[0].frame===start),`雷种子触发来源 ${id}`);
    const interval=+trigger.period,duration=+trigger.time;
    verify(interval>0&&Math.ceil(duration/interval)===(id===50081901?4:5),`种子时长 ${id}`);
    candidates.set('0',Array.from({length:Math.ceil(duration/interval)},(_,i)=>({...refs(el,id,0)[0],el:el+1,frame:start+i*interval*fps/1000,frames:1,row:trigger.row})));
  }
  const shots=raw.shots.filter(t=>t.skill===id&&t.enabled&&!t.group&&!t.player&&t.bullet);
  const links=raw.bulletElements.filter(t=>t.skill===id&&!t.player&&damageIds.has(t.el)&&references.has(`${id}:${t.el}`));
  if(flight||mixed)verify(links.length===1&&shots.length>0,`弹道独立来源 ${id}`);
  if(flight)candidates.set('0',[]);
  if(id===50013701){
    const first=candidates.get('0')!.filter(t=>t.el===500137001);
    verify(first.length===1&&refs(500137002,id,0)[0].frame===59&&+object(500137002).time===1000&&refs(650,id,1)[0].frame===0,'磐甲兽命中授权');
    candidates.set('0',[...first,...candidates.get('1')!.map(t=>({...t,frame:t.frame+first[0].frame}))]);
  }
  const capped=[50007001,50007201,50009101,50013701,50023101,50031901,50076401,50076501].includes(id);
  const branches=[...candidates].map(([player,rows])=>{
    const direct=rows.flatMap(t=>{
      if(discharge && t.interval===8000 && t.frame!==Math.min(...rows.filter(s=>s.interval===8000).map(s=>s.frame)))return [];
      if(capped&&player==='0') {
        const boxes=rows.filter(s=>s.el===t.el).sort((a,b)=>a.frame-b.frame);
        const cap=capByElement[t.el]??boxes.length;
        const count=id===50023101?(t.frame===23?1:5):id===50007001&&t.el===500070002?(t.frame===140?1:3):Math.floor(cap/boxes.length)+Number(boxes.indexOf(t)<cap%boxes.length);
        verify((count-1)*t.interval*fps<t.frames*1000,`独立窗口容量 ${id}/${t.row}`);
        return Array.from({length:count},(_,k)=>({...t,frame:t.frame+k*t.interval*fps/1000}));
      }
      if(t.frames===1||t.interval>t.frames*1000/fps)return [t];
      if(!t.interval || (!repeat&&!harvest&&!fullWindow))return [];
      const capacity=Math.ceil(t.frames*1000/(fps*t.interval));
      const count=harvest||fullWindow?capacity:programs[0].parts.find(p=>p.nativeElementId===t.el)?.hits??0;
      verify(count>0&&count<=capacity,`接触窗口上限 ${id}/${t.el}`);
      return Array.from({length:count},(_,k)=>({...t,frame:t.frame+k*t.interval*fps/1000}));
    }).sort((a,b)=>a.frame-b.frame);
    const expected=programs.map((_,i)=>{
      const rate=(el:number)=>values(String(definitions.find(x=>+x.elementId===el&&+x.level===i+1)?.valueParam),'#')[1]/100;
      const hits=direct.map(r=>[r.frame,r.el,rate(r.el)]);
      if(mixed&&player==='0') {
        const vine=id>=50020701;
        const frame=vine?shots[0].frame:data.skills[id].frames;
        if(vine)verify(refs(550,id,0)[0].frame===frame&&frame===30&&refs(id===50020901?500209010:Math.floor(id/100)*1000+4,id,0)[0].frame===33,`藤蔓产印与增益 ${id}`);
        for(let k=0;k<(id===50003901?3:1);k++)hits.push([frame,links[0].el,rate(links[0].el)]);
      }
      if(flight){
        const start=shots.map(s=>Math.round(s.frame*1000/fps)+s.delay).sort((a,b)=>a-b);
        const offset=Math.round(data.skills[id].frames*1000/fps)-start.at(-1)!;
        for(const ms of start)hits.push([(ms+offset)*fps/1000,links[0].el,rate(links[0].el)]);
      }
      if(id===50030901) {
        const total=Number(/([\d.]+)%攻击力/.exec(catalog.pets[pet].skills.find(s=>s.id===String(id))!.descriptions[0][i])?.[1]);
        const remaining=(total-hits.reduce((sum,h)=>sum+h[2],0))/rate(500309000);
        verify(Math.abs(remaining-40)<1e-6,`光柱逐档余量 ${i+1}`);
        for(let k=0;k<40;k++)hits.push([rings[0].frame+k*rings[0].duration*fps/40000,500309000,rate(500309000)]);
        hits.sort((a,b)=>a[0]-b[0]);
      }
      return hits;
    });
    const agrees=expected.every((hits,i)=>hits.length>0&&Math.abs(hits.reduce((n,t)=>n+t[2],0)-programs[i].parts.filter(p=>!discharge||p.stage===0).reduce((n,p)=>n+p.hits*p.ratio,0))<1e-6);
    return {player:+player,agrees,expected,rows:direct.map(r=>r.row),repeatable:rows.filter(t=>t.frames>1&&t.interval<=t.frames*1000/fps).length};
  });
  const branch=branches.find(b=>b.agrees&&b.player===0);
  if(branch&&programs[0].spend?.kind==='overload')paymentHits.set(id,branch.expected);
  const checked=[];
  if(evidence||repeat||discharge||mixed||flight||capped||seed)verify(!!branch,`特技原始五档 ${id}`);
  for(const [i,lv] of programs.entries()) {
    const expanded=lv.parts.flatMap(p=>p.nativeHits??[]).sort((a,b)=>a[0]-b[0]);
    if(!expanded.length){for(const p of lv.parts)add({...p,nativeSkillId:String(id)});if(!branch)continue;}
    for(const [el,list] of group(expanded,h=>String(h[1]))) {
      add({nativeSkillId:String(id),nativeElementId:+el,hits:list.length});
      hitRows.set(`${id}:${el}`,list.map(h=>h[0]));
    }
    const expected=branch?.expected[i];
    if(evidence)verify(same(expanded,expected),`逐帧分组 ${id}/${i+1}`);
    if(!expected||!profile.levels[i])continue;
    const member={heroId:'107001',level:100,grade:0,pet,equipment:[],petBuild:{...defaultPetBuild(catalog.builds.pets[pet]),level:profile.levels[i]}};
    const team=assembleTeam(catalog,[member]);
    const action=team.actions.find(a=>a.source==='pet'&&!a.requirePayment)!;
    const r=simulateRotation({actors:team.actors,data,waves:targetWave(),effects:[],segments:team.replay([action]),strict:true});
    const hits=r.rows.filter(row=>seed?row.derived==='奇波周期':!row.derived&&row.type==='normal').map(row=>[row.timeMs,row.calculations?.[0].result.component.nativeElementId,row.calculations?.[0].result.component.ratio]);
    verify(!!r.completed&&same(hits,expected.map(([f,el,n])=>[Math.round(f*1000/fpsBySkill.get(id)!),el,n])),`实队原始帧 ${id}/${i+1}`);
    if(catalog.builds.pets[pet].traits.some(t=>t.id==='5101204')){
      const extra=r.rows.filter(t=>t.componentName==='撕裂之爪');
      const times=extra.map(t=>t.timeMs);
      verify(same(times,expected.map(([frame])=>Math.round(frame*1000/fps)))&&extra.every(t=>{
        const c=t.calculations![0];
        return c.result.component.ratio===46&&c.result.component.penetrationBp===0&&c.outcomes?.length===1&&c.outcomes[0].probability===1999/10000;
      }),`撕裂之爪原始逐击 ${id}/${i+1}`);
      clawChecks.push({id,level:i+1,times});
    }
    if(harvest) {
      const el=id===50081501?500815001:500816003;
      const p=values(String(definitions.find(v=>+v.elementId===el&&+v.level===i+1)!.valueParam),'#');
      const finish=r.rows.filter(t=>t.componentName.startsWith('收割'));
      verify(finish.length===1&&finish[0].timeMs===Math.round(refs(el,id,0)[0].frame*1000/fps)&&object(el).formula===50081601,`额外收割 ${id}/${i+1}`);
      for(const lost of [0,100,1e8]) {
        const n=executeComponent(String(id),petPrograms[id][i].execute!,action.component,lost,1000)?.ratio??0;
        verify(Math.abs(n-Math.min(p[2]/100,lost*p[1]/100000))<1e-8,`独立收割上限 ${id}/${i+1}/${lost}`);
      }
    }
    if(id===50024901) {
      const shots=raw.shots.filter(t=>t.skill===id&&t.enabled&&!t.group&&t.bullet===500249001);
      const ticks=r.rows.filter(t=>t.derived==='奇波周期');
      verify(shots.length===5 && ticks.length===40 && ticks.every((t,j)=>t.timeMs===Math.round(shots[j%5].frame*1000/fps)+(1+Math.floor(j/5))*1250 &&
        t.calculations?.[0].result.component.nativeElementId===(j<10?500249001:500249002)),`球形闪电 ${i+1}`);
    }
    checked.push(hits.length);
  }
  if(harvest)add({nativeSkillId:String(id),nativeElementId:id===50081501?500815001:500816003,hits:1});
  const pending=raw.shots.some(s=>s.skill===id&&s.enabled&&s.bullet)?'有发射，需另核碰撞或混合攻击':!candidates.size?'无同级默认组直接判定':candidates.size>1?'多播放器未唯一对应':'单播放器，需核重复、条件或同倍率拆分';
  petAudit.push({id,pet,checked,branches,scope:branch?`${seed?'定时触发与吸附估算':flight||mixed?'弹道时差或混合接触估算':repeat||harvest||discharge||fullWindow||capped||id===50030901?'接触估算与原始窗口':'原始判定'}及分享回放${checked.length}档`:programs[0].parts.length?pending:'无轴首直伤'});
}
verify(same(burstAudit.map(t=>t.id).sort(),Object.keys({...projectileStages,...conflicts}).map(Number).sort()),'逐招弹道审阅清单');
const extraPlayers:Record<number,number[]>={50011701:[1,2],50011801:[1,2],50075301:[1,2],50060901:[1],50061001:[1],50061101:[1]};
const expectedBranches:string[]=[];
for(const {id,pet,checked} of petAudit) {
  const tiers=data.joint!.pets[pet].levels;
  const direct=data.petTechniques![id][0].parts.length>0;
  verify(checked.length===(direct&&!conflicts[id]?tiers.length:0),`逐档接触或回退未核 ${id}`);
  for(const p of extraPlayers[id]??[])tiers.forEach((_,i)=>expectedBranches.push(`${id}:${p}:${i+1}`));
}
verify(same(branchChecks.map(b=>`${b.id}:${b.player}:${b.level}`).sort(),expectedBranches.sort()),'条件播放器档位');
for(const id of raw.joint)add({nativeSkillId:String(id),nativeElementId:data.joint!.skills[id].elementId,hits:1});
const jointShots=raw.joint.filter(id=>!contactFrames[id]?.[data.joint!.skills[id].elementId]).map(id=>{
  const shots=raw.shots.filter(s=>s.skill===id&&s.enabled&&!s.player&&s.bullet);
  const resources=raw.bulletElements.filter(s=>s.skill===id&&!s.player);
  const [pet]=Object.entries(data.joint!.pets).find(([,v])=>v.skillId===String(id))!;
  const team=assembleTeam(catalog,[{heroId:'107001',level:100,grade:0,pet,equipment:[]}]);
  const order=['星鸣技','星结合击'].map(kind=>team.actions.find(a=>a.kind===kind&&!a.requirePayment)!);
  const result=simulateRotation({actors:team.actors,data,effects:[],waves:targetWave(),segments:team.replay(order),strict:true});
  const hits=result.rows.filter(r=>r.derived==='奇波合击');
  verify(shots.length===1&&resources.length===1&&!shots[0].group&&resources[0].el===data.joint!.skills[id].elementId&&
    hits.length===1&&hits[0].timeMs-hits[0].startMs===ms60(shots[0].frame)+shots[0].delay&&hits[0].calculations?.[0].result.component.nativeElementId===resources[0].el,`近身合击发射 ${id}`);
  return {id,shots,resources};
});
verify(jointShots.length===16&&same(basicDamage.filter(t=>t.skill===10900226).map(t=>[t.player,t.el,t.frame]),[[0,109002176,40],[1,109002176,35]])&&
  same(raw.bridges.filter(t=>t.enabled&&t.skill===10900226&&!t.target&&t.inputs==='A123').map(t=>[t.player,t.frame]),[[0,55],[1,50]]),'合击发射分母及夏儿双形态');
const tracks=[...new Set([...direct.keys(),...compiled.keys()])].sort().map(key=>{
  const [id,el]=key.split(':').map(Number),rows=direct.get(key)??[],fps=data.skills[id]?.fps;
  const players=[...group(rows,r=>String(r.player))].map(([player,records])=>({player:+player,frames:records.map(t=>t.frame).sort((a,b)=>a-b),rows:records.map(t=>t.row)}));
  const counts=[...compiled.get(key)??[]];
  const actual=(rules.precision.contacts as Record<number,Record<number,{player:number;frames:number[]}>>)[id]?.[el];
  const simple=rows.every(t=>t.frames===1 || t.interval>t.frames*1000/fps);
  const status=hitRows.has(key)&&same(hitRows.get(key),players.find(p=>p.player===0)?.frames)?'五档逐击与分享回放吻合':!counts.length?'轨道未匹配到可选段':!players.length?'无直接框或另有条件':!simple?'可重复接触':
    players.some(p=>!same(p.frames,players[0].frames))?'播放器分歧':!same(counts,[players[0].frames.length])?'分组待查':
      same(actual?.frames,players[0].frames)?'直接帧和次数吻合':'次数吻合，时钟另核';
  return {key,status,counts,players};
});
for(const [key,samples] of replayGroups){
  verify(samples.size===(key.startsWith('11100105:5:')?12:key.startsWith('11200110:4:')?72:84),`条件组实队档位不全 ${key}`);
  boundGroups.set(key,new Set([...(boundGroups.get(key)??[]),...samples]));
}
verify(same(chiyoEntries.map(t=>t.checks),[84,72,60,60,12]),'源千代普三实队288档');
verify(replayGroups.size===20,'条件组实队回放分母');
// 直接框覆盖和完整施放分开统计。一个同名元素在多播放器或子弹上重复出现不自动判错。
const conditionalGroups=[...groupedTracks].map(([key,rows])=>{
  const {skill,el,player}=rows[0],counts=[...compiled.get(`${skill}:${el}`)??[]];
  const samples=boundGroups.get(key)?.size??0;
  const alternatives=raw.tracks.filter(t=>t.skill===skill&&t.el===el&&t.enabled&&t.player!==player);
  const frames=rows.map(t=>t.frame).sort((a,b)=>a-b);
  const variants=unique(alternatives.map(t=>t.player)).map(p=>({player:p,frames:alternatives.filter(t=>t.player===p).map(t=>t.frame).sort((a,b)=>a-b)}));
  const interpretation=conditionalReason(skill,player,el);
  return {key,rows:rows.map(t=>t.row),counts,frames,variants,samples,replaySamples:replayGroups.get(key)?.size??0,condition:object(el).condition,interpretation,scope:
    samples?`按播放器、帧与同档倍率核对${samples}组`:branchInputs.some(t=>t.skill===skill&&t.player===player)?'已逐档比较选中播放器':
    skill===10100704?'按六播放器连续输入核对':!counts.length?'非独立可选段或未绑定':counts.includes(rows.length)?'单组次数相符，条件另核':'单组与合计不同，按分支另核'};
});
function conditionalReason(skill:number,player:number,el:number){
  if(skill===19900126||skill===19900226)return '剧情专用合击，常规组不追加';
  if(skill===10100701&&player)return '与普二或普三同帧同元素的替代入口，不重复追加';
  if(skill===10100704)return '连按路径，后五个播放器分别核对';
  if(skill===10100712&&player===1)return '强化星鸣替换，须由派生重击或对应星携子动作授权';
  if([10100743,10100744,10100745,10100747].includes(skill))return '同一普攻下的被动子动作，未找到独立输入入口';
  if(skill===10100749)return '精准防御按四个历史键合并核对';
  if(skill===10400103&&player===4)return '普三替代路径，不叠加到四次连按';
  if(skill===10400105&&player===1)return '普五鬼手另一时钟，基础选播放器0';
  if(skill===11100105)return el===111001250?'实付替换，播放器5与2同帧':'追击第三段，播放器5与2同帧';
  if(skill===11100101||skill===11100102)return '同名追击的其他入口，当前按独立追击动作估算';
  if(skill===11200110&&player>=3||skill===11200141&&player===3)return '满蓄跨动作，先核第92帧再核释放帧';
  if(skill===48006601)return '离场召唤的六次治疗，面板和启动延迟未确定';
  if(skill===48012501)return el===101003111?'需先赋予焰火，单列引爆':'第二次地爆，出生后起算';
  if(skill===10800110&&player===3)return '炽腾有效时按第零帧松手，保留长按许可';
  if(player&&[10100715,10800104,10800115,11200121,19900303].includes(skill))return '替代播放器：未证实入口或与选定形态同级分组不同，不并入基础动作';
}
// 同一元素可拆成多个旧键。整组必须在同一档位同时存在，单个元素的样本量不能代替整组。
const trackGroups=[...group(conditionalGroups,t=>t.key.split(':').slice(0,3).join(':'))].map(([key,rows])=>{
  const common=[...boundGroups.get(rows[0].key)??[]].filter(level=>rows.every(t=>boundGroups.get(t.key)?.has(level)));
  const missing=rows.filter(t=>!t.samples).map(t=>t.key);
  verify(common.length>0||missing.length>0&&rows.every(t=>t.samples||t.interpretation),`条件组缺少归属或无共同档位 ${key}`);
  return {key,elements:rows.map(t=>t.key),missing,common:common.length,scope:common.length?'整组有同档元素样本':rows.some(t=>t.samples)?'部分元素，须另核整组':'另核分支或入口'};
});
verify(conditionalGroups.length===195&&trackGroups.length===100,'条件组分母变化');
const specialGroups:Record<string,string>={
  '10100704:101007017':'播放器1、2、3各五击；连续输入估算', '10800113:108001246':'消费包两分支共用首击，随后七击',
  '31096301:310963001':'首击加同帧三枚发射，飞行估算','48005603:107001138':'首击固定，后四击风共鸣至少三层替换；按队伍共享库存估算',
  '50020701:500207001':'直接攻击加藤蔓，按出生接触','50020801:500208001':'直接攻击加藤蔓，另一个资源用于控制',
  '50020901:500209001':'直接攻击加静止区域，按出生接触','50024801:500248000':'前冲三框按同目标一次', '50024901:500249000':'前冲三框按同目标一次',
};
for(const t of tracks)if(t.status==='分组待查')verify(!!specialGroups[t.key],`未解释的分组差异 ${t.key}`);
const lumiGate=object(107001158);
verify(same(refs(107001158,48005603,0).map(t=>t.frame),[85,90,95,100])&&lumiGate.consume==='false'&&
  lumiGate.minimum==='3'&&lumiGate.maximum==='0'&&lumiGate.checkTarget==='2'&&lumiGate.judgment==='5'&&same(lumiGate.pack,[750])&&
  object(750).max==='5'&&object(750).type==='ConfigTStackElementParams'&&[107001138,107001159].every((el,i)=>
    refs(el,48005603,0).some(t=>t.route.endsWith(`get_injectElementDataList_${i+1}[0]`))&&formulas.elements[el].weakBreak===(i?0:1000)),
  '露米不消耗风印的条件分支');
verify(same(raw.bulletActions.filter(t=>[48005601,48005602,48005603].includes(t.bullet)).map(t=>[t.bullet,t.el]).sort(),
  [[48005601,107001099],[48005602,107001137]]) && raw.bulletElements.some(t=>t.skill===48005602&&t.el===107001156),
  '露米重击弹道直连基础元素，不按资源列表额外注入变体');
const storyJoint=[199001282,199002381].map((el,i)=>{
  const skill=19900126+100*i,change=object(el),owner=40007562;
  const rows=conditionalGroups.filter(r=>r.key.startsWith(`${skill}:1:2:`));
  verify(change.name==='剧情用合击' && +change.skill===skill && +change.index===1 && refs(el,owner,0).some(t=>t.frame===0&&t.recipient==='3') &&
    rows.length===6&&same(rows.flatMap(r=>r.frames).sort((a,b)=>a-b),[103,118,125,130,135,140]) &&
    same(cn('enemy').filter(r=>nums(String(r.passiveSkillList)).includes(owner)).map(r=>+r.id),[400083])&&
    nums(enemySource.get(400083)!.passiveSkillList).includes(owner),`剧情合击外部授权 ${skill}`);
  return {skill,el,owner,enemy:400083,group:2,scope:'剧情控制，无普通轴授权'};
});
const wingAlternates=raw.bridges.filter(t=>t.enabled&&t.skill===11100101&&t.target===11100102&&t.index>0);
verify(same(wingAlternates.map(t=>[t.player,t.index]),[[1,1],[3,2],[4,3],[6,4]])&&wingAlternates.every(t=>[1,2].every(g=>{
  const el=(t.index===3?111001505:111001222)+(g===2?(t.index===3?1:28):0);
  return same(conditionalGroups.find(r=>r.key===`11100102:${t.index}:${g}:${el}`)?.frames,[32,39,45]) &&
    same(unique(levels.filter(r=>+r.elementId===el).map(r=>+r.skillId)),[11100105]);
})), '法兰塔四组桥接、八组替代轨道只在独立追击有等级行');
const switches=raw.inventory.filter(e=>e.type==='ConfigTSwitchSkillIndexElementParams');
const properties=raw.inventory.filter(e=>e.type==='ConfigTChangePropertyElementParams');
const debuffs=properties.filter(e=>[3,22,61,62,63,64,65,66,67,68,69,70].includes(e.attr));
function classifyReference(refs:Ref[]) {
  const live=refs.filter(r=>r.enabled&&active(r.skill));
  if(live.some(r=>/^get_(?:element(?:Base|Id)Datas|elementDataList|toOwnElement(?:Base)?Datas)\[\d+\]$/.test(r.route)))return '玩家或战场物直接引用，待核条件';
  if(live.some(r=>!r.route.includes('get_notDelElementDataList')))return '嵌套效果，需父级授权';
  if(live.length)return '仅见不随父级删除的子列表，需核对父级注入与条件';
  return refs.length?'其他单位或关闭的轨道':'未见轨道引用';
}
const statusEffects=debuffs.map(({el,id,path,attr,formula,condition,params,max,time,refs,row,mode})=>({el,id,path,attr,formula,condition,max,time,row,mode,
  defaultA:params?.[0],levels:levels.filter(v=>+v.elementId===el).map(v=>[v.skillId,v.level,v.valueParam]),
  owners:unique(refs.filter((r:Ref)=>r.enabled).map((r:Ref)=>r.skill)),evidence:classifyReference(refs)}));
const summonObjects=raw.inventory.filter(e=>e.type==='ConfigTSummonElementParams');
const field=db.table('battlefieldItem');
const castGraph='Config/Battle/Graph/ast_battle_common_only_cast_skill.asset';
const castItems=cn('battlefield_item').filter(r=>r.path===castGraph);
const graphDelay=castItems.map(r=>{
  const client=field.get(+r.id);
  const delay=/(?:^|\|)Delay#([\d.]+)/.exec(String(r.param))?.[1];
  const local=/(?:^|[{,])Delay=([\d.]+)/.exec(client?.param??'')?.[1];
  verify(client?.path===`[${castGraph}]`&&Number(delay??-1)===Number(local??-1),`战场物共用图及延迟 ${r.id}`);
  return {id:+r.id,delay:delay===undefined?null:+delay};
});
verify(graphDelay.length===96&&graphDelay.find(v=>v.id===480066)?.delay===8,'活力之灵共用行为图');
const summons=[...raw.summons,...summonObjects].map(t=>({...t,field:field.get(+t.unit)?.skillList}));
const resistances=[];
for(const e of statusEffects.filter(e=>raw.techniques.includes(e.id)&&[2081,2085].includes(e.formula)&&e.attr>=61&&e.attr<=70&&!object(e.el).name.includes('废弃'))) {
  const element='无火风地木冰水雷光暗'[e.attr-61];
  for(let lv=1;lv<=5;lv++) for(const stat of [0,501,100000]) {
    const row=levels.find(v=>+v.skillId===e.id&&+v.elementId===e.el&&+v.level===lv)!;
    const p=values(String(row.valueParam),'#');
    const expected=-Math.max(p[2],stat*p[1]/10000+p[8])/100;
    const source=petEffectAt(String(e.id),lv)!;
    const actual=resolvedVulnerability(source,{targetKind:'hero',targetElements:[],sourceBase:{},sourceTotal:{1:e.formula===2085?stat:7,229:e.formula===2081?stat:9}});
    verify(!actual.all&&!actual.mitigationReduction&&Math.abs((actual.resistanceReduction?.[element]??NaN)-expected)<1e-8&&
      source.effects.some(x=>x.kind==='resistanceReduction'&&x.element===element&&x.duration===+e.time/1000),`减抗 ${e.id}/${lv}/${stat}`);
    resistances.push({id:e.id,el:e.el,lv,stat,expected,actual:actual.resistanceReduction?.[element]});
  }
}
const scaled=Object.entries(rules.precision.petScales).flatMap(([id,attributes])=>Object.values(attributes).flatMap(t=>
  t.levels.map((_,i)=>({key:`${id}:${t.element}:${i+1}`,formula:t.formula}))));
verify(same(resistances.map(r=>`${r.id}:${r.el}:${r.lv}:${r.stat}`).sort(),scaled.filter(t=>[2081,2085].includes(t.formula)).flatMap(t=>[0,501,100000].map(n=>`${t.key}:${n}`)).sort()),'减抗属性与逐档样本');
// 不读编译后的缩放表。按原始对象的目标属性、计算模式和公式，独立取国服同档 A/B/H。
const scaleChecks=[];
const axes:Record<string,string>={ATK:'1',DEF:'3',MAXHP:'5',CRI:'7',MASTERY:'229',BREAK_VALUE:'230'};
const scalingSkills=new Set(raw.techniques.filter(id=>{
  const skill=Object.values(catalog.pets).flatMap(p=>p.skills).find(s=>s.id===String(id));
  return skill?.descriptions[0][0].includes('每有');
}));
const propertyById=new Map(properties.map(p=>[p.el,p]));
const unusedFixed=[];
for(const row of levels) {
  const id=+row.skillId,el=+row.elementId,level=+row.level,property=propertyById.get(el);
  const fate=el===520174002&&id===520174;
  if(!property||(!raw.techniques.includes(id)&&!fate))continue;
  const p=values(String(row.valueParam),'#');
  if(!p[8]||!p[2])continue;
  const formula=pcFormula.get(property.formula)!.functionOutput;
  // 仅等级表携带 B、H 不足以证明是缩放。盖娅与炽龙另有未被当前技能引用的固定属性。
  if(formula==='A') {
    const active=raw.bulletElements.filter(t=>t.skill===id&&!t.player).map(t=>t.el);
    verify(!property.refs.length&&!active.includes(el)&&property.source==='element',`固定属性归属变化 ${id}/${el}`);
    if(id===50075201)verify(active.includes(500752008)&&active.includes(540079)&&object(540079).attr===24&&object(540079).params[0]===400,'彩虹之雨受疗与防御对象');
    if(id===50076601)verify(refs(500766066,id,0).some(r=>r.frame===0)&&object(500766066).attr===8,'燎焰暴伤来源');
    unusedFixed.push({id,el,level,formula});
    continue;
  }
  verify(scalingSkills.has(id)||fate,`缩放未查 ${id}/${el}`);
  const axis=axes[/source\.(\w+)\[4\]/.exec(formula)?.[1]??''];
  const key=p[1]<0?(property.attr===1?'attackReduction':'resistanceReduction'):String(property.attr+(property.mode==='2'?1000:0));
  const source=petEffectAt(String(id),level)!;
  const effects=source.effects.filter(e=>(e.kind==='attribute'?e.attribute:e.kind)===key && 'amount' in e&&typeof e.amount!=='number');
  verify(!!axis&&effects.length>0&&property.condition===1,`缩放源属性 ${id}/${el}`);
  const threshold=(p[2]-p[8])*10000/p[1];
  const samples=[0,501,threshold-1,threshold,threshold+1,100000].map(stat=>{
    const value=stat*p[1]/10000+p[8];
    const expected=p[1]<0?-Math.max(value,p[2])/100:Math.min(value,p[2]);
    for(const e of effects) {
      if(!('amount' in e)||typeof e.amount==='number')continue;
      const actual=resolveAmount(e.amount,{sourceTotal:{[axis]:stat},sourceBase:{[axis]:stat+137}});
      verify(actual!==null&&Math.abs(actual-expected)<1e-7,`原始公式 ${id}/${el}/${level}/${stat}`);
    }
    return [stat,expected];
  });
  if(fate)for(const alias of ['520189','520190'])verify(same(petEffectAt(alias,1)?.effects,source.effects),`缘聚共用公式 ${alias}`);
  scaleChecks.push({id,el,level,key,axis,formula,cap:property.formula===2051?'同档正文与B推算':'公式',samples});
}
verify(same(scaleChecks.map(r=>`${r.id}:${r.el}:${r.level}`).sort(),scaled.map(r=>r.key).sort()),'奇波缩放来源与运行档位');
verify(same(scalingSkills,new Set([...scaleChecks.filter(r=>r.id!==520174).map(r=>r.id),50060901,50061001,50061101])),'缩放正文与缘聚共用效果');
verify(same(unique(scaleChecks.filter(c=>c.cap!=='公式').map(c=>c.id)).sort(),[50012302,50012402,50012502,50016402,50016502,50016602]),'2051 上限适用招式变化');
verify(same(unusedFixed.map(t=>t.el).sort(),[500752006,...Array(5).fill(500766059)]),'多参数固定属性分母');
const grades=[];
for(const [el,id,min] of [[101003215,101003,1],[101007407,101007,4],[101007408,101007,4],[102001402,102001,1],[107002281,107002,2],
  [107002280,107002,2],[108003171,108003,2],[108003209,108003,0],[111001569,111001,6],[111001570,111001,6],[112002416,112002,2],[199008407,199008,4],[111001567,111001,4]]) {
  const effect=object(el),element='无火风地木冰水雷光暗'[effect.attr-61];
  const hero=catalog.loadout.heroes.find(h=>h.id===String(id))!;
  for(let grade=0;grade<=6;grade++) {
    const program=id===102001 ? willProgram({grade}) : mainSkillProgram(hero,100,grade,catalog.heroes[id].skills);
    const seen=program.bonuses.some(b=>(el!==111001567||b.source.id==='11100113') && (element?b.resistanceReduction?.[element]:b.mitigationReduction)===-effect.params[0]/100);
    verify(effect.mode==='1' && effect.formula===5 && seen===(grade>=min),`定弦减免 ${el}/${grade}`);
    grades.push({el,id,grade,seen});
  }
}
const rage=data.enemyPhases!['400065'].rageStages[0].rage!;
const clock=object(600030).refs.find((r:{skill:number})=>r.skill===40006535);
verify(clock.enabled && clock.frame===0 && clock.frames*1000/60===rage.durationMs && object(600078).params[0]===rage.resistance &&
  10000+object(600047).params[0]===rage.breakRate && +object(600079).floor===rage.breakFloor && object(600079).canBreak==='false','灵蝶减伤时限、锁定与下限');
verify(+object(111001510).counter===1&&+object(111001512).time===15000&&object(111001512).attr===22,'烙印次数与时长');
verify(same(refs(111001510,11100112,0).map(r=>r.frame),[11,29,38,46,69,73])&&!refs(111001510,11100112,1).length,'仅普通星鸣六个烙印注入点');
const switchChecks=[];
for(const [el,skill,index,ms,grade,owner,frame] of [[101007198,10100712,1,-1,0,10100705,0],[101007198,10100712,1,-1,0,10100721,0],
  [107002276,10700210,1,-1,2,10700213,102],[108002284,10800242,0,4000,4,10800213,221]]) {
  const e=object(el),source=refs(el,owner,0).filter(r=>r.route==='get_elementDataList[0]');
  verify(same(source.map(r=>r.frame),[frame])&&+e.skill===skill&&+e.index===index&&+e.time===ms&&
    (grade?e.condition===107214&&e.params[11]===grade:e.condition===1),`切换授权 ${el}/${owner}`);
  switchChecks.push({el,skill,index,ms,grade,owner,frame});
}
for(const [id,trigger,frame] of [[50003801,500038009,64],[50003901,500039114,65]]) {
  const strength=object(540072);
  verify(object(trigger).immediate==='true' && refs(trigger,id,0).some(t=>t.route.endsWith('get_injectElementDataList_2[0]')&&t.frame===frame) &&
    refs(540072,id,0).some(t=>t.route.endsWith('get_triggerEffectList[0].get_targetElementUID')&&t.frame===frame) &&
    strength.attr===229&&strength.formula===3&&strength.mode==='2'&&+strength.time===16000&&strength.params[0]===450,`实付强化 ${id}`);
}
const spawns=raw.summons.filter(s=>s.enabled&&['hero','technique'].includes(raw.groups[s.skill]));
const spawnEvidence=spawns.map(s=>{
  const keys=nums(field.get(s.unit)?.skillList??'').filter((_,i)=>i%2===1);
  const skillRows=keys.map(skill=>({skill,rows:raw.tracks.filter(t=>t.enabled&&t.skill===skill).map(t=>t.row)}));
  const scope=[310963,480066,480141,480041,480042,480068,480061].includes(s.unit)?'已对照生成帧与寿命':
    [480155,480156].includes(s.unit)?'护盾反击需外部接触':!keys.length?'战场物未列技能':
    s.unit===480122?'守护减伤，无额外攻击':!raw.playable.includes(s.skill)?'未列入可用技能，缺同档独立伤害':'已定位子技能，执行条件另核';
  if(s.unit===480122)verify(s.skill===10200122 && raw.playable.includes(s.skill)&&same(keys,[48012201,48012202])&&
    object(480122004).attr===22&&levels.filter(r=>+r.skillId===48012201&&+r.elementId===480122004).length===12&&
    keys.every(k=>!raw.tracks.some(t=>t.enabled&&t.skill===k&&object(t.el)?.type==='ConfigTDamageElementParams')),'莉莉守护战场物');
  if(s.unit===480070||s.unit===480107)verify(!raw.playable.includes(s.skill)&&raw.playable.includes(19900321)&&
    !raw.bridges.some(t=>t.enabled&&t.target===s.skill)&&keys.length===(s.unit===480070?1:3)&&
    !levels.some(r=>keys.includes(+r.skillId)),'诺诺留场与浮游炮不并进入场星携');
  if(s.unit!==310963)verify(field.has(s.unit)&&s.delay===0&&s.count>0&&s.cap>=s.count,`战场物来源 ${s.skill}/${s.unit}`);
  return {...s,scope,skillRows};
});
for(const s of spawns) {
  const p=rules.precision;
  if(s.unit===310963)verify(s.frame===p.spirit.frame&&s.life===p.spirit.ms&&s.cap===1,'勇气之灵');
  if(s.unit===480068||s.unit===480061)verify(s.frame===30&&s.cap===2&&s.life===(s.unit===480068?12000:22000)&&
    nums(field.get(s.unit)?.skillList??'')[1]===s.unit*100+1,'智慧之灵图腾与寿命');
  if(s.unit===480066)verify(s.frame===p.vitality.spawn&&s.life===p.vitality.life&&s.cap===1,'活力之灵');
  if(s.unit===480141)verify(s.frame===p.coffin[String(s.skill) as '10101412'|'10101413']&&s.cap===1&&s.life===21000&&
    s.life===7*p.behavior.coffinIntervalMs,'木棺生成；正文18秒，配置21秒');
  if([480041,480042].includes(s.unit))verify(s.frame===p.wind.ultSpawn&&s.life===15000&&s.cap===6,'星决种子');
}
const reviewedSpawns=['10101412:480141','10101413:480141','10200122:480122','10700213:480042','10700213:480041',
  '10800212:480068','10800212:480061','10800212:480184','10800213:310963','10800213:310963','10800222:480066',
  '19900322:480070','19900351:480107','50021101:480155','50021201:480156'];
verify(same(spawns.map(s=>`${s.skill}:${s.unit}`).sort(),reviewedSpawns.sort()),'玩家直接召唤的技能或战场物变化');
verify(same(spawns.filter(s=>s.unit===310963).map(t=>t.group).sort(),[10,16]),'两个条件组不能生成两只勇气之灵');
for(const [skill,unit,frame] of [[50021101,480155,38],[50021201,480156,75]]) {
  const shield=spawns.find(t=>t.unit===unit);
  verify(shield?.skill===skill&&shield.frame===frame&&shield.life===7000&&shield.cap===1,'护盾反击时限 '+skill);
  for(const [i,p] of petPrograms[skill].entries()) {
    const level=levels.find(r=>+r.skillId===unit*100+1&&+r.level===i+1);
    verify(!!level && values(String(level.valueParam),'#')[1]===Math.round(p.counter!*100),`护盾反击 ${skill}/${i+1}`);
  }
}
const costs=raw.inventory.filter(e=>e.type==='ConfigTConsumePackElementParams').flatMap(e=>e.refs.filter((r:typeof raw.tracks[number])=>r.enabled&&active(r.skill)&&/^get_toOwnElement(Base)?Datas\[\d+\]$/.test(r.route)).map((r:typeof raw.tracks[number])=>({...r,consume:e.consume,min:e.minimum,max:e.maximum})));
const changedBranches=Object.entries({...rules.precision.paidVariants,107003125:107003423,112001196:112001270}).map(([base,paid])=>{
  const source=object(+base),replacement=object(paid);
  const slots=(obj:typeof source)=>obj.refs.filter((r:typeof raw.tracks[number])=>r.enabled&&active(r.skill)).map((r:typeof raw.tracks[number])=>[r.skill,r.player,r.frame].join(':'));
  const intersection=unique<string>(slots(source).filter((s:string)=>slots(replacement).includes(s)));
  const tiers=levels.filter(t=>+t.elementId===+base);
  verify(tiers.length===12&&tiers.every(t=>Array.from({length:7},(_,grade)=>{
    const ratio=(el:string)=>ratios.get(`${t.skillId}:${t.level}:${el}:${grade}`);
    return ratio(base)!==undefined&&ratio(base)===ratio(String(paid));
  }).every(Boolean))&&same(data.recovery?.[base],data.recovery?.[paid]),`引爆替换同档倍率、回能 ${base}/${paid}`);
  verify(intersection.length>0&&data.weakBreak[base]<data.weakBreak[paid],`引爆替换 ${base}/${paid}`);
  return {base,paid,intersection};
});
verify(same(changedBranches.map(v=>`${v.base}:${v.paid}`).sort(),['107003125:107003423','107003150:107003424','111001222:111001250',
  '111001333:111001334','111001502:111001503','111001505:111001506','112001196:112001270','112001263:112001304',
  '112001265:112001261','199003151:199003152','199003423:199003424']),'实付替换元素变化');
for(const [el,skill,player,min,...frames] of [[107003190,10700310,2,2,207],[112001268,11200141,3,1,39,46],[112001260,11200113,0,1,234,240]]) {
  verify(same(costs.filter(r=>r.el===el&&r.player===player&&r.skill===skill&&r.consume==='true'&&+r.min===min&&+r.max===min).map(r=>r.frame),frames),`逐枚实扣 ${el}`);
}
verify(clawChecks.length===30&&clawChecks.reduce((n,c)=>n+c.times.length,0)===250&&object(510120401).triggerEvent==='2'&&object(510120401).triggerInv==='0'&&
  refs(510120402,5101204,0).some(r=>r.route.endsWith('get_triggerEffectList[0].get_targetElementUID')),'六种撕裂之爪触发及逐击分母');
const auditedContacts=new Map(petAudit.map(p=>[p.id,p.branches]));
const auditedBursts=new Map(burstAudit.map(p=>[p.id,p.evidence]));
const openingTimes=petAudit.flatMap(({id,pet})=>{
  verify(same(petTimings[id],data.skills[id]),`轴首特技播放器 ${id}`);
  const fps=fpsBySkill.get(id)!;
  const direct=auditedContacts.get(id)?.find(b=>b.player===0&&b.agrees);
  const expected=auditedBursts.get(id)?.map(b=>b.expected.map(list=>list.map(([at])=>at)))??
    (direct?[direct.expected.map(list=>list.map(([f])=>Math.round(f*1000/fps)))]:[]);
  return expected.flatMap((tiers,player)=>tiers.flatMap((times,i)=>{
    const level=data.joint!.pets[pet].levels[i];
    if(!level)return [];
    const skill=petTechniques(catalog.pets[pet],level)[0];
    const parts=techniqueParts(skill,{elapsed:player*20,fateReady:!!player});
    const clock=openingClock(skill.id,parts);
    const actual=parts.flatMap(p=>Array.from({length:p.hits},(_,j)=>clock(p,j)?.at)).sort((a,b)=>a!-b!);
    if(id===50024901)times=[...times,...Array.from({length:40},(_,j)=>Math.round(175*1000/fps)+(Math.floor(j/5)+1)*1250)].sort((a,b)=>a-b);
    verify(same(times,actual),`轴首属性逐击时间 ${id}/${player}/${i+1} ${times.slice(0,4)} / ${actual.slice(0,4)}`);
    return [{id,player,level,hits:times.length}];
  }));
});
const dotContacts=petAudit.flatMap(({id,pet})=>{
  const trait=catalog.builds.pets[pet].traits.find(t=>contactDots.has(t.id));
  if(!trait)return [];
  const fps=fpsBySkill.get(id)!;
  const base=auditedContacts.get(id)?.find(b=>b.player===0)?.expected.map(list=>list.map(([frame])=>Math.round(frame*1000/fps)));
  const players=base?[base]:auditedBursts.get(id)!.map(b=>b.expected.map(list=>list.map(([at])=>at)));
  return players.flatMap((lists,player)=>lists.map((times,i)=>{
    const skill=petTechniques(catalog.pets[pet],data.joint!.pets[pet].levels[i])[0];
    const actual=ailmentContacts(skill.id,techniqueParts(skill,{elapsed:0,fateReady:!!player}));
    verify(fps===60&&same(times,actual)&&(!player||id===50061101),`命中触发附伤时钟 ${id}/${player}/${i+1}`);
    return {id,trait:trait.id,player,level:i+1,times};
  }));
});
const curseContacts=dotContacts.filter(e=>e.trait==='5101319');
verify(curseContacts.length===25&&Math.max(...curseContacts.map(e=>e.times[e.times.length-1]-e.times[0]))===2430,'单次特技的全部诅咒判定早于首次到期');
verify(dotContacts.length===95&&dotContacts.reduce((n,e)=>n+e.times.length,0)===735&&
  same([...contactDots].sort(),['5101206','5101226','5101319','5101515'])&&object(510120601).triggerEvent==='25'&&
  dotContacts.filter(e=>e.trait==='5101515').every(e=>e.times.every((at,i)=>!i||at-e.times[i-1]>=500)),'十八种逐击触发和梦华九尾追加分支、植物毒素间隔');
const jointProcs=petAudit.flatMap(({pet})=>{
  const trait=catalog.builds.pets[pet].traits.find(t=>contactDots.has(t.id)||t.id==='5101204');
  if(!trait)return [];
  const id=+data.joint!.pets[pet].skillId,el=data.joint!.skills[id].elementId;
  const trigger=object(+`${trait.id}01`),damage=object(el);
  const target=raw.triggerEffects.find(t=>t.skill===+trait.id&&t.path===trigger.path+'.get_triggerEffectList[0]')?.target;
  const conditions=raw.conditions.filter(t=>t.skill===+trait.id&&t.path.startsWith(trigger.path+'.get_triggerConditionList')).map(t=>t.params);
  const direct=basicDamage.find(t=>t.skill===id&&t.el===el&&!t.player&&!t.group);
  const shot=jointShots.find(s=>s.id===id)?.shots[0];
  const at=direct?ms60(direct.frame):ms60(shot!.frame)+shot!.delay;
  verify(trigger.counter==='-1'&&trigger.triggerTimes==='1'&&trigger.triggerInv===(trait.id==='5101515'?'500':'0')&&
    damage?.damageType==='1'&&damage.types?.includes(22)&&fpsBySkill.get(id)===60&&trigger.triggerEvent===(trait.id==='5101206'?'25':'2')&&
    target===(trait.id==='5101226'?1:19)&&conditions.every(c=>c[0]===10000||c[0]===8&&c[1]===34&&damage.types?.includes(34)),`合击本人伤害和触发限制 ${id}`);
  const levels=data.joint!.pets[pet].levels.map(level=>{
    const team=assembleTeam(catalog,[{heroId:'107001',level:100,grade:0,pet,equipment:[],petBuild:{level,innate:null,learned:[],potentials:{},shiny:false,shinyFactor:null}}]);
    const order=['星鸣技','星结合击'].map(kind=>team.actions.find(a=>a.kind===kind&&!a.requirePayment)!);
    const r=simulateRotation({actors:team.actors,data,effects:[],waves:targetWave(),segments:team.replay(order),strict:true});
    const hit=r.rows.find(t=>t.derived==='奇波合击')!,extras=r.rows.filter(t=>t.derived==='奇波附伤');
    const chance=trait.id==='5101206'?hit.calculations![0].result.critRate:(9999-trigger.params[25])/10000;
    const interval=trait.id==='5101204'?0:trait.id==='5101319'?2000:1000;
    const count=trait.id==='5101204'?1:trait.id==='5101319'?6:trait.id==='5101226'?16:30;
    verify(+hit.skillId===id&&hit.timeMs-hit.startMs===at&&extras.length===(chance?count:0)&&extras.every((e,i)=>+e.skillId===id&&
      e.timeMs===hit.timeMs+Math.min(i+1,trait.id==='5101319'?5:count)*interval&&Math.abs(e.calculations![0].outcomes![0].probability-chance)<1e-9),`合击附伤逐档 ${pet}/${level}`);
    return {level,chance,extras:extras.length};
  });
  return [{pet,id,el,trait:trait.id,target,conditions,at,shot:!!shot,levels}];
});
verify(jointProcs.length===24&&jointProcs.flatMap(j=>j.levels).length===120,'五种附伤特性的合击档数');
const bleedChecks=raw.tracks.filter(r=>r.enabled&&r.el===14003&&raw.techniques.includes(r.skill)).map(r=>{
  const {skill,player,frame,slot,row,route}=r;
  const fps=fpsBySkill.get(skill)!,ms=Math.round(frame*1000/fps);
  const sameSlot=raw.tracks.filter(t=>t.enabled&&t.skill===skill&&t.player===player&&t.group===r.group&&t.frame===frame&&t.slot===slot&&t.row<row&&damageIds.has(t.el)).map(t=>t.el);
  const times=auditedContacts.get(skill)?.find(b=>b.player===player)?.expected.map(list=>list.map(([f])=>Math.round(f*1000/fps)))
    ??auditedBursts.get(skill)![player].expected.map(list=>list.map(([at])=>at));
  const counts=times.map(list=>list.filter(t=>t<=ms).length);
  verify(player===0&&!r.group&&r.frames===1&&fps===60&&frame===bleedTiming[skill]?.frame&&counts.length===5&&counts.every(n=>n===bleedTiming[skill].contacts),`裂伤施加前逐档命中 ${skill}`);
  return {skill,player,frame,slot,row,route,sameSlot,counts};
});
verify(same(bleedChecks.map(r=>[r.skill,r.slot,r.sameSlot]),[[50036001,32,[500360004]],[50057401,12,[]],[50057501,8,[]],[50059903,2,[500599000]],[50060003,13,[500600000]],[50060103,13,[500601005]]])&&bleedChecks.length===Object.keys(bleedTiming).length,'六招确定裂伤的攻击框与独立槽');
const petPayments=raw.techniques.flatMap(id=>{
  const spend=data.petTechniques![id][0].spend;
  if(!spend)return [];
  const refs=costs.filter(r=>r.skill===id&&r.consume==='true');
  const scope=['bind','shock'].includes(spend.kind)?'可选控制，首击检查实付':refs.length?'有直接消费包':'弹道碰撞未定位';
  verify(refs.every(r=>+r.min===spend.count&&+r.max===spend.count),`奇波消耗数量 ${id}`);
  const frame=refs.find(r=>r.player===0)?.frame;
  const contactCounts=frame!==undefined ? paymentHits.get(id)?.map(hits=>{
    const before=hits.filter(([t])=>t<=frame).length;
    verify(before>0 && (petPaymentContacts[id]??hits.length)===before,`超限付款前命中数 ${id}/${frame}`);
    return before;
  }):undefined;
  return [{id,spend,scope,refs,contactCounts}];
});
const directCosts=new Set(costs.filter(t=>raw.techniques.includes(t.skill)&&t.consume==='true').map(t=>t.skill));
verify(petPayments.filter(p=>p.contactCounts).length===11&&petPayments.reduce((n,p)=>n+(p.contactCounts?.length??0),0)===55,'有原始消费框的超限招式及档位');
verify(same(new Set(petPayments.filter(p=>p.refs.length).map(p=>p.id)),directCosts)&&
  same(petPayments.filter(p=>!p.refs.length).map(p=>p.id).sort(),[50005801,50011701,50011801]),'奇波消费包与弹道例外');
const playerClocks=Array.from(db.rows('skill-timing')).filter(r=>r[1]==='OK' && +r[6]>0 && r[7]).map(r=>{
  const frames=r[7].split('|').map(x=>x.split(':').map(Number)),duration=Math.max(...frames.map(f=>f[3]));
  if(duration>0)verify(data.skills[r[0]]?.frames===duration && data.skills[r[0]]?.fps===+r[6],`播放器时长 ${r[0]}`);
  return {id:r[0],fps:+r[6],frames};
});
// SwitchSkillIndex 的参数是槽号，GetIndexBySubSkillId 的参数是标识；分别记录，两者不保证相同。
const clocksBySkill=new Map(playerClocks.map(p=>[p.id,p.frames]));
const switchInputs=switches.map(({el,skill,index})=>{
  const frames=clocksBySkill.get(skill)??[],input=Number(index);
  // 同一个播放器可以有多个条件组，第三列切组不能增加槽位。
  const players=new Map(frames.map(f=>[f[0],f[1]])),count=players.size;
  verify(count>0&&Number.isInteger(input)&&frames.every(([slot,id])=>slot>=0&&slot<count&&players.get(slot)===id),`切换播放器列表 ${el}`);
  return {el,skill,input,count,asIndex:Math.max(0,Math.min(input,count-1)),asId:frames.find(f=>f[1]===input)?.[0]??null};
});
verify(switchInputs.filter(x=>x.input!==x.asIndex).length===10&&switchInputs.some(x=>x.skill==='509023'&&x.input===100&&x.asIndex===2&&x.asId===0),'切换序号和标识歧义');
// 固定防御为零。用手算的元素/通用乘区和真伤旁路检验计算及 GPU 打包，不用页面产生期望值。
let interactions=0;
for(const element of ['风','火']) for(const type of ['normal','true','overload'] as const) for(const resist of [-9900,1200,9500]) {
  const component:DamageComponent={key:'probe',name:'样本',label:'样本',sourceText:'',type,element,ratio:100,hits:1,basis:'ATK',category:'普攻',canCrit:false};
  const panel={1:10000,53:3000,21:2000},target={...DEFAULT_TARGET,defense:0,advantage:0,resistance:1200,elementResistance:resist};
  const mods={resistanceReduction:{风:15},mitigationReduction:15,vulnerability:10};
  const offset=-Math.max(-10000,resist-(element==='风'?1500:0))/10000;
  const expected=type==='true'?10000:Math.round(10000*((element==='风'?1.3:1)+offset)*1.23*1.1);
  const damage=computeDamage(component,panel,100,target,mods);
  const packed=packPanel({component,panel,heroLevel:100,target,mods});
  verify(damage.normal===expected && packed.elementOffset===offset && packed.genericOffset===0.03,`交互 ${element}/${type}/${resist}`);interactions++;
}
// 小动作池枚举一到三步前缀，不以搜索过程生成的分支作为比较集。
const team=assembleTeam(catalog,[{heroId:'107002',level:100,grade:2,pet:null,equipment:[]}]);
const actions=team.actions.filter(a=>['重击','星鸣技'].includes(a.kind!)&&!a.requirePayment);
const search=[];
for(const [hp,maxMs,gap] of [[1,3100,-1],[1000,3100,-1],[3000,3100,-1],[4600,3100,-1],[7500,3100,-1],[1e9,3100,-1],
  [1e9,333,-1],[1e9,482,-1],[1e9,483,-1],[1,3100,0],[1,3100,1800],[1500,3100,250]]) {
  const waves=targetWave(hp);
  if(gap>=0){waves[0].gapMs=gap;waves.push({...targetWave(hp)[0],id:'w2'});}
  const config={actors:team.actors,data,waves,effects:[],maxMs,strict:true};
  const all=actions.flatMap(a=>[[a],...actions.flatMap(b=>[[a,b],...actions.map(c=>[a,b,c])])]).map(segments=>simulateRotation({...config,segments}));
  const best=all.filter(r=>r.killed).sort((a,b)=>a.killTimeMs-b.killTimeMs)[0];
  const damage=Math.max(...all.filter(r=>r.completed).map(r=>r.totalDamage));
  const actual=(await solveRotation({...config,segments:[],auto:true,actions,beamWidth:4})).solutions[0];
  if(best)verify(actual?.killed && best.killTimeMs===actual.killTimeMs,`小池击杀 ${hp}/${maxMs}/${gap}`);
  else verify(!!actual && !actual.killed && actual.totalDamage>=damage,`未击杀候选 ${hp}`);
  if(actual) {
    const replay=simulateRotation({...config,segments:team.replay(actual.segments)});
    verify(replay.completed===true&&replay.killTimeMs===actual.killTimeMs&&replay.totalDamage===actual.totalDamage&&replay.rows.every(r=>r.timeMs<=maxMs),`时限与换波回放 ${hp}/${maxMs}/${gap}`);
  }
  search.push({hp,maxMs,gap,combinations:all.length,kill:best?.killTimeMs,damage,returned:actual?.killTimeMs,returnedDamage:actual?.totalDamage});
}
const periodic=assembleTeam(catalog,[{heroId:'107001',level:100,grade:0,pet:'500001',equipment:[]}]);
const wolf=periodic.actions.find(a=>a.source==='pet')!;
const cycleChecks=[];
for(const maxMs of [1916,1917,1946,1947,1977,2417,4476,4477]) {
  const config={actors:periodic.actors,data,waves:targetWave(),effects:[],maxMs,strict:true};
  const times=Array.from({length:6},(_,k)=>[1917,1947,1977].map(ms=>ms+k*500)).flat().filter(t=>t<=maxMs);
  const r=simulateRotation({...config,segments:[wolf]});
  const actual=(await solveRotation({...config,segments:[],actions:[wolf],auto:true})).solutions[0];
  const ticks=r.rows.filter(t=>t.derived==='奇波周期');
  verify(same(times,ticks.map(t=>t.timeMs)) && (!times.length || actual?.totalDamage===r.totalDamage&&actual.order.length===1),`周期截止 ${maxMs}`);
  cycleChecks.push({maxMs,times,damage:r.totalDamage,returned:actual?.totalDamage});
}
const counts={raw:raw.row,slots:raw.slotCount,formulas:pcFormula.size,levels:{...levelReport,unresolved:levelReport.unresolved.size},
  injected:injected.length,sharedHits:sharedHits.length,basicChains:basicChains.length,basicHits:basicChains.reduce((n,c)=>n+c.expected.length,0),
  groups:distribution(tracks,x=>x.status),conditionalGroups:distribution(conditionalGroups,x=>x.scope),trackGroups:distribution(trackGroups,x=>x.scope),jointShots:jointShots.length,branchHits,fireHits,timing:playerClocks.length,bridges:raw.bridges.length,shots:raw.shots.length,properties:properties.length,
  heroBuilds,checkedFrames,patternFrames,aggregateChecks,wisdomHits,handHits,multiPayments:multiPayments.length,pet:distribution(petAudit,x=>x.scope),petTiers:petAudit.reduce((n,p)=>n+p.checked.length,0),petHits:petAudit.flatMap(p=>p.checked).reduce((n,v)=>n+v,0),
  resistanceSamples:resistances.length,scaleRows:scaleChecks.length,scaleSamples:scaleChecks.reduce((n,c)=>n+c.samples.length,0),gradeSamples:grades.length,paidVariants:changedBranches.length,costRefs:costs.length,spawns:spawns.length,
  heavyChecks:heavyChecks.length,heavyHits:heavyChecks.reduce((n,v)=>n+v.hits,0),switchChecks:switchChecks.length,
  propertyRefs:distribution(statusEffects,s=>s.evidence),switchRefs:distribution(switches,s=>classifyReference(s.refs)),petPayments:distribution(petPayments,s=>s.scope),
  propertyScope:statusEffects.length,switches:switches.length,gradeGates:raw.inventory.filter(e=>[107214,107215,107218].includes(e.condition)).length,
  resources:resources.length,resourceElements:resourceElements.size,summons:summons.length,field:field.size,enemies:enemyRecords.length,curves,missing,
  spawnScope:distribution(spawnEvidence,s=>s.scope),interactions,search:search.length,cycleChecks:cycleChecks.length,errors:errors.length};
const report={batch:manifest.batch,counts,errors,chiyoEntries,fireCosts,removalListeners,effectClocks,areaClocks,petRecoveryChecks,tagAudit,restraintChecks,dynamicToughness,breakFlags,graphDelay,diagnostics:raw.diagnostics,petCalls,heatChecks,snapshots,snapshotAudit,residueAudit,sharedHits,basicChains,timedReceipts,abbyEnergy,mapleClock,shieldClock,castInjections,heavyThrust,trackGroups,jointShots,utilityMarks,songChecks,selectors:raw.selectors,
  scope:'按对象和字段反查；效果对象按元素、类型及配置偏移去重。轨道引用含嵌套引用，不能据此断定已触发。等级反算只核倍率和基准，未核执行条件。',
  limitations:['英雄分组按12档7定弦编译后汇总，条件组、整轨共享与未还原子弹另核','费用静态值与引爆候选逐项区分，未逐条实证能量到账','切换与召唤清单含非玩家单位，时长和分支未逐条实证','搜索只核小池击杀与未击杀，不能推出全局最优'],
  healingShots,criticalDefense,lumiChecks,reverseChecks,storyJoint,wingAlternates,bulletActions:raw.bulletActions,snapshotSources,bleedChecks,clawChecks,dotContacts,openingTimes,randomChecks,petAudit,burstAudit,branchChecks,rings,resistances,scaleChecks,unusedFixed,grades,costs,multiPayments,changedBranches,spawns:spawnEvidence,heavyChecks,switchChecks,petPayments,cycleChecks,conditionalGroups,specialGroups,fireSources,boxingBridges,
  unresolved:[...levelReport.unresolved],tracks,playerClocks,bridges:raw.bridges,shots:raw.shots,bulletElements:raw.bulletElements,validBulletRoots:raw.bullets,
  nestedProperties,prankSelection,insightChecks,petTimers,leechChecks,castEvents,lightningMasks,hitFlags,nebula:raw.nebula,tagConditions,targetTags,jointProcs,statusEffects,switches,switchInputs,summons,resources,enemyRecords,search};
mkdirSync('tmp',{recursive:true});
writeFileSync(`tmp/mechanism-audit-${manifest.batch.slice(0,16)}.json`,JSON.stringify(report,null,2)+'\n');
console.log(counts,errors.slice(0,20));
if(errors.length)process.exitCode=1;
