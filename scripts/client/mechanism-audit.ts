// node node_modules/vite-node/vite-node.mjs scripts/client/mechanism-audit.ts
// 从恢复副本反查运行输入。只在对应字段上给出验证结论；无轨道/多分支不自动按零命中处理。
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {sourceTables,collectMechanisms} from './mechanism-source.mjs';
import {resolveHeroFormula} from '../../src/combat/formulas/hero';
import {compileSkills} from '../../src/combat/axisCompiler';
import type {DamageComponent} from '../../src/logic/skills';
import {assembleTeam,targetWave,type Catalog} from './rotation-execution';
import {simulateRotation} from '../../src/rotation/engine';
import {solveRotation} from '../../src/rotation/solve';
import {computeDamage,DEFAULT_TARGET} from '../../src/logic/damage';
import {packPanel} from '../../src/logic/damageBatch';
import manifest from '../../src/data/combat-manifest.json';
import rules from '../../src/data/combat-rules.json';

const read=(p:string)=>JSON.parse(readFileSync(p,'utf8'));
const asset=(name:string)=>read(`public/data/${name}.json`);
const cn=(name:string):Record<string,string|number>[]=>read(`tmp/cn-35614636/tables/${name}.json`).rows;
const db=sourceTables('tmp/client-export-4.2.1-recovered');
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
verify(raw.row===3026641 && raw.slotCount===119633,'精度分母');
verify(same([...raw.heroes].sort(),Object.keys(catalog.heroes).sort()),'角色名册');
verify(same(raw.techniques.map(String).sort(),Object.keys(data.petTechniques!).sort()),'奇波特技名册');
verify(same(raw.joint.map(String).sort(),Object.keys(data.joint!.skills).sort()),'奇波合击名册');
const configs=new Map<number,{el:number;params:number[];formula:number;type:number;weak:number;sp:number[]}>();
for(const [row,id,...fields] of db.rows('element-config')) {
  const cell=(name:string)=>fields.find(s=>s.startsWith(`get_${name}=`))?.slice(name.length+5)??'';
  if(cell('isValidConfig')!=='true'||cell('elementConfigId')!==id) continue;
  configs.set(+row,{el:+id,params:nums(cell('functionParams')),formula:Number(/get_function_2=(\d+)/.exec(cell('formulaParams'))?.[1]),
    type:+cell('damageType'),weak:+cell('weakBreakDamageRate'),sp:['recoverSP','petRecoverSP','recoverInterval'].map(k=>+cell(k))});
}
const pcFormula=db.table('elementFormula');
for(const row of cn('element_formula')) verify(pcFormula.get(+row.id)?.functionOutput===row.functionOutput,`公式 ${row.id}`);
const levelReport={raw:0,linked:0,checks:0,unresolved:new Set<number>(),outside:0};
const levels=cn('skillsub_ele_value'), levelIndex=new Map(levels.map(x=>[+x.id,x]));
const references=new Set<string>(), resourceElements=new Set<number>();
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
const difficulty=cn('template_difficulty').filter(x=>+x.difficulty===1001&&+x.level<=110);
const missing:number[]=[],enemies=new Map<number,number[][]>(asset('enemies').map((x:{id:string;levels:number[][]})=>[+x.id,x.levels]));
let curves=0;
const enemyRecords=cn('enemy').map(e=>{
  const id=+e.id,phase=data.enemyPhases![id],hp=nums(String(e.hpIndex)),points=nums(String(e.kinsAtkPoint));
  const property=units.get(+e.propertyId)??+e.propertyId,base=template.get(property);
  verify(same(phase.hpBars,hp.length?hp:[1]) && same(phase.joint?.points??[],base?points:[]),`首领节点 ${id}`);
  const thresholds=hp.slice(1).map((_,i)=>Math.round(1e4*hp.slice(i+1).reduce((a,b)=>a+b,0)/hp.reduce((a,b)=>a+b,0))/1e4);
  verify(same(phase.rageStages.filter(s=>s.trigger==='bar').map(s=>s.thresholdRatio),thresholds),`换血条 ${id}`);
  if(!base) missing.push(id);
  else {
    const attrs=values(base.baseAttribute,'#');
    verify((phase.breakDurationMs??0)===(attrs[219]||0)&&(!points.length||phase.joint?.toughnessRate===attrs[224]),`架势 ${id}`);
    const curve=enemies.get(id);
    for(const row of difficulty.filter(r=>r.type===e.enemyType)) {
      const grow=values(template.get(+row.baseAttribute)!.baseAttribute,'#');
      const round=(k:number)=>Math.floor((attrs[k]*grow[k]+5000)/10000);
      verify(same(curve?.[+row.level-1],[+row.level,round(3),round(5)]),`防御生命 ${id}/${row.level}`);curves++;
    }
  }
  return {id,property,points,thresholds,excluded:!base?'缺属性模板，原始合击节点不可用':undefined};
});
verify(same(missing.slice().sort(),[320001,320002,320003]) && curves===387*110 && enemies.size===387,'敌人可用名册');
const active=(skill:number)=>['hero','technique','joint','field'].includes(raw.groups[skill]);
const direct=group(raw.tracks.filter(t=>active(t.skill)&&references.has(`${t.skill}:${t.el}`)&&t.enabled&&t.group===0),t=>`${t.skill}:${t.el}`);
const compiled=new Map<string,Set<number>>();
function add(d:Pick<DamageComponent,'nativeSkillId'|'nativeElementId'|'hits'>) {
  if(!d.nativeSkillId||!d.nativeElementId) return;
  const key=`${d.nativeSkillId}:${d.nativeElementId}`;
  if(!compiled.has(key)) compiled.set(key,new Set());compiled.get(key)!.add(d.hits);
}
for(const id of raw.heroes) for(let grade=0;grade<=6;grade++) {
  for(const skill of compileSkills(id,catalog.heroes[id],{},catalog.bundle,grade)) for(const d of skill.damage) if(!d.reference&&!d.inactiveVariant)add(d);
}
for(const id of raw.techniques) for(const part of data.petTechniques![id][0].parts)add({...part,nativeSkillId:String(id)});
for(const id of raw.joint)add({nativeSkillId:String(id),nativeElementId:data.joint!.skills[id].elementId,hits:1});
const tracks=[...new Set([...direct.keys(),...compiled.keys()])].sort().map(key=>{
  const [id,el]=key.split(':').map(Number),rows=direct.get(key)??[],fps=data.skills[id]?.fps;
  const players=[...group(rows,r=>String(r.player))].map(([player,records])=>({player:+player,frames:records.map(t=>t.frame).sort((a,b)=>a-b),rows:records.map(t=>t.row)}));
  const counts=[...compiled.get(key)??[]];
  const actual=(rules.precision.contacts as Record<number,Record<number,{player:number;frames:number[]}>>)[id]?.[el];
  const simple=rows.every(t=>t.frames===1 || t.interval>t.frames*1000/fps);
  const status=!counts.length?'轨道未匹配到可选段':!players.length?'无直接框或另有条件':!simple?'可重复接触':
    players.some(p=>!same(p.frames,players[0].frames))?'播放器分歧':!same(counts,[players[0].frames.length])?'分组待查':
      same(actual?.frames,players[0].frames)?'直接帧和次数吻合':'次数吻合，时钟另核';
  return {key,status,counts,players};
});
const switches=raw.inventory.filter(e=>e.type==='ConfigTSwitchSkillIndexElementParams');
const properties=raw.inventory.filter(e=>e.type==='ConfigTChangePropertyElementParams');
const debuffs=properties.filter(e=>[3,22,61,62,63,64,65,66,67,68,69,70].includes(e.attr)&&e.params?.[0]<0);
const statusEffects=debuffs.map(({el,id,path,attr,formula,condition,params,max,time,refs,row})=>({el,id,path,attr,formula,condition,max,time,row,
  defaultA:params[0],levels:levels.filter(v=>+v.elementId===el).map(v=>[v.skillId,v.level,v.valueParam]),
  owners:unique(refs.filter((r:{enabled:boolean})=>r.enabled).map((r:{skill:number})=>r.skill)),evidence:refs.some((r:{enabled:boolean})=>r.enabled)?'有轨道引用，须核条件':'仅配置或预载'}));
const summonObjects=raw.inventory.filter(e=>e.type==='ConfigTSummonElementParams');
const field=db.table('battlefieldItem');
const summons=[...raw.summons,...summonObjects].map(t=>({...t,field:field.get(+t.unit)?.skillList}));
const playerClocks=Array.from(db.rows('skill-timing')).filter(r=>r[1]==='OK' && +r[6]>0 && r[7]).map(r=>{
  const frames=r[7].split('|').map(x=>x.split(':').map(Number)),duration=Math.max(...frames.map(f=>f[3]));
  if(duration>0)verify(data.skills[r[0]]?.frames===duration && data.skills[r[0]]?.fps===+r[6],`播放器时长 ${r[0]}`);
  return {id:r[0],fps:+r[6],frames};
});
// 固定防御为零。用手算的元素/通用乘区和真伤旁路检验计算及 GPU 打包，不用页面产生期望值。
let interactions=0;
for(const element of ['风','火']) for(const type of ['normal','true','overload'] as const) for(const resist of [-9900,1200,9500]) {
  const component:DamageComponent={key:'probe',name:'样本',label:'样本',sourceText:'',type,element,ratio:100,hits:1,basis:'ATK',category:'普攻',canCrit:false};
  const panel={1:10000,53:3000,21:2000},target={...DEFAULT_TARGET,defense:0,advantage:0,resistance:1200,elementResistance:resist};
  const mods={resistanceReduction:{风:15},vulnerability:10};
  const offset=-Math.max(-10000,resist-(element==='风'?1500:0))/10000;
  const expected=type==='true'?10000:Math.round(10000*((element==='风'?1.3:1)+offset)*1.08*1.1);
  const damage=computeDamage(component,panel,100,target,mods);
  verify(damage.normal===expected && packPanel({component,panel,heroLevel:100,target,mods}).elementOffset===offset,`交互 ${element}/${type}/${resist}`);interactions++;
}
// 使用小动作池，独立枚举首发和两次施放，时限使第三次动作无法进入；预期按各前缀实际致命时点比较。
const team=assembleTeam(catalog,[{heroId:'107002',level:100,grade:2,pet:null,equipment:[]}]);
const actions=team.actions.filter(a=>['重击','星鸣技'].includes(a.kind!)&&!a.requirePayment);
const search=[];
for(const hp of [1,1000,3000,4600,7500,1e9]) {
  const config={actors:team.actors,data,waves:targetWave(hp),effects:[],maxMs:3100,strict:true};
  const all=actions.flatMap(a=>[[a],...actions.map(b=>[a,b])]).map(segments=>simulateRotation({...config,segments}));
  const best=all.filter(r=>r.killed).sort((a,b)=>a.killTimeMs-b.killTimeMs)[0];
  const damage=Math.max(...all.filter(r=>r.completed).map(r=>r.totalDamage));
  const actual=(await solveRotation({...config,segments:[],auto:true,actions,beamWidth:4})).solutions[0];
  if(best)verify(actual?.killed && best.killTimeMs===actual.killTimeMs,`两步击杀 ${hp}`);
  else verify(!!actual && !actual.killed && actual.totalDamage>=damage,`未击杀候选 ${hp}`);
  search.push({hp,combinations:all.length,kill:best?.killTimeMs,damage,returned:actual?.killTimeMs,returnedDamage:actual?.totalDamage});
}
const counts={raw:raw.row,slots:raw.slotCount,formulas:pcFormula.size,levels:{...levelReport,unresolved:levelReport.unresolved.size},
  groups:distribution(tracks,x=>x.status),timing:playerClocks.length,bridges:raw.bridges.length,shots:raw.shots.length,properties:properties.length,
  debuffs:statusEffects.length,switches:switches.length,gradeGates:raw.inventory.filter(e=>[107214,107215,107218].includes(e.condition)).length,
  resources:resources.length,resourceElements:resourceElements.size,summons:summons.length,field:field.size,enemies:enemyRecords.length,curves,missing,
  interactions,search:search.length,errors:errors.length};
const report={batch:manifest.batch,counts,errors,diagnostics:raw.diagnostics,
  scope:'按对象和字段反查；效果对象按元素、类型及配置偏移去重。轨道引用含嵌套引用，不能据此断定已触发。等级反算只核倍率和基准，未核执行条件。',
  limitations:['伤害分组按各定弦默认等级编译，条件组、整轨共享与未还原子弹另核','费用只核静态值；不等于逐个事件能量到账','切换与召唤清单含非玩家单位，时长和分支未逐条实证','搜索只核小池击杀，不能推出全局最优'],
  unresolved:[...levelReport.unresolved],tracks,playerClocks,bridges:raw.bridges,shots:raw.shots,validBulletRoots:raw.bullets,
  statusEffects,switches,summons,resources,enemyRecords,search};
mkdirSync('tmp',{recursive:true});
writeFileSync(`tmp/mechanism-audit-${manifest.batch.slice(0,16)}.json`,JSON.stringify(report,null,2)+'\n');
console.log(counts,search,errors.slice(0,10));
if(errors.length)process.exitCode=1;
