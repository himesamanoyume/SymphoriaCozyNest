import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { attributeList } from './build-growth.mjs';

export const splitList = value => value ? value.split('|') : [];
export const cleanText = text => text.replace(/<[^>]+>/g, '').replace(/\r/g, '').replace(/[ \t]+(?=\n|[。，])/g, '').trim();
export function cnTables(folder, levelIndex) {
  const json = file => JSON.parse(readFileSync(join(folder, file), 'utf8'));
  const info = json('version.json');
  if (info.region !== 'CN' || info.platform !== 'android' || info.resource_versions.default_package !== '35614636') throw Error('需要已核验的国服 35614636 配置');
  const cache = new Map();
  function table(name) {
    if (!cache.has(name)) {
      const t = json(`tables/${name}.json`);
      if (t.name !== name || !t.rows?.length) throw Error(`表名或行数异常 ${name}`);
      cache.set(name, t);
    }
    return cache.get(name);
  }
  const levels = table('skill_level');
  const index = new Map(levels.rows.map(row => [row.id, row]));
  const text = levels.texts['zh-CN'];
  function description(id, level, detail = false) {
    const key = `${id}_${level}`, row = index.get(key), pc = levelIndex.get(key);
    if (!row || !pc || String(row.skillId) !== pc[1] || String(row.subSkillId) !== pc[2] || row.level !== +pc[3]
      || row.coolDown !== +pc[4] || row.spCost !== +pc[5] || row.value !== pc.slice(7).join('|')) throw Error(`双端技能参数不符 ${key}`);
    const source = (detail && text[row.skillDescribeDetail]) || text[row.skillDescribe];
    if (!source && !String(id).endsWith('62')) throw Error(`无技能说明 ${key}`);
    return cleanText(source ?? '').replace(/\{(\d+)\}/g, (_, i) => {
      const value = pc[7 + Number(i)];
      if (!value || value === '%') throw Error(`缺少技能占位值 ${key}/${i}`);
      return value;
    });
  }
  return { table, description, version: info.resource_versions.default_package };
}

/** 包括未上场物种和非战斗技能，主键去重后逐行核对。 */
export function checkSkillTables(cn,rows,table) {
  function compare(name,records,key,project) {
    const reference=cn.table(name).rows;
    const pending=new Map(reference.map(row=>[String(row[key]),row]));
    if (pending.size!==reference.length || records.length!==pending.size) throw Error(`${name} 双端行数或唯一键变化`);
    for (const record of records) {
      const id=record[0]??record[`get_${key}`],ref=pending.get(id);
      if (!ref || !project(record,ref)) throw Error(`${name} 双端技能参数不符 ${id}`);
      pending.delete(id);
    }
    return records.length;
  }
  const abyssText=cn.table('abbys_buff').texts['zh-CN'];
  // 同页的极限反击、格挡与招架使用独立动作槽，不能继承星携技的冷却。
  const heroes=new Map(cn.table('hero').rows.filter(h=>h.isUsable===1).map(h=>[String(h.id),h]));
  const counters=new Map();
  for (const hero of table('hero').filter(h=>h.get_isUsable==='1')) {
    const ref=heroes.get(hero.get_id);
    const slots=new Map(splitList(ref?.skillList).map(s=>s.split('#')));
    for (const slot of ['207','209']) {
      const id=slots.get(slot);
      if (!id || !hero.get_skillList.slice(1,-1).split(',').includes(`${slot}=${id}`)) throw Error(`反击槽位不符 ${hero.get_id}/${slot}`);
      counters.set(id,slot);
    }
  }
  const counterCount=counters.size;
  const spirit=new Map([[31096304,[0,0]],[31096301,[4000,0]],[31096302,[4000,0]],[31096303,[4000,6000]]]);
  const parents=new Map(cn.table('skill').rows.map(r=>[r.id,r.parentSkill]));
  for (const id of spirit.keys()) if (parents.get(id)!==10800213) throw Error(`勇气之灵父技能变化 ${id}`);
  if(counterCount!==48) throw Error(`反击槽位数量变化 ${counterCount}`);
  const fields=row=>Object.fromEntries(row.slice(1).map(cell=>[cell.split('=')[0],cell.slice(cell.indexOf('=')+1)]));
  compare('abbys_buff',rows('abbysBuff'),'id',(r,t)=>{
    const f=fields(r);
    return ['buffid','monsterbuffid'].every(k=>f[`get_${k}`]===String(t[k])) &&
      ['name','simpleDesc1','simpleDesc2'].every(k=>f[`get_${k}`]===abyssText[t[k]]);
  });
  compare('abbys_buff_group',rows('abbysBuffGroup'),'id',(r,t)=>fields(r).get_buffList===`[${t.buffList}]`);
  const labels=cn.table('buff_info').texts['zh-CN'];
  const buffs=compare('buff_info',rows('buffInfo'),'id',(r,t)=>{
    const f=fields(r);
    return ['id','type','stages','times','displaypriority','tipsRange','tipsCd'].every(k=>Number(f[`get_${k}`])===t[k]) &&
      ['name','desc','tips'].every(k=>f[`get_${k}`]===(labels[t[k]]??'').replaceAll('\n','\\n'));
  });
  compare('buff_displaycontent',rows('buffDisplaycontent'),'id',(r,t)=>{
    const f=fields(r);
    return ['buffName','buffDesc','buffResourse'].every(k=>f[`get_${k}`]===t[k] && f[`get_${k}VStr`]===t[k]);
  });
  const globals=new Map(cn.table('game').rows.map(r=>[r.title,r]));
  const pcGlobals=table('game');
  for (const f of pcGlobals) {
    const ref=globals.get(f.get_title);
    if (!ref || ref.type!==f.get_type || ref.value!==f.get_value) throw Error(`全局参数不符 ${f.get_title}`);
    globals.delete(f.get_title);
  }
  const checks={
    globals:pcGlobals.length,
    templates:compare('template_value',table('template-value'),'id',(r,t)=>r.get_baseAttribute===t.baseAttribute),
    defaults:compare('battle_info_default',table('battleInfoDefault'),'id',(r,t)=>r.get_attrDefault===String(t.attrDefault)),
    trees:compare('battle_behaviortree',table('battleBehaviortree'),'id',(r,t)=>r.get_behaviorTree===`[${t.behaviorTree}]`),
    items:compare('battlefield_item',table('battlefieldItem'),'id',(r,t)=>r.get_path===`[${t.path}]`),
    buffs,
    levels:compare('skill_level',rows('skill-levels'),'id',(r,t)=>r[1]===String(t.skillId) && r[2]===String(t.subSkillId)
      && +r[3]===t.level && +r[4]===t.coolDown && +r[5]===t.spCost && r.slice(7).join('|')===t.value),
    elements:compare('skillsub_ele_value',rows('skill-element-values'),'id',(r,t)=>r[1]===String(t.skillId) && r[2]===String(t.elementId)
      && +r[3]===t.level && +r[4]===t.overrideDuration && r[5]==='OK' && r[6]===t.valueParam.replaceAll('#','=').replaceAll('|',';')),
    logic:compare('skillsub_logic',table('skillsubLogic'),'skillId',(r,t)=>{
      const move=spirit.get(t.skillId);
      if (move) {
        const expected={coolDown:move[0],coolDownDefault:move[1],castPriority:1,castPriorityWeight:100,
          rndCoolDownMax:0,rndCoolDownDefaultMax:0,spCost:0,selfCD:0,publicCD:0,GCD:0,aiToken:4,aiTokenResetCD:3000};
        for(const [k,v] of Object.entries(expected)) if (t[k]!==v || r[k==='GCD'?'get_gCD':`get_${k}`]!==String(v))
          throw Error(`勇气之灵动作变化 ${t.skillId}/${k}`);
        spirit.delete(t.skillId);
      }
      const slot=counters.get(r.get_skillId);
      if (slot) {
        if (!(slot==='207'? t.skillTag==='11' : ['18','19'].includes(t.skillTag)) || r.get_skillTag!==`[${t.skillTag}]` ||
            !['coolDown','spCost','selfCDGroup','selfCD','publicCDGroup','publicCD','GCD'].every(k=>
              t[k]===0 && r[k==='GCD'?'get_gCD':`get_${k}`]==='0')) throw Error(`反击费用或冷却组变化 ${r.get_skillId}`);
        counters.delete(r.get_skillId);
      }
      return ['coolDown','coolDownCount','coolDownCountDefault','kiBoSpMax','kiBoInitialSp','spCost'].every(k=>r[`get_${k}`]===String(t[k]));
    }),
    counters:counterCount,
    formulas:compare('element_formula',table('elementFormula'),'id',(r,t)=>r.get_functionOutput===t.functionOutput),
  };
  if (counters.size) throw Error(`缺少反击动作配置 ${[...counters.keys()]}`);
  if (spirit.size) throw Error(`缺少勇气之灵动作配置 ${[...spirit.keys()]}`);
  return checks;
}

export function giftCatalog(cn,profiles) {
  const table=cn.table('hero_favorability_gift'),partners={},seen=new Set();
  const gifts=table.rows.map(row=>{
    const id=String(row.id),name=table.texts['zh-CN'][row.name],heroes=splitList(row.favourHero);
    const {normalValue,favourValue}=row;
    if (!name || seen.has(id) || new Set(heroes).size!==heroes.length || !heroes.length || !Number.isInteger(normalValue)
        || normalValue<=0 || favourValue!==normalValue*1.5) throw Error(`礼物配置重复或数值冲突 ${id}`);
    seen.add(id);
    for (const hero of heroes) {
      if (!profiles[hero]) throw Error(`未收录的礼物对象 ${hero}`);
      partners[hero]=profiles[hero];
    }
    return {id,name,normalValue,favourValue,image:`/data/media/gifts/${id}.webp`,heroes:heroes.sort()};
  }).sort((a,b)=>a.id.localeCompare(b.id));
  return {resourceVersion:cn.version,partners,gifts};
}

export function growthAt(base, growth, id) {
  return base[id] * growth[id] / (['7','8','231'].includes(id) ? 1 : 10000);
}

export function buildHeroes(cn, heroes, growth, gear, heroGrades, heroCosts, skillNames) {
  const fav = cn.table('hero_favorability_info').rows;
  const roles = cn.table('profession');
  const names = new Map(roles.rows.map(r => [String(r.id), roles.texts['zh-CN'][r.name]]));
  const roster = new Map(cn.table('hero').rows.map(r => [String(r.id), r]));
  const skills = {}, kinds = ['普攻','星鸣技','星决技','星携技','天赋技','天赋技'];
  const list = heroes.map(h => {
    const id = h.get_id, name = h.get_name, profession = h.get_position, ref = roster.get(id);
    if (!ref || String(ref.position) !== profession || ref.skillSystem !== h.get_skillSystem.slice(1,-1) ||
      String(ref.levelUpType) !== h.get_levelUpType || String(ref.propertyId) !== h.get_propertyId) throw Error(`角色关联变化 ${id}`);
    const { type, attributes } = growth.heroBase[id];
    const base = growth.heroLevels[type].map(row => Object.fromEntries(Object.keys(attributes).map(key => [key, growthAt(attributes, row, key)])));
    const favorability = fav.filter(r => String(r.heroId) === id).map(r => ({ level: r.favorabilityLevel, attributes: attributeList(r.levelUpAttribute) })).sort((a,b) => a.level - b.level);
    if (favorability.length !== (Number(h.get_favor) ? 10 : 0) || favorability.some((r,i) => r.level !== i + 1)) throw Error(`好感档位不完整 ${id}`);
    const category = names.get(profession);
    const elements = [h.get_element, ...(h.get_subElement === '0' ? [] : [h.get_subElement])].map(el => '无火风地木冰水雷光暗'[el]);
    const avatar = `/data/media/heroes/${id}.webp`;
    skills[id] = { name, category, tags: [`${Number(h.get_rarity) + 1}星`, category, ...elements], avatar, image: avatar,
      skills: splitList(ref.skillSystem).map((sid, index) => {
        const cost = heroCosts[sid], title = skillNames.get(sid), icon = `/data/media/skills/${sid}.png`;
        if (!cost || !title || !kinds[index]) throw Error(`角色技能缺失 ${sid}`);
        const levels = Array.from({ length: index < 4 ? 12 : 1 }, (_, i) => ({ level: i + 1,
          description: cn.description(sid, i + 1), cooldownSeconds: cost.cooldownMs / 1000, energyCost: cost.energyCost }));
        return { id: sid, title, kind: kinds[index], icon: existsSync(new URL(`../../public${icon}`,import.meta.url)) ? icon : null, body: levels[0].description, levels };
      }) };
    return { id, name, profession, base, favorability, grades: Object.values(heroGrades[id]), recommendations: [] };
  });
  const sets = {};
  for (const [id, set] of Object.entries(gear.sets)) {
    const pair = cn.description(set.pair, 1), full = cn.description(set.full, 1);
    const [[key, value]] = Object.entries(set.attributes);
    const ratio = growth.attributes.find(a => a.id === key).ratio;
    if (!pair.includes(ratio ? `${value / 100}%` : `${value}点`)) throw Error(`两件套静态属性与正式正文不符 ${id}`);
    set.description = pair;
    set.fullDescription = full;
    gear.effects[`${set.full}:4`] = [...full.matchAll(/([\d.]+)(%|点)/g)].map(([, n, unit]) => unit === '%' ? Math.round(Number(n)*100) : Number(n));
    if (!gear.effects[`${set.full}:4`].length) throw Error(`四件套效果缺失 ${id}`);
    sets[id] = { id, name: set.name, effects: [
      { pieces: 2, id: set.pair, name: set.name, description: pair, attributes: set.attributes, conditional: false },
      { pieces: 4, id: set.full, name: set.name, description: full, attributes: {}, conditional: true },
    ] };
  }
  const equipment = Object.entries(gear.items).map(([id, item]) => {
    const { setId, main: curves, ...profile } = item;
    const main = curves.map(({ values, ...stat }) => ({ ...stat, levels: values.map((value, level) => ({ level, value })) }));
    const icon = `/data/media/equipment/${id}.webp`;
    return { ...profile, id, main, set: sets[setId] ?? null, quality: gear.quality, attributeNames: main.map(m => m.name),
      professionName: '全职业通用', professionMatch: null, image: icon, icon };
  });
  return { skills, loadout: { attributes: growth.attributes, heroes: list, equipment, entries: gear.entries } };
}
