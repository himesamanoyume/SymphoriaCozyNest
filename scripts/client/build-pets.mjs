import { attributeList } from './build-growth.mjs';
import { growthAt, splitList } from './cn-tables.mjs';
import { shinyPools } from './shiny-pools.mjs';
import { isDeepStrictEqual } from 'node:util';

const byId = rows => new Map(rows.map(r => [String(r.id), r]));
const labels = (table, field, key = 'id') => new Map(table.rows.map(r => [String(r[key]), table.texts['zh-CN'][r[field]]]));
const list = text => `[${splitList(text).map(s => `[${s.replaceAll('#','|')}]`).join('|')}]`;

function markRules(skill) {
  const marks = [];
  for (const [i, sentence] of skill.descriptions[0].entries()) {
    for (const [, action, n, element] of sentence.matchAll(/(获得|添加|消耗)(\d+)枚([火风地木冰水雷光暗])印记/g)) {
      const found = marks.find(m => m.sentence === sentence && m.action === action && m.element === element);
      if (found) found.levels.push(i + 1);
      else marks.push({ action, element, count: Number(n), skillId: skill.id, sentence, levels: [i + 1] });
    }
  }
  return marks;
}

export function pulseBonuses(nodes) {
  const sums = {}, seen = new Set();
  for (const node of nodes) {
    if (seen.has(node.id)) throw Error(`源脉节点重复 ${node.id}`);
    seen.add(node.id);
    for (const [id,n] of Object.entries(attributeList(node.attrParam))) sums[id] = (sums[id] ?? 0) + n;
    if (!isDeepStrictEqual(sums,attributeList(node.attrSumParam))) throw Error(`源脉累计差异 ${node.id}`);
  }
  for (const id of ['7','231']) if (id in sums) sums[id] /= 100;
  return sums;
}

export function buildPets(cn, table, pets, growth, logic, version) {
  const t = cn.table, dna = byId(t('pet_dna').rows), types = labels(t('pet_dna_type'), 'name');
  const attrs = new Map(table('skillsubAttrup').map(r => [r.get_id, r.get_attributeList]));
  const refAttrs = byId(t('skillsub_attrup').rows);
  const factors = table('petDna').map(r => {
    const id = r.get_id, ref = dna.get(id), name = r.get_name;
    if (!ref || t('pet_dna').texts['zh-CN'][ref.name] !== name || ref.rarity !== +r.get_rarity || ref.talentDnaType !== +r.get_talentDnaType
      || refAttrs.get(id)?.attributeList !== attrs.get(id)) throw Error(`因子参数不一致 ${id}`);
    // 保留简述。533824 两项增幅与等级覆盖一致，但触发概率与独立条件冲突，另见 randomChecks。
    const attributes = attributeList(attrs.get(id));
    return { id, name, description: cn.description(id, 1), rarity: ref.rarity, talentDnaType: ref.talentDnaType,
      type: types.get(String(ref.type)), static: Object.keys(attributes).length > 0, unresolved: false, attributes };
  });
  const index = byId(factors), pools = {};
  if (!index.size || index.size!==factors.length || dna.size!==t('pet_dna').rows.length || dna.size !== index.size) throw Error('因子目录不完整或重号');
  for (const r of t('pet_dnapool').rows) if (r.weight > 0) {
    if (!index.has(String(r.dna))) throw Error(`因子池缺失 ${r.dna}`);
    const pool = pools[r.dnaGroup] ??= [];
    if (!pool.includes(String(r.dna))) pool.push(String(r.dna));
  }
  const axes = [...t('pet_learningenum').rows].sort((a,b) => a.order - b.order)
    .map(r => ({ id: String(r.attributeEnum), name: t('pet_learningenum').texts['zh-CN'][r.name] }));
  const dimensions = axes.map(({ id }) => {
    const potentials = t('pet_talent_upgrade').rows.filter(r => r.attrId === +id).sort((a,b) => a.level - b.level).map(r => [r.level, r.InterA]);
    if (potentials.length !== 9 || potentials.some(([rank,n],i) => rank !== i+1 || !Number.isFinite(n))) throw Error(`潜能不完整 ${id}`);
    return { id, potentials };
  });
  const pulses = new Map(t('pet_starsoul').rows.filter(r => r.type === 3).map(r => {
    const values = pulseBonuses(t('pet_starsoul').rows.filter(n => n.templateId === r.templateId).sort((a,b) => a.id-b.id));
    return [r.templateId, values];
  }));
  const roles = labels(t('battle_tag'), 'title'), races = labels(t('pet_race'), 'raceType', 'ID');
  const names = labels(t('skill'), 'name'), roster = byId(t('pet').rows), skills = {};
  const builds = { version, axes, factors, pools, pets: {}, attributes: growth.attributes.map(({ id, baseId, groupType, ratio }) =>
    ({ id, ...(baseId ? { groupBaseId: baseId, groupType } : {}), isRatio: ratio })) };
  function skill(category, entry) {
    const [slot, id] = entry.split('#'), title = names.get(id), cooldown = Number(logic.get(id)?.get_coolDown) / 1000;
    if (!title || !Number.isFinite(cooldown)) throw Error(`缺少奇波技能 ${id}`);
    return { id, title, category, slot: Number(slot), cooldown, descriptions: [Array.from({length:5}, (_,i) => cn.description(id,i+1,true))] };
  }
  for (const p of pets) {
    const id = p.get_id, ref = roster.get(id), name = p.get_name;
    if (!ref || t('pet').texts['zh-CN'][ref.name] !== name || ['petTalentDna','specialDna','dnaRecommend','element','attrRecommend','race'].some(k => `[${ref[k]}]` !== p[`get_${k}`])
      || ['propertyId','isSpecial','starsoulId','petStage'].some(k => String(ref[k]) !== p[`get_${k}`])
      || list(ref.skillList) !== p.get_skillList || list(ref.signatureSkillList) !== p.get_signatureSkillList || ref.breakSkillList !== `601#${p.joint}`
      || `{${ref.fPropertyskillList.replaceAll('#','=').replaceAll('|',',')}}` !== p.get_fPropertyskillList) throw Error(`奇波物种关联不一致 ${id}`);
    const innate = splitList(ref.petTalentDna), suggested = splitList(ref.dnaRecommend), pulse = pulses.get(ref.starsoulId);
    if (!pulse || [...innate,...suggested].some(k => !index.has(k))) throw Error(`源脉或因子缺失 ${id}`);
    const technique = skill('特技',ref.signatureSkillList);
    skills[id] = { name, element: splitList(ref.element).map(k => '无火风地木冰水雷光暗'[k]).join('/'),
      factors: innate.map(k => index.get(k)), specialFactors: [],
      skills: [technique, ...splitList(ref.skillList).map(entry => skill('技能',entry)), skill('合击',ref.breakSkillList)] };
    const traits = splitList(ref.fPropertyskillList).map(entry => {
      const key = entry.split('#')[1];
      return { id: key, title: names.get(key), body: cn.description(key,1,true) };
    });
    builds.pets[id] = { role: roles.get(ref.battleTag), alternate: Boolean(ref.petSpecial), race: splitList(ref.race).map(k => races.get(k)).join('/'),
      stage: ['幼年期','成长期','成熟期','超限体'][ref.petStage - 1], stageId: ref.petStage,
      size: null, maxLevel: growth.petLevels.length, recommended: splitList(ref.attrRecommend),
      axes: dimensions.map(({ id: key, potentials }) => ({ id: key, potentials, levels: growth.petLevels.map(row => growthAt(growth.petBase[id],row,key)) })),
      pulse, innate, suggested, traits, marks: markRules(technique), unresolved: [],
      drops: t('pet_dnadrop').rows.filter(r => r.petId === ref.id && r.weight > 0).map(r => ({ rarity: r.rarity, mode: r.mod, poolId: String(r.dnaPoolId), weight: r.weight })) };
  }
  for (const [id, shiny] of Object.entries(shinyPools(builds, skills, t))) {
    builds.pets[id].shiny = shiny;
    skills[id].specialFactors = shiny.map(k => index.get(k));
  }
  return { 'pet-builds': builds, 'pet-skills': skills };
}
