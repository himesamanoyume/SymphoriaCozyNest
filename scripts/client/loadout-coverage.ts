import { maxChoice } from '../../src/combat/optimizer/candidates';
import { PROFESSION_NAMES, type LoadoutData } from '../../src/logic/loadout';
import { soulProfessionMatches } from '../../src/logic/soulessence';
import { defaultPetBuild, selectedFactors } from '../../src/logic/petBuild';
import { staticSouls } from '../../src/combat/rules/gear';
import { valuesFor } from '../../src/combat/rules/values';
import { simulateRotation } from '../../src/rotation/engine';
import type { TeamMemberState } from '../../src/combat/contracts';
import { assembleTeam, targetWave, type Catalog } from './rotation-execution';

type Choices=TeamMemberState['equipment'];

/** 每件取已解锁的最高档、每槽选一件，再跨槽加总。保留能达到该档的真实物品和星数。 */
export function reachableAffixes(data:LoadoutData) {
  const examples=new Map<string,Choices>();
  for(const id of new Set(data.entries.map(e=>e.id))) {
    const sums=new Map<number,Choices>([[0,[]]]);
    const cap=Math.max(...data.entries.filter(e=>e.id===id).map(e=>e.level));
    for(const slot of new Set(data.equipment.map(item=>item.slot))) {
      const prior=[...sums];
      for(const item of data.equipment.filter(e=>e.slot===slot)) {
        const refs=item.entries.filter(r=>r.id===id&&r.star<=item.maxStar);
        for(const {star} of refs) {
          const value=Math.max(...refs.filter(r=>r.star<=star).map(r=>r.level));
          for(const [total,gear] of prior) {
            const level=Math.min(cap,total+value);
            if(sums.has(level)) continue;
            const copy=gear.slice();
            copy[slot-1]={...maxChoice(item),star};
            sums.set(level,copy);
          }
        }
      }
    }
    for(const [level,gear] of sums) if(level) examples.set(`entry:${id}:${level}`,gear);
  }
  return examples;
}

/** 两页共用面板，排轴额外验证时钟、来源与实装路径。没有触发的条件不因同一次普攻有伤害就算生效。 */
export function probeAssembly(c:Catalog,witnesses:{source:string;owner:string;paths:string[]}[]) {
  const problems:string[]=[];
  const samples:{key:string;owner:string;path:string;detail?:unknown}[]=[];
  const member=(heroId='107001'):TeamMemberState=>({heroId,grade:0,level:100,pet:null,equipment:[]});
  const run=(owner:TeamMemberState)=>{
    const team=assembleTeam(c,[owner]);
    const actor=team.actors[0];
    // 按权重排在首位的普攻可能是需要结缘的强化形态。
    const basic=team.actions.find(a=>a.id===`0:${owner.heroId}01:0`)!;
    const r=simulateRotation({actors:team.actors,data:c.data,effects:[],waves:targetWave(),segments:[basic],strict:true});
    if(!r.completed||!r.rows.length||!Number.isFinite(r.totalDamage)) problems.push(`${owner.heroId} 试装执行失败 ${r.invalidReason}`);
    return {actor,stats:actor.buffs!.stats,observed:new Set(r.rows.flatMap(row=>row.buffs.map(b=>b.id)))};
  };
  const available=reachableAffixes(c.loadout);
  const unreachable:string[]=[];
  for(const hero of c.loadout.heroes) {
    const owner=member(hero.id);
    let prior=run(owner).stats.raw;
    for(const g of hero.grades) {
      const key=`grade:${hero.id}:${g.grade}`;
      const {stats}=run({...owner,grade:g.grade});
      for(const [attr,value] of Object.entries(g.attributes)) {
        if(Math.abs((stats.raw[attr]??0)-(prior[attr]??0)-value)>1e-6) problems.push(`${key} 静态定弦 ${attr} 增量错误`);
      }
      if(Object.keys(g.attributes).length) samples.push({key,owner:hero.id,path:'定弦前后面板增量',detail:g.attributes});
      prior=stats.raw;
    }
  }
  for(const e of c.loadout.entries) {
    const key=`entry:${e.id}:${e.level}`;
    const equipment=available.get(key);
    if(!equipment) {unreachable.push(key);continue;}
    const {stats,observed}=run({...member(),equipment});
    const bound=stats.axisSources.some(s=>s.id===e.id&&s.level===e.level);
    const expected:Record<string,number>={...e.attributes};
    if(e.id==='1014'||e.id==='1015') for(const attr of e.id==='1014'?['21:300','21:301']:['21:302','21:303']) expected[attr]=valuesFor(e.id,e.level)[0];
    for(const [attr,value] of Object.entries(expected)) if(!stats.bundles.some(b=>b.name===`装备词条 · ${e.name}`&&b.attributes[attr]===value))
      problems.push(`${key} 静态词条 ${attr} 数值错误`);
    const shown=stats.effects.find(s=>s.source==='装备词条'&&s.name===e.name&&s.combinedLevel===stats.affixLevels[e.id]);
    if(!shown||shown.description!==e.description||stats.affixLevels[e.id]<e.level ||
      (e.conditional&&!['1014','1015'].includes(e.id)&&!bound)) problems.push(`${key} 词条实装错档`);
    samples.push({key,owner:'107001',path:bound?([...observed].some(s=>s.includes(`:${e.id}:`))?'普攻观察到状态':'编译事件，触发另核'):'面板',detail:equipment});
  }
  const sets=new Map<string,Choices>();
  for(const item of c.loadout.equipment) {
    const m=member();
    m.equipment[item.slot-1]=maxChoice(item);
    const {stats}=run(m);
    if(stats.equipment[0]?.id!==item.id||!stats.equipment[0].main.some(s=>s.total>0)) problems.push(`装备 ${item.id} 主属性错误`);
    samples.push({key:`equipment:${item.id}`,owner:m.heroId,path:'主属性与槽位'});
    if(item.set) {
      const group=sets.get(item.set.id)??[];
      group[item.slot-1]=maxChoice(item);
      sets.set(item.set.id,group);
    }
  }
  for(const [set,gear] of sets) {
    const items=gear.filter(x=>!!x);
    const {stats}=run({...member(),equipment:gear});
    for(const e of stats.sets.find(s=>s.id===set)!.effects) {
      const key=`set:${e.id}:${e.pieces}`;
      const partial=gear.map(g=>g&&items.indexOf(g)<e.pieces-1?g:null);
      const below=run({...member(),equipment:partial}).stats.sets.find(s=>s.id===set);
      if(!e.active||below?.effects.some(x=>x.id===e.id&&x.active)) problems.push(`${key} 件数门槛错误`);
      if(e.pieces===2&&Object.entries(e.attributes).some(([attr,value])=>!stats.bundles.some(b=>b.name===`套装 · ${e.name} 2件`&&b.attributes[attr]===value)))
        problems.push(`${key} 两件套属性错误`);
      samples.push({key,owner:set,path:'满足件数与少一件对照',detail:gear});
    }
  }
  for(const [id,item] of Object.entries(c.souls.items)) if(item.skill) {
    const skill=item.skill.id;
    for(const {level:star} of item.skill.levels) {
      const key=`entry:${skill}:${star}`;
      for(const positive of [true,false]) {
        const hero=c.loadout.heroes.find(h=>soulProfessionMatches(item,PROFESSION_NAMES[h.profession])===positive);
        if(!hero) {if(positive) problems.push(`${id} 缺少适用职业`);continue;}
        const owner={...member(hero.id),soul:{id,star,level:item.maxLevel},pet:'500764'};
        const {actor,stats,observed}=run(owner);
        const path=stats.axisSources.some(s=>s.id===skill&&s.level===star)?'事件':actor.buffs?.energySoul?.id===skill?'回能':
          skill==='1900770'&&actor.petCombat?.jointOpening?.attributes['21']?'奇波搭档':undefined;
        if(staticSouls[skill]) {
          const noSkill={...c,souls:{...c.souls,items:{...c.souls.items,[id]:{...item,skill:null}}}};
          const base=assembleTeam(noSkill,[owner]).actors[0].buffs!.stats.raw;
          const delta=(stats.raw[staticSouls[skill]]??0)-(base[staticSouls[skill]]??0);
          if(Math.abs(delta-(positive?valuesFor(skill,star)[0]:0))>1e-6) problems.push(`${key} 常驻职业过滤或数值错误`);
        } else if(!!path!==positive) problems.push(`${key} 职业或路径错误 ${hero.id}`);
        samples.push({key,owner:hero.id,path:positive?path??'常驻面板':'异职业屏蔽技能',detail:{id,star,observed:[...observed].some(x=>x.includes(`:${skill}:`))}});
      }
    }
  }
  for(const w of witnesses) {
    if(!w.owner||!/^factor:|^trait:/.test(w.source)) continue;
    const [type,id]=w.source.split(':');
    const p=c.builds.pets[w.owner],petBuild=defaultPetBuild(p);
    if(type==='factor') {
      if(p.innate.includes(id)) petBuild.innate=id;
      else if(p.shiny.includes(id)) {petBuild.shiny=true;petBuild.shinyFactor=id;}
      else petBuild.learned=[id];
      if(!selectedFactors(c.builds,p,petBuild).some(f=>f.id===id)) problems.push(`${w.source} 物种不可装配`);
    }
    const {actor}=run({...member(),pet:w.owner,petBuild});
    const sources=type==='trait'?actor.petCombat?.traits:actor.petCombat?.factors;
    if(!sources?.some(x=>x.id===id)) problems.push(`${w.source} 未进入战斗配置`);
    samples.push({key:`${w.source}:1`,owner:w.owner,path:'核验物种及槽位，效果变化见毕业搭配对照',detail:petBuild});
  }
  return {samples,unreachable,problems};
}
