import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';

const keyed=new Set(['accessory','accessory-level','accessory-entry','accessoryUpgrade','accessoryMain','accessoryQuality','accessorySet',
  'skillEntry','soulessence','soulessence-value','soulessenceGrade','soulessenceRank','battleInfo','enemy','enemyPack','abbysBuff','abbysBuffGroup']);

// 分片哈希之外，另查少解析一行、等量重号和行键错挂。
export function verifyExportRows(name,summary,rows) {
  const counts=/ expected=(\d+) seen=(\d+) written=(\d+) /.exec(summary);
  assert(counts&&counts[1]===counts[2]&&+counts[3]===rows.length&&(name==='game'||counts[2]===counts[3]),`${name} 导出与实际行数不符`);
  if(!keyed.has(name))return;
  const field=name==='battleInfo'?'get_attrVal=':'get_id=';
  const ids=new Set();
  for(const [id,...cells] of rows) {
    assert(/^\d+$/.test(id)&&!ids.has(id)&&cells.filter(s=>s.startsWith(field)).join()===field+id,`${name} 行键错挂或重复 ${id}`);
    ids.add(id);
  }
  assert(ids.size,`${name} 名册为空`);
}

export function identicalIds(label,actual,expected) {
  const a=new Set(actual),b=new Set(expected);
  assert(a.size&&a.size===actual.length&&b.size===expected.length,`${label} 空表或重复编号`);
  assert.deepEqual(a,b,`${label} 来源与产物编号不符`);
}

function unique(rows,key,label) {
  const index=new Map();
  for(const r of rows) {
    const id=key(r);
    assert(id&&!index.has(id),`${label} 缺键或重复 ${id}`);
    index.set(id,r);
  }
  return index;
}
function slots(list) {
  const items=list.split('|').map(x=>x.split('#'));
  assert(items.every(([slot,id,...rest])=>/^\d+$/.test(slot)&&/^\d+$/.test(id)&&!rest.length),'角色槽位结构变化');
  return new Map([...unique(items,r=>r[0],'角色槽位')].map(([key,pair])=>[key,pair[1]]));
}

// 固定的是当前支持的技能/定弦结构。名册、档位主键及共用特技由两端来源推导。
export function verifyRoster({heroes,pets,cn,grades,levels,upgrades,baseOnly}) {
  const h=unique(heroes,r=>r.get_id,'角色'),p=unique(pets,r=>r.get_id,'物种');
  const refH=unique(cn.table('hero').rows.filter(r=>r.isUsable===1),r=>String(r.id),'国服角色');
  const refP=unique(cn.table('pet').rows.filter(r=>r.iconographyshow===1&&r.isBattle),r=>String(r.id),'国服物种');
  assert(h.size&&p.size,'战斗名册为空');
  assert.deepEqual(new Set(h.keys()),new Set(refH.keys()),'双端可用角色不符');
  assert.deepEqual(new Set(p.keys()),new Set(refP.keys()),'双端战斗物种不符');
  const tiers=new Map(),counters=new Map(),heroSkills=new Set();
  for(const [id,hero] of h) {
    const ref=refH.get(id),system=ref.skillSystem.split('|');
    assert.equal(hero.get_skillSystem,`[${ref.skillSystem}]`,`技能目录 ${id}`);
    assert.equal(system.length,6,`角色技能结构变化 ${id}`);
    const entries=slots(ref.skillList);
    assert.deepEqual(slots(hero.get_skillList.slice(1,-1).replaceAll('=','#').replaceAll(',','|')),entries,`技能槽不符 ${id}`);
    assert(entries.has('201')!==entries.has('203')&&entries.has('208'),`缺合击或星携槽不唯一 ${id}`);
    for(const [i,slot] of ['3','4',entries.has('201')?'201':'203'].entries())assert.equal(entries.get(slot),system[i+1],`主动技能错挂 ${id}/${slot}`);
    for(const slot of ['207','209']) {
      const counter=entries.get(slot);
      assert(counter&&!counters.has(counter),`反击槽位缺失或重复 ${id}/${slot}`);
      counters.set(counter,slot);
    }
    for(const [i,skill] of system.entries()) {
      assert(skill.startsWith(id)&&!tiers.has(skill),`角色技能错挂或重复 ${id}/${skill}`);
      heroSkills.add(skill);
      tiers.set(skill,i<4?12:1);
    }
  }
  const gradeTable=cn.table('hero_grade'),text=gradeTable.texts['zh-CN'];
  const byGrade=unique(grades,r=>`${r.get_heroId}:${r.get_grade}`,'定弦');
  const refGrades=unique(gradeTable.rows,r=>`${r.heroId}:${r.grade}`,'国服定弦');
  assert.deepEqual(new Set(byGrade.keys()),new Set(refGrades.keys()),'双端定弦档位不符');
  for(const [key,r] of refGrades) {
    const row=byGrade.get(key);
    const attrs=r.mainAttr?r.mainAttr.split('|').map(s=>`[${s.replace('#','|')}]`).join('|'):'';
    assert(h.has(String(r.heroId))&&Number.isInteger(r.grade)&&r.grade>=0&&r.grade<=6&&row.get_id===String(r.id)&&
      row.get_mainAttr===`[${attrs}]`&&row.get_mainSkill===`[${r.mainSkill}]`&&
      ['text','title'].every(k=>row[`get_${k}`]===(text[r[k]]??'').replaceAll('\n','\\n')),`定弦错挂或正文属性冲突 ${key}`);
  }
  assert.equal(byGrade.size,h.size*7,'角色定弦缺档');
  const techniques=new Set(),joints=new Set();
  for(const [id,pet] of p) {
    const ref=refP.get(id);
    assert(ref.signatureSkillList===`1#${pet.technique}#1`&&ref.breakSkillList===`601#${pet.joint}`,`奇波特技或合击错挂 ${id}`);
    techniques.add(pet.technique);joints.add(pet.joint);
    for(const skill of [pet.technique,pet.joint]) {
      assert(!heroSkills.has(skill)&&!(techniques.has(skill)&&joints.has(skill)),`技能类型冲突 ${skill}`);
      tiers.set(skill,5);
    }
  }
  const required=new Set([...tiers].flatMap(([id,n])=>Array.from({length:n},(_,i)=>`${id}_${i+1}`)));
  for(const [key,id,,level] of levels)if(tiers.has(id))assert(key===`${id}_${level}`&&required.delete(key),`技能档位错挂、重复或越界 ${key}`);
  assert(!required.size,`技能缺级 ${[...required].slice(0,5)}`);
  const unlocks=new Map([...p.keys()].map(id=>[id,[1]]));
  for(const r of upgrades) {
    const list=unlocks.get(r.get_petId);
    if(!list)continue; // 升级表还包括未开放物种。
    const tier=Number(r.get_skillLevel);
    assert(Number.isInteger(tier)&&tier>=2&&tier<=5&&list[tier-1]===undefined,`奇波升级档位重复或越界 ${r.get_petId}/${tier}`);
    list[tier-1]=Number(r.get_petLevel);
  }
  for(const [id,list] of unlocks) {
    assert(list.length===(baseOnly.includes(id)?1:5)&&Array.from(list).every((v,i)=>Number.isInteger(v)&&(!i||v>list[i-1])),`奇波升级缺档或顺序错误 ${id}`);
  }
  return {unlocks,counters,heroSkills,techniques,joints};
}

/** 规则锁包含持有者。新增共用技能的物种不改变技能编号，仍需核对升级、受益者与组合条件。 */
export function extensionReview(before,next,changes,previousTracks={},currentTracks={}) {
  const added=name=>Object.keys(next[name]).filter(id=>!before[name][id]);
  const heroes=added('hero-skills'),pets=added('pet-skills');
  const owners=new Map();
  for(const [id,hero] of Object.entries(next['hero-skills']))for(const skill of hero.skills)owners.set(skill.id,id);
  const links=new Map();
  for(const [pet,profile] of Object.entries(next['pet-skills']))for(const skill of profile.skills) {
    if(!links.has(skill.id))links.set(skill.id,[]);
    links.get(skill.id).push(pet);
  }
  const catalogs={};
  const index=(rows,key=r=>r.id)=>Object.fromEntries((rows??[]).map(row=>[key(row),row]));
  const collections=b=>({equipment:b.shared?.gear?.items,sets:b.shared?.gear?.sets,quality:index(b.shared?.gear?.quality,r=>r.grade),
    entries:index(b.loadout?.entries,r=>`${r.id}:${r.level}`),souls:b.soulessence?.items,attributes:index(b.loadout?.attributes),
    enemies:index(b.enemies),phases:b.rotation?.enemyPhases,abyss:index(b.rotation?.abyssBuffs),groups:index(b.rotation?.buffGroups),
    basicLinks:b.shared?.precision?.basicLinks,skillTree:b['hero-skill-tree']?.skills,timings:b.rotation?.skills,
    heroCosts:b.shared?.heroCosts,petEnergy:b.rotation?.petEnergy,petPrograms:b.rotation?.petTechniques,joints:b.rotation?.joint?.skills,
    petLinks:b.rotation?.joint?.pets,weakBreak:b.rotation?.weakBreak,recovery:b.rotation?.recovery,
    formulas:b['hero-formulas']?.elements,levels:b['hero-formulas']?.overrides,attributesByElement:b['hero-element-attrs']?.elements,
    growth:b.shared?.growth,precision:Object.fromEntries(Object.entries(b.shared?.precision??{}).filter(([k])=>!['digest','basicLinks'].includes(k)))});
  const old=collections(before),fresh=collections(next);
  for(const [name,rows] of Object.entries(fresh)) {
    const prev=old[name]??{},after=rows??{};
    const delta={added:Object.keys(after).filter(k=>!Object.hasOwn(prev,k)),removed:Object.keys(prev).filter(k=>!Object.hasOwn(after,k)),
      changed:Object.keys(after).filter(k=>Object.hasOwn(prev,k)&&!isDeepStrictEqual(prev[k],after[k]))};
    if(Object.values(delta).some(ids=>ids.length))catalogs[name]=delta;
  }
  const mechanisms=[];
  const ownership=(batch,id)=>{
    const tree=batch['hero-skill-tree']?.skills,chain=new Set();
    while(id&&id!=='0'&&!chain.has(id)){chain.add(id);id=String(tree?.[id]?.[1]??'');}
    return ['hero-skills','pet-skills'].flatMap(k=>Object.entries(batch[k]).filter(([,p])=>p.skills.some(s=>chain.has(String(s.id)))).map(([owner])=>owner));
  };
  for(const id of new Set([...Object.keys(previousTracks),...Object.keys(currentTracks)])){
    const a=previousTracks[id]??{},b=currentTracks[id]??{};
    const fields=[...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>a[k]!==b[k]);
    if(fields.length)mechanisms.push({id,kind:!previousTracks[id]?'新增':!currentTracks[id]?'移除':'变化',fields,
      before:ownership(before,id),after:ownership(next,id)});
  }
  const review=[];
  for(const change of changes) {
    const [type,id,level]=change.key.split(':');
    if(!['skill','grade','pet','trait','factor','entry','set'].includes(type))continue;
    const program=type==='pet'?next.shared.petTechniques[id]?.[level-1]:undefined;
    const reasons=[];
    if(type==='skill'||type==='grade')reasons.push('核对动作、定弦门槛、支付、状态与交接');
    const owner=owners.get(id);
    const row=type==='skill'&&owner?next['hero-skills'][owner].skills.find(s=>s.id===id)?.levels?.find(l=>l.level===+level):undefined;
    const clauses=row?.description.split(/[。；\n]+/).filter(Boolean)??[];
    if(clauses.some(s=>/若|仅|持有|条件|有概率|触发|叠加|层|期间|召唤|每隔|替换/.test(s)))reasons.push('存在条件或派生，需核对实际授权，不按无条件效果放行');
    if(type==='trait'||type==='factor')reasons.push('核对属性、触发与适用对象');
    if(type==='entry'||type==='set')reasons.push('核对装备、灵子持有者及技能档位，验证触发条件与实际受益对象');
    if(type==='pet') {
      if(!program)reasons.push('核对合击、普通技能或已移除来源');
      else {
        if(!program.parts.length)reasons.push('无已编译直伤，核对治疗、控制或未识别伤害');
        if(program.parts.some(p=>!p.nativeHits&&next.shared.precision.contacts[id]?.[p.nativeElementId]?.frames.length!==p.hits))
          reasons.push('判定不完整，核对弹道、分支和重复接触');
        if(program.scales)reasons.push('核对缩放属性及受益者');
        if(program.gain||program.spend)reasons.push('核对产印与实付时点');
        reasons.push('核对附加条件、同目标次数及共用物种');
      }
    }
    review.push({...change,owners:type==='pet'?links.get(id):type==='skill'&&owner?[owner]:type==='grade'?[id]:undefined,reasons,clauses});
  }
  return {heroes,pets,review,catalogs,mechanisms};
}
