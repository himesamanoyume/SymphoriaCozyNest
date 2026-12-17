// node scripts/client/check-catalog.mjs <PC 导出目录> <AzurPromiliaData/CN/tables>
// 对照 X-Zero-L/AzurPromiliaData 9af959edb3。只读，不用另一版本的行补齐当前批次。
// 只核对配置，不把外显参数当执行公式，不把命中时刻、状态叠加或技能释放条件当成已实测。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readBatch, inspectBatch } from './combat-data.mjs';
import { pagesFor } from './pick-version.mjs';
import { checkSkillCosts } from './skill-costs.mjs';
import { shinyPools } from './shiny-pools.mjs';

const [pc, dir] = process.argv.slice(2);
if (!pc || !dir) throw Error('请指定客户端导出目录与国服配置表目录');
const batch = readBatch(), { manifest, errors } = inspectBatch(batch);
const builds = batch['pet-builds'], pets = batch['pet-skills'], { loadout, soulessence } = batch;
const version = manifest.client.exportVersion, files = readdirSync(pc);
const metadata = existsSync(join(dir, 'version.json')) ? join(dir, 'version.json') : join(dir, '..', 'version.json');
const reference = JSON.parse(readFileSync(metadata, 'utf8'));
if (reference.region !== 'CN' || reference.platform !== 'android' || reference.resource_versions.default_package !== builds.shinySource.resource) {
  throw Error('请使用与闪光池来源一致的国服 Android 参考批次');
}
const checks = {}, review = new Set();
const split = text => text ? text.split('|') : [];
function check(group, key, actual, expected) {
  if (!isDeepStrictEqual(actual, expected)) {
    errors.push(`${group} ${key}：${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
  } else checks[group] = (checks[group] ?? 0) + 1;
}
function index(rows, key = r => r.id) {
  const map = new Map();
  for (const row of rows) {
    const id = String(key(row));
    if (map.has(id)) throw Error(`主键重复 ${id}`);
    map.set(id, row);
  }
  return map;
}
function attrs(text) {
  const result = {};
  for (const pair of split(text)) {
    const [id, n] = pair.split('#');
    if (!id || Object.hasOwn(result, id) || !n || !Number.isFinite(Number(n))) throw Error(`属性参数异常 ${pair}`);
    result[id] = Number(n);
  }
  return result;
}
function table(name) {
  const data = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8'));
  if (data.name !== name || !data.rows?.length) throw Error(`无效配置表 ${name}`);
  return data;
}
function* lines(stem) {
  for (const page of pagesFor(files, version, stem)) {
    const records = readFileSync(join(pc, page), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    for (const line of records.slice(1)) if (line) yield line.split('\t');
  }
}
function* fields(stem) {
  for (const [id, ...cells] of lines(stem)) {
    const item = {};
    for (const cell of cells) if (cell.startsWith('get_')) {
      const at = cell.indexOf('=');
      item[cell.slice(4, at)] = cell.slice(at + 1);
    }
    if (item.id !== id) throw Error(`${stem} 行与主键不符 ${id}`);
    yield item;
  }
}

// 角色与奇波采用不同的等级模板。角色 51 级起有突破偏移，必须从 template-hero 取实际行键。
const templates = new Map();
const used = new Set([...loadout.heroes.flatMap(h => h.base.flatMap(row => Object.keys(row))), ...builds.axes.map(a => a.id)]);
for (const r of fields('template-value')) if (/^[15]/.test(r.id)) {
  if (templates.has(r.id)) throw Error(`重复属性模板 ${r.id}`);
  // 部分非战斗字段只有键（例如 39#）。只解析页面使用的属性，缺失值不能默认为 0。
  templates.set(r.id, attrs(split(r.baseAttribute).filter(pair => used.has(pair.split('#')[0])).join('|')));
}
const levels = index(fields('template-hero'), r => `${r.type}:${r.level}`);
function growth(id, key, attr) {
  const base = templates.get(id)?.[attr], scale = templates.get(String(key))?.[attr];
  if (base == null || scale == null) throw Error(`模板缺少属性 ${id}/${key}/${attr}`);
  return base * scale / (['7', '8', '231'].includes(attr) ? 1 : 10000);
}
const roster = index(table('hero').rows.filter(h => h.isUsable));
// 3292500 早于 12 月热更。新开放条目按 PC 热更目录核对，成长、技能和天赋继续逐档检查。
const hotfix = batch.meta.hotfix?.resourceVersion === '35102511';
const pcGrades = index(fields('hero-grade'), r => `${r.heroId}:${r.grade}`);
if (hotfix && !roster.has('104001')) {
  check('新增角色', '104001', pcGrades.get('104001:1')?.title, '第一步：下定决心');
  roster.set('104001', { position: 1, levelUpType: 1, favor: 1 });
  review.add('源千代：旧目录尚未开放，按热更职业、模板类型和 PC 定弦核对');
}
const grades = table('hero_grade'), gradeRows = index(grades.rows, r => `${r.heroId}:${r.grade}`);
const favor = index(table('hero_favorability_info').rows, r => `${r.heroId}:${r.favorabilityLevel}`);
check('角色目录', '可用外观', loadout.heroes.map(h => h.id).sort(), [...roster.keys()].sort());
const gifts = JSON.parse(readFileSync('src/data/gifts.json', 'utf8'));
const giftTable = table('hero_favorability_gift'), items = index(giftTable.rows);
check('礼物目录', '版本和物品', [gifts.resourceVersion, gifts.gifts.map(g => g.id).sort()], [builds.version, [...items.keys()].sort()]);
for (const gift of gifts.gifts) {
  const r = items.get(gift.id), recipients = split(r.favourHero);
  for (const id of recipients) if (!roster.has(id)) review.add(`偏好表中的 ${id} 不在可用角色目录，不自动开放`);
  check('礼物偏好', gift.id, [gift.name, gift.normalValue, gift.favourValue, [...gift.heroes].sort()],
    [giftTable.texts['zh-CN'][r.name], r.normalValue, r.favourValue, recipients.filter(id => roster.has(id)).sort()]);
}
check('好感上限', '等级和下一级经验', table('hero_favorability_exp').rows.map(r => [r.favorabilityLevel, r.favorabilityExp]),
  [1000, 2000, 3000, 4500, 6000, 7500, 9000, 10500, 12500, 16000, 0].map((n, i) => [i, n]));
for (const h of loadout.heroes) {
  const hero = roster.get(h.id);
  check('职业', h.id, h.profession, String(hero.position));
  check('角色等级数', h.id, h.base.length, 100);
  for (const [i, row] of h.base.entries()) {
    const key = levels.get(`${hero.levelUpType}:${i + 1}`).baseAttribute;
    for (const [attr, value] of Object.entries(row)) check('角色成长', `${h.id}@${i + 1}/${attr}`, value, growth(h.id, key, attr));
  }
  for (const g of h.grades) {
    const key = `${h.id}:${g.grade}`, r = gradeRows.get(key), text = grades.texts['zh-CN'];
    if (hotfix && (h.id === '104001' || ['103002:1', '107003:2', '109002:1'].includes(key))) {
      const current = pcGrades.get(key);
      const bonus = g.grade === 3 ? { 1: 50, 8: 800, 60: 800 } : g.grade === 5 ? { 1: 50, 8: 800, 29: 400 } : {};
      check('热更定弦', key, [g.name, g.description, g.attributes], [current.title, current.text.replaceAll('\\n', '\n'), bonus]);
      continue;
    }
    check('定弦', key, [g.name, g.description, g.attributes], [text[r.title], text[r.text], attrs(r.mainAttr)]);
  }
  check('好感档位', h.id, h.favorability.length, hero.favor ? 10 : 0);
  for (const [i, f] of h.favorability.entries()) {
    const key = `${h.id}:${i + 1}`;
    check('好感属性', key, [f.level, f.attributes], [i + 1, attrs(favor.get(key).levelUpAttribute)]);
  }
}
const formulas = index(table('skillsub_ele_value').rows);
const rawFormulas = index(lines('skill-element-values'), r => r[0]);
for (const [key, value] of Object.entries(batch['hero-formulas'].overrides)) for (const id of value.rows) {
  const [, owner, el, lv, duration, status, params] = rawFormulas.get(String(id));
  check('PC 角色等级公式', id, [key, value.params, value.duration, status],
    [`${owner}:${lv}:${el}`, attrs(params.replaceAll(';', '|').replaceAll('=', '#')), +duration, 'OK']);
  if (hotfix && owner === '48006101' && ['108002122','108002125','108002139','108002143','108002147','108002151'].includes(el)) {
    check('智慧之灵同档', key, value.params, batch['hero-formulas'].overrides[`48006801:${lv}:${el}`]?.params);
    continue;
  }
  const r = formulas.get(String(id));
  if (hotfix && owner === '48014108' && el === '480141037') {
    check('木棺星决冲击新归属', key, [r.skillId, r.level, r.elementId, attrs(r.valueParam), r.overrideDuration],
      [48014108, +lv, 480141031, value.params, value.duration]);
    continue;
  }
  check('角色等级公式', `${key}/${id}`, [key, value.params, value.duration],
    [`${r.skillId}:${r.level}:${r.elementId}`, attrs(r.valueParam), r.overrideDuration]);
}
const skillTable = table('skill_level'), skillLevels = index(skillTable.rows), skillTexts = skillTable.texts['zh-CN'];
const rawLevels = index(lines('skill-levels'), row => row[0]);
const costs = checkSkillCosts(batch['hero-skills'], rawLevels.values());
for (const hero of Object.values(batch['hero-skills'])) for (const skill of hero.skills) for (const row of skill.levels) {
  const key = `${skill.id}_${row.level}`, ref = skillLevels.get(key), src = rawLevels.get(key);
  const expected = ref.value.split('|');
  if (hotfix && skill.id === '10900121') expected.splice(1, 1); // 追击改读星鸣
  if (hotfix && skill.id === '10900201') expected.splice(4, 0, `${90 + row.level * 10}%`);
  if (hotfix && skill.id === '10900213') {
    expected[0] = `${154 * (row.level + 9)}%`;
    expected[1] = `${[657,723,788,854,920,986,1051,1117,1183,1248,1314,1380][row.level - 1]}%`;
  }
  check('角色外显参数', key, [src[1], src[2], +src[3], src.slice(7).join('|')], [String(ref.skillId), String(ref.subSkillId), ref.level, expected.join('|')]);
}
const attrTypes = index(table('battle_info').rows, r => r.attrVal);
for (const [id, name] of [['115', 'CD_SKILL'], ['118', 'CD_SKILL_3']]) {
  const attr = attrTypes.get(id);
  check('冷却属性', id, [attr.attrID, attr.isRatio], [name, 1]);
}
check('冷却下限配置', 'SKILL_MIN_CD_PER', table('game').rows.find(r => r.title === 'SKILL_MIN_CD_PER')?.value, '2500|2500|2500');
errors.push(...costs.errors);
console.log('技能费用', costs.counts, '星携参考间隔不等于客户端冷却', costs.carryDifferences.length);

const gear = index(fields('accessory')), mains = index(fields('accessoryMain'), r => `${r.groupId}:${r.mainAttrId}:${r.level}`);
// 未上架的占位组（如 1310011）会重复，只索引计算器可选装备；正式条目重复仍须拒绝。
const equipmentIds = new Set(loadout.equipment.map(e => e.id));
const enhancements = index([...fields('accessory-level')].filter(r => equipmentIds.has(r.accessoryId)), r => `${r.accessoryId}:${r.level}`);
const quality = [...fields('accessoryQuality')].map(r => ({ grade: +r.id, name: r.name, increase: r.value / 10000, multiplier: 1 + r.value / 10000 }));
const slots = new Map();
for (const r of fields('accessory-entry')) {
  if (!slots.has(r.groupId)) slots.set(r.groupId, []);
  slots.get(r.groupId).push({ id: r.skillId, level: +r.skillLv, star: +r.star });
}
const sets = index(table('accessory_set').rows), fixed = index(table('skillsub_attrup').rows);
const seenSets = new Set();
for (const item of loadout.equipment) {
  const { id } = item, r = gear.get(id);
  check('装备', id, [item.name, item.slot, item.rarityLabel, item.set?.id ?? '0', item.quality, item.professionName],
    [r.name, +r.type, `${+r.rarity + 1}星`, r.setId, quality, r.position === '0' ? '全职业通用' : r.position]);
  const expected = slots.get(r.subAttr).sort((a, b) => a.star - b.star);
  check('星级词条', id, [item.maxStar, item.entries], [expected.at(-1).star, expected]);
  for (let lv = 0; lv <= item.maxLevel; lv++) check('装备等级', `${id}@${lv}`, enhancements.get(`${id}:${lv}`)?.slot, String(item.slot));
  if (enhancements.has(`${id}:${item.maxLevel + 1}`)) errors.push(`未收录强化等级 ${id}`);
  for (const stat of item.main) for (const { level, value } of stat.levels) {
    const group = stat.id.startsWith('element-') ? r.elementAttr : r.mainAttr;
    const source = mains.get(`${group}:${stat.id.replace('element-', '')}:${level}`);
    check('主属性', `${id}/${stat.id}@${level}`, [`[${stat.battleInfo}]`, value], [source?.battleInfo, Number(source?.value)]);
  }
  if (!item.set || seenSets.has(item.set.id)) continue;
  seenSets.add(item.set.id);
  check('套装归属', item.set.id, item.set.effects.map(e => `${e.pieces}#${e.id}`), split(sets.get(item.set.id).skill));
  for (const e of item.set.effects) {
    if (e.pieces === 2) check('两件套', e.id, e.attributes, attrs(fixed.get(e.id)?.attributeList));
    const desc = skillLevels.get(`${e.id}_1`)?.skillDescribe;
    const text = skillTexts[desc];
    if (text) check('套装正文', e.id, clean(e.description), clean(text));
    else if (e.pieces === 4) {
      // 名称是内部历史文案，实际效果锁定到同档正式正文，数值和时长变化均需重审。
      const expected = {
        19998207: '携带者入场时，自身攻击力提高12%，持续30秒。携带者命中架势被破坏的敌方时，自身攻击力提高8%，持续15秒。',
        19998209: '携带者施放星鸣技后，全队全属性伤害提高25%，持续30秒。',
        19998211: '携带者施放星决技后，全队超限伤害提高20%，持续30秒。',
      };
      check('套装正式正文回退', e.id, clean(e.description), expected[e.id]);
      review.add(`四件套 ${e.id} 采用已核对的正式效果描述，不取内部技能名`);
    }
  }
}
const entry = table('skill_entry'), entries = index(entry.rows, r => `${r.skillEntryId}:${r.skillLv}`), text = entry.texts['zh-CN'];
function clean(s) { return s.replace(/<[^>]+>|\s+/g, ''); }
for (const e of loadout.entries) {
  const key = `${e.id}:${e.level}`, row = entries.get(key);
  const params = split(row.skillParam).map(id => text[id]);
  const description = text[row.skillDesc].replace(/\{(\d+)\}/g, (_, i) => /^0\.\d+$/.test(params[i])
    ? `${Number((Number(params[i]) * 100).toFixed(4))}%` : params[i]);
  check('词条正文和属性', key, [e.name, e.conditional, e.attributes, clean(e.description)],
    [text[row.skillName], !!row.skillId, attrs(row.mainAttr), clean(description)]);
}
const soulLevels = index(fields('soulessence-value'));
for (const [id, soul] of Object.entries(soulessence.items)) for (let lv = 1; lv <= soul.maxLevel; lv++) {
  const key = id + String(lv).padStart(3, '0'), row = soulLevels.get(key);
  const values = Object.fromEntries(Object.entries(soul.base).map(([k, values]) => [k, values[lv - 1]]));
  values[soul.substat.id] = soul.substat.values[lv - 1];
  check('灵子主副属性', key, values, attrs(row.baseAttribute));
}

const { bond } = batch;
const bonding = table('pet_favorability');
check('牵绊双向加成', '逐级独立档位', bond.levels, bonding.rows.map(r => ({ level: r.level, bp: r.levelEffect, hero: attrs(r.levelEffectHero) })));
for (const r of bonding.rows) check('牵绊比例说明', r.level, bonding.texts['zh-CN'][r.desc], `继承携带者 ${r.levelEffect / 100}% 属性`);
const inheritance = table('pet_attributeinheritance').rows.map(r => [r.attrVal, r.petAttrVal, r.adjustment]);
const targets = [1, 3, 5].flatMap(id => [[id, id + 2000, 0], [id + 2000, id + 2000, 0]]);
check('牵绊属性映射', 'Android', inheritance, targets);
check('牵绊属性映射', 'PC', [...fields('pet-attr-inherit')].map(r => [+r.attrVal, +r.petAttrVal, +r.adjustment]), targets);
check('独立常量', '非逐级牵绊比例', table('game').rows.find(r => r.title === 'PET_ATTRIBUTEINHERITANCE_RATIO')?.value, '3000');
const species = index(table('pet').rows), talents = index(table('pet_talent_upgrade').rows, r => `${r.attrId}:${r.level}`);
const pulses = index(table('pet_starsoul').rows.filter(r => r.type === 3), r => r.templateId);
const shiny = shinyPools(builds, pets, table), skills = new Map();
if (hotfix && !species.has('500639')) {
  review.add('薄金鬼：旧目录无此物种，按热更详情和 PC 成长模板核对，未确认闪光池');
  species.set('500639', { propertyId: 500639, element: '9|1', petStage: 3, attrRecommend: '1', starsoulId: 3000,
    dnaRecommend: '533022|533023|533024|533043|533044|533045|533010|533011|533012|533034|533035|533036|533082|533083|533084|533085|533086|533087',
    fPropertyskillList: '101#5101316', signatureSkillList: '1#50063901', skillList: '1#509003|2#509019', breakSkillList: '601#50063904' });
}
for (const [id, profile] of Object.entries(builds.pets)) {
  const row = species.get(id), skill = pets[id];
  const elements = split(row.element).map(e => '无火风地木冰水雷光暗'[e]).join('、');
  check('奇波身份和因子', id, [skill.element, profile.stage, profile.recommended, profile.suggested, profile.shiny, profile.traits.map(t => t.id).sort()],
    [elements, ['', '幼年期', '成长期', '成熟期', '超限体'][row.petStage], split(row.attrRecommend), split(row.dnaRecommend), shiny[id], split(row.fPropertyskillList).map(s => s.split('#')[1]).sort()]);
  check('奇波技能归属', id, skill.skills.map(s => `${s.category}:${s.slot}:${s.id}`).sort(),
    [['特技', row.signatureSkillList], ['技能', row.skillList], ['合击', row.breakSkillList]].flatMap(([kind, list]) => split(list).map(s => [kind, ...s.split('#').slice(0, 2)].join(':'))).sort());
  for (const s of skill.skills) for (const [i, desc] of s.descriptions[0].entries()) skills.set(`${s.id}_${i + 1}`, { desc, kind: s.category });
  // 以同 ID 模板计算；柯瑞夏另有 propertyId=500360，不能据此把其他物种的属性覆盖进来。
  if (String(row.propertyId) !== id) {
    check('异号模板', id, [id, row.propertyId], ['500537', 500360]);
    review.add(`${id} 忽略异号 propertyId=${row.propertyId}，按本物种模板逐级核对六维`);
  }
  check('六维档位', id, [profile.maxLevel, profile.axes.map(a => a.id).sort()], [100, ['1', '3', '5', '7', '229', '230'].sort()]);
  for (const a of profile.axes) {
    if (a.levels.length !== 100 || a.potentials.length !== 9) errors.push(`${id}/${a.id} 等级或潜能缺档`);
    for (const [i, value] of a.levels.entries()) check('奇波六维', `${id}/${a.id}@${i + 1}`, value, growth(id, 5001001 + i, a.id));
    for (const [rank, value] of a.potentials) check('潜能', `${id}/${a.id}@${rank}`, value, talents.get(`${a.id}:${rank}`)?.InterA);
  }
  const pulse = attrs(pulses.get(String(row.starsoulId)).attrSumParam);
  for (const k of ['7', '231']) if (pulse[k]) pulse[k] /= 100;
  check('源脉满级', id, profile.pulse, pulse);
}
// 只豁免已核实的四处跨版本差异，值、来源或档位再次改变时仍失败。
const displayExceptions = new Map([['508052_4', ['94.4%', '94.04%|0%|0%|%|%|%|%']], ['509003_3', ['59%', '2026/10/27 0:00:00']]]);
for (const [key, { kind, desc }] of skills) {
  const r = skillLevels.get(key), [, skill, sub, level, cd, energy, , ...values] = rawLevels.get(key);
  check('奇波技能等级', key, [+skill, +sub, +level, +cd, +energy], [r.skillId, r.subSkillId, r.level, r.coolDown, r.spCost]);
  const exception = displayExceptions.get(key);
  if (exception && kind === '技能' && desc.includes(values[0]) && values.join('|') === `${exception[0]}|0%|0%|%|%|%|%` && r.value === exception[1]) {
    review.add(`${key} 普通技能 PC ${values[0]} 与 Wiki 一致，Android 外显 ${r.value}，非轴首特技`);
  } else check('奇波技能外显参数', key, values.join('|'), r.value);
}
const elementExceptions = new Map([['102028', ['508026:3:50802602', 900, 890]], ['105425', ['50037001:2:500370000', 10000, 1000]]]);
const outstanding = new Set([...formulas].filter(([, r]) => skills.has(`${r.skillId}_${r.level}`)).map(([id]) => id));
for (const [id, skill, el, lv, duration, state, values] of lines('skill-element-values')) {
  if (!skills.has(`${skill}_${lv}`)) continue;
  const r = formulas.get(id), key = `${skill}:${lv}:${el}`;
  if (!r || !outstanding.delete(id) || state !== 'OK') throw Error(`奇波来源行异常 ${key}/${id}`);
  const params = attrs(values.replaceAll(';', '|').replaceAll('=', '#')), ref = attrs(r.valueParam);
  if (isDeepStrictEqual([key, params[1], ref[1]], elementExceptions.get(id))) {
    review.add(`${key} 等级参数 1：PC ${params[1]}，Android ${ref[1]}，不属于最高档特技`);
    delete params[1];
    delete ref[1];
  }
  check('奇波元素参数', id, [key, +duration, params], [`${r.skillId}:${r.level}:${r.elementId}`, r.overrideDuration, ref]);
}
if (outstanding.size) errors.push(`未覆盖的奇波来源行 ${[...outstanding].join(',')}`);
const dna = table('pet_dna'), factors = index(dna.rows);
for (const f of builds.factors) {
  const r = factors.get(f.id), attr = fixed.get(f.id);
  check('因子', f.id, [f.name, f.rarity, f.talentDnaType, f.gradeScore, f.static, f.attributes],
    [dna.texts['zh-CN'][r.name], r.rarity, r.talentDnaType, r.gradeScore, !!attr, attrs(attr?.attributeList)]);
}
const pools = table('pet_dnapool').rows;
for (const [key, ids] of Object.entries(builds.pools)) check('因子池', key, [...ids].sort(),
  pools.filter(r => r.weight > 0 && String(r.dnaGroup) === key).map(r => String(r.dna)).sort());
console.log(`PC ${manifest.client.gameVersion} / ${version} · Wiki ${builds.version} · 国服独立参考 ${builds.shinySource.resource}`, checks);
console.log('静态取值与已隔离的跨版本差异（不覆盖运行数据）', [...review]);
console.log(`确定性差异 ${errors.length}`);
if (errors.length) { console.error(errors.slice(0, 12)); process.exitCode = 1; }
