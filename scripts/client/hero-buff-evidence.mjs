import { isDeepStrictEqual } from 'node:util';

// 属性变更按独立类型和等级覆盖核对，仍禁止作为攻击、回能或改挂父技能。
export function checkHeroBuffEvidence(batch) {
  const {elements,overrides}=batch['hero-formulas'], tree=batch['hero-skill-tree'].skills;
  const skills=new Map(Object.values(batch['hero-skills']).flatMap(h=>h.skills.map(s=>[s.id,s.levels])));
  const errors=[], expected=new Set();
  function verify(owners,ids,parent,params,pattern,rounded=false) {
    for (const owner of owners) for (const id of ids) for(let level=1;level<=12;level++) {
      const key=`${owner}:${level}:${id}`, row=overrides[key], values=params(level);
      expected.add(key);
      const config=elements[id];
      if (id!==108002071) {
        const p=batch.shared.precision?.profiles[id];
        if (!p || !isDeepStrictEqual(p.levels[level],Object.values(values))) errors.push(`${key}: 属性参数与等级不符`);
      }
      if (!config || (id===108002071 ? config.type!==5 || config.formulas[1]!==2053 : !config.unresolved) ||
          tree[owner]?.[1]!==String(owner===parent?0:parent) || row?.duration!==0 ||
          !isDeepStrictEqual(row.params,{7:10000,...values})) errors.push(`${key}: 非攻击参数槽或归属变化`);
      if (!pattern) continue;
      const text=skills.get(String(parent))?.find(r=>r.level===level)?.description;
      const amount=Math.abs(values[1])/100;
      if (Number(pattern.exec(text)?.[1])!==(rounded?Math.round(amount):amount)) errors.push(`${key}: 增益正文与同级参数不符`);
    }
  }
  const curve=base=>level=>({1:base+(level-1)*base/10});
  const scale=(a,b,h)=>()=>({1:a,2:b,8:h});
  verify([10700213],[107002266,107002267],10700213,scale(1000,3200,1600));
  verify([10700213],[107002284,107002285],10700213,scale(1000,4800,3200));
  verify([10700204,10700210],[107002294,107002297],10700201,curve(-1000),/「荆棘」效果，使敌方防御力降低([\d.]+)%/);
  verify([10800210,10800242],[108002235],10800201,curve(-1000),/「流水之灵」效果：降低敌方防御力([\d.]+)%/);
  verify([10800213],[108002012],10800213,curve(1000),/全队暴击率提高([\d.]+)%/);
  verify([11100113],[111001577],11100113,curve(2000),/使自身架势破坏效率提高([\d.]+)%/);
  for(const [owner,id] of [[19900122,199001049],[19900222,199002266]])
    verify([owner],[id],owner,curve(500),/友方全体攻击力提高([\d.]+)%/);
  verify([48012201],[480122004],10200122,level=>({1:1800+level*100}),/接下来受到的伤害将降低([\d.]+)%/);
  // 显示说明按整数舍入。计算读取等级表的基点原值，易伤来自属性22的负值。
  verify([10101413],[101014142],10101413,curve(1500),/全队伤害提高([\d.]+)%/,true);
  verify([10700313],[107003263],10700313,curve(-1500),/使敌方受到伤害提高([\d.]+)%/,true);
  verify([11200113],[112001272],11200113,curve(1500),/则全队攻击力提高([\d.]+)%/,true);
  for(const owner of [10101412,10101413]) {
    verify([owner],[101014153],owner,scale(4167,1000,500));
    verify([owner],[101014154],owner,scale(4167,2000,1500));
  }
  verify([10800212],[108002158],10800212,scale(625,2000,1000));
  verify([48006601],[108002118],10800212,scale(1000,3000,1500));
  verify([48006601],[480066002],10800212,scale(1000,6000,4500));
  verify([48006601],[108002071],10800212,()=>({1:300}));
  const skillText=(id,clause)=>{
    const levels=skills.get(String(id));
    if (!levels?.length || levels.some(row=>!row.description.includes(clause))) errors.push(`${id}: 来源缩放说明变化`);
  };
  skillText(10700213,'全队风属性伤害和木属性伤害提高16%，米砂每有1000点基础生命值上限，此增益额外提高1%，上限不超过32%');
  skillText(10101461,'全队全属性伤害提高5%，兰香子每有240点基础超限强度，此增益额外提高1%，上限不超过10%');
  skillText(10800212,'全队暴击率提高10%，璐璐卡每有1600点基础生命值上限，此增益额外提高1%，上限不超过20%');
  skillText(10800261,'暴击伤害提高15%，璐璐卡每有1000点基础生命值上限，此增益额外提高1%，上限不超过30%');
  skillText(10800222,'每2秒治疗范围内全队1次，恢复其璐璐卡生命值上限3%的生命值');
  for(const [id,grade,text] of [['107002',4,'木属性与风属性伤害增幅额外提高16%'],['101014',6,'全属性伤害增幅额外提高10%'],['108002',6,'暴击伤害增幅额外提高30%']]) {
    const row=batch.loadout.heroes.find(h=>h.id===id)?.grades.find(g=>g.grade===grade);
    if (!row?.description.includes(text)) errors.push(`${id}: 定弦${grade}增幅变化`);
  }
  for(const key of Object.keys(overrides)) {
    const id=key.split(':')[2];
    if ((elements[id]?.unresolved || id==='108002071') && !expected.has(key)) errors.push(`${key}: 新增未核对的非攻击参数`);
  }
  return errors;
}
