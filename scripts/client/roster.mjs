import assert from 'node:assert/strict';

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
