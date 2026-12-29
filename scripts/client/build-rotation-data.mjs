// 从同一批只读导出生成两页共用的战斗参数与排轴模拟数据。
// 用法：node scripts/client/build-rotation-data.mjs <导出目录> [输出文件]
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pagesFor } from './pick-version.mjs';
import { combatSource } from './combat-source.mjs';
import { verifyExportRows, verifyRoster } from './roster.mjs';
import { buildSoulessence } from './build-soulessence.mjs';
import { buildEquipment } from './build-equipment.mjs';
import { buildGrowth, combatLimits } from './build-growth.mjs';
import { buildPets } from './build-pets.mjs';
import { bindPetHits, compilePetPrograms } from './pet-programs.mjs';
import { passiveRecovery } from './pet-restoration.mjs';
import { buildEnemies, defenseReference } from './build-enemies.mjs';
import { buildHeroes, cnTables, checkSkillTables, giftCatalog } from './cn-tables.mjs';
import { checkClientEffects, compileEffectValues } from './effect-values.mjs';
import { compilePrecision } from './precision-rules.mjs';
import { summonBehavior } from './attack-timing.mjs';

const dir = process.argv[2];
if (!dir) throw Error('缺少客户端导出目录');
const outFile = process.argv[3] ?? 'public/data/rotation.json';
const {version}=combatSource;
const files = readdirSync(dir);
const report = readFileSync(join(dir, `export-${version}.txt`), 'utf8').replace(/\r/g, '');
if (!report.startsWith(`SYM DATA EXPORT ${version}\nSCOPE all\nSTATUS COMPLETE\n`)) throw Error('需要完整的全量导出');
function pages(stem) {
  const pages = pagesFor(files, version, stem);
  const summary = report.split('\n').find(line => line.startsWith(`TABLE ${stem} `));
  if (!summary?.startsWith(`TABLE ${stem} ${stem === 'game' ? 'FILTERED' : 'COMPLETE'} `) || !summary.endsWith(`pages=${pages.length} errors=0`)) {
    throw Error(`${stem} 分片与完整导出清单不一致`);
  }
  return pages;
}
const rows = stem => {
  const records=pages(stem).flatMap(file=>readFileSync(join(dir,file),'utf8').replace(/\r/g,'').trimEnd().split('\n').slice(1).map(line=>line.split('\t')));
  verifyExportRows(stem,report.split('\n').find(line=>line.startsWith(`TABLE ${stem} `)),records);
  return records;
};
const hash = value => createHash('sha256').update(value).digest('hex');

// skillsubLogic 等表以 rowId + 多段 get_xxx=值 的单元格存储。
const fields = row => Object.fromEntries(row.slice(1).filter(cell => cell.includes('=')).map(cell => {
  const at = cell.indexOf('=');
  return [cell.slice(0, at), cell.slice(at + 1)];
}));

function pairs(text) {
  if (text === '[]') return {};
  if (!/^\[\[\d+\|-?\d+\](?:\|\[\d+\|-?\d+\])*\]$/.test(text)) throw Error(`无效属性配置 ${text}`);
  const entries = [...text.matchAll(/\[(\d+)\|(-?\d+)\]/g)].map(([, id, n]) => [id, Number(n)]);
  const result = Object.fromEntries(entries);
  if (Object.keys(result).length !== entries.length) throw Error(`重复属性 ${text}`);
  return result;
}
const elements = rows('elementType').map(fields);
const names = new Map(elements.map(r => [r.get_id, r.get_abbrName]));
const restraint = Object.fromEntries(elements.map(row => {
  const values = Object.entries(pairs(row.get_restraint));
  if (values.length !== 10 || values.some(([id, n]) => !names.has(id) || ![-2500, 0, 2500].includes(n))) throw Error('克制表变化');
  return [row.get_abbrName, Object.fromEntries(values.map(([id, n]) => [names.get(id), n]))];
}));

const timings = {};
let timingOk = 0;
for (const [id, state, , , , , fpsText, frameText, , , , limited] of rows('skill-timing')) {
  // 旧时间表的 limited 也包含资源引用预算。动作本身完整时由独立轨道表核对。
  if (state !== 'OK') continue;
  const fps = Number(fpsText);
  if (!Number.isInteger(fps) || fps <= 0) continue;
  const frames = frameText.split('|').filter(Boolean).map(part => part.split(':').map(Number));
  const count = Math.max(0, ...frames.map(part => part[3] || 0));
  if (!count) continue;
  // 同一播放器可能列出多个条件分支。只保留所有分支时长一致的播放器。
  const players={};
  for (const player of new Set(frames.map(f=>f[0]))) {
    const lengths=new Set(frames.filter(f=>f[0]===player).map(f=>f[3]));
    if (lengths.size===1 && [...lengths][0]>0) players[player]=[...lengths][0];
  }
  timings[id] = { fps, frames: count, seconds: Math.round(count / fps * 1000) / 1000,
    ...(Object.values(players).some(n=>n!==count) && {players}),
    ...(limited === 'true' && {metadataLimited:true}) };
  timingOk++;
}

const weakBreak = {};
const recovery = {};
const oneBreak = new Set();

// 奇波特技能量：来自 skillsubLogic 的 get_kiBoSpMax / get_kiBoInitialSp / get_spCost。
// spCost 按上限百分比换算（多数为 100，即充满一次）；回复来自元素配置 get_petRecoverSP。
const petEnergy = {};
const skillNames = new Map(rows('skill').map(row => [row[0], fields(row).get_name]));
const game = rows('game');
const globals = Object.fromEntries(game.map(row => [row[0], Number(fields(row).get_intVal)]));
const minimum = fields(game.find(row => row[0] === 'SKILL_MIN_CD_PER') ?? []).get_listVal;
// 三类技能当前相同；若以后分化，必须先确认位置对应关系。
const minCooldownBp = Number(/^\[(\d+)\|\1\|\1\]$/.exec(minimum)?.[1]);
if (!(minCooldownBp > 0 && minCooldownBp <= 10000)) throw Error(`需要核对技能冷却下限 ${minimum}`);
if (!globals.PET_BREAKSKILLLIST || !(globals.PET_BREAKSKILL_TIMER > 0)) throw Error('缺少合击槽位或计时配置');
const jointFormula = fields(rows('elementFormula').find(row => row[0] === '223') ?? []).get_functionOutput;
if (jointFormula !== 'target.WEAKNESS_POINT_MAX[0]*target.WP_BREAK_TOUGH[0]/10000*self.WP_BREAK_PERCENT[0]/10000') {
  throw Error('击破公式发生变化，请核对排轴结算');
}
const levelRows = rows('skill-levels');
const levelIndex = new Map(levelRows.map(row => [row[0], row]));
const jointCooldown = new Map();
const logic = new Map();
const elementRows = rows('skill-element-values');
const table = stem => rows(stem).map(fields);
const cn = cnTables(process.env.SYMPHORIA_CN_DIR ?? `tmp/cn-${combatSource.cn}`, levelIndex);
const heroes = table('hero').filter(h => h.get_isUsable === '1');
const grades=table('hero-grade');
const pets = rows('pet').map(fields).filter(pet => pet.get_iconographyshow === '1' && pet.get_isBattle === 'true');
for (const pet of pets) {
  const technique = /^\[\[1\|(\d+)\|1\]\]$/.exec(pet.get_signatureSkillList)?.[1];
  const joint = new RegExp(`^\\{${globals.PET_BREAKSKILLLIST}=(\\d+)\\}$`).exec(pet.get_breakSkillList)?.[1];
  if (!technique || !joint) throw Error(`缺少奇波技能 ${pet.get_id}`);
  pet.technique = technique;
  pet.joint = joint;
}
const {unlocks,counters,heroSkills:heroIds,techniques:petSpecialIds,joints:jointIds}=verifyRoster({heroes,pets,cn,grades,
  levels:levelRows,upgrades:table('pet-skill'),baseOnly:combatSource.baseOnly});
const crossChecks=checkSkillTables(cn,rows,table,counters);
const {compilePetScales,mixedTracks,...precision}=compilePrecision(dir,pages,rows,timings,elementRows,jointIds);
for (const row of rows('skillsubLogic')) {
  const f = fields(row), id = f.get_skillId;
  logic.set(id, f);
  if (jointIds.has(id)) {
    if (f.get_skillTag !== '[15]') throw Error(`合击槽位与技能标签不一致 ${id}`);
    jointCooldown.set(id, Number(f.get_coolDown));
  }
  if (!petSpecialIds.has(id)) continue;
  if (f.get_skillTag !== '[14]') throw Error(`特技槽位与技能标签不一致 ${id}`);
  const max = Number(f.get_kiBoSpMax) || 0;
  const initial = Number(f.get_kiBoInitialSp) || 0;
  const rawCost = Number(f.get_spCost) || 0;
  const cost = max > 0 && rawCost > 0 ? Math.min(max, Math.round(max * rawCost) / 100) : rawCost;
  const cooldownMs = Number(f.get_coolDown);
  if (![cooldownMs, max, initial, cost].every(n => Number.isFinite(n) && n >= 0) || !max) throw Error(`特技逻辑变化 ${id}`);
  petEnergy[id] = { max, initial, cost, cooldownMs };
}

// 按技能等级表的显示倍率筛掉同技能下的辅助元素，再用元素配置核实属性和破韧倍率。
const levelRatios = new Map(levelRows.filter(row => jointIds.has(row[1]) && row[6] === 'OK')
  .map(row => [row[0], Math.round(parseFloat(row[7]) * 100)]));
const heroCosts = {};
const carryIds = new Set();
for (const {get_skillList: slots, get_skillSystem: system} of heroes) {
  const carry = /(?:201|203)=(\d+)/.exec(slots)?.[1];
  for (const id of system.slice(1, -1).split('|')) {
    const source = logic.get(id);
    const cooldownMs = Number(source?.get_coolDown), energyCost = Number(source?.get_spCost);
    if (![cooldownMs, energyCost].every(n => Number.isFinite(n) && n >= 0)) throw Error(`技能逻辑缺失 ${id}`);
    if (id === carry) carryIds.add(id);
    const charges = Number(source.get_coolDownCount);
    // 10300221、10900221 星携没有充能槽，但默认字段为 3，不能当成三格。
    if (![0, 1, 2].includes(charges) || (charges > 0 && charges !== Number(source.get_coolDownCountDefault))) throw Error(`技能初始充能或格数变化 ${id}`);
    heroCosts[id] = { cooldownMs, energyCost, ...(charges > 1 && { charges }) };
  }
}
for (const [, id, , lv, cd, cost] of levelRows) if (heroIds.has(id)) {
  const { cooldownMs, energyCost } = heroCosts[id];
  if ((!carryIds.has(id) && cooldownMs !== Number(cd)) || energyCost !== Number(cost)) throw Error(`技能冷却或耗能变化 ${id}/${lv}`);
}
const heroGrades = {};
for (const f of grades) {
  if (!Number(f.get_grade)) continue;
  (heroGrades[f.get_heroId] ??= {})[f.get_grade] = { grade: Number(f.get_grade), name: f.get_title,
    description: f.get_text.replace(/\\n/g, '\n'), attributes: pairs(f.get_mainAttr) };
}
for(const id of petSpecialIds)if(!petEnergy[id])throw Error(`缺少特技能量 ${id}`);
const specialElements = new Map();
const jointSkills = {};
const jointElements = new Map();
const heroPrefixes = new Set([...heroIds].map(id => id.slice(0, 6)));
const childIds = new Set(rows('skill').filter(row => heroPrefixes.has(fields(row).get_parentSkill?.slice(0, 6))).map(row => row[0]));
const heroElements = new Set();
for (const [, id, el, lv, , status, params] of elementRows) {
  if (heroPrefixes.has(id.slice(0, 6)) || id.startsWith('48') || childIds.has(id)) heroElements.add(el);
  if (petSpecialIds.has(id) && status === 'OK') {
    const values = specialElements.get(el) ?? { id, ratios: [] };
    values.ratios[lv - 1] = Number(/(?:^|;)1=(\d+)(?:;|$)/.exec(params)?.[1]) / 100;
    specialElements.set(el, values);
  }
  if (!jointIds.has(id) || status !== 'OK') continue;
  const ratio = Number(/(?:^|;)1=(\d+)(?:;|$)/.exec(params)?.[1]);
  if (ratio !== levelRatios.get(`${id}_${lv}`)) continue;
  const skill = jointSkills[id] ??= { elementId: Number(el), ratios: [], cooldownMs: jointCooldown.get(id) };
  if (skill.elementId !== Number(el) || skill.ratios[lv - 1] !== undefined) throw Error(`合击倍率冲突 ${id}/${lv}`);
  skill.ratios[lv - 1] = ratio / 100;
  jointElements.set(el, skill);
}
const petRows = new Map();
const seenElements = new Set();
for (const file of pages('element-config')) {
  for (const line of readFileSync(join(dir, file), 'utf8').split(/\r?\n/).slice(1)) {
    const [, el] = line.split('\t', 2);
    const joint = jointElements.get(el);
    const special = specialElements.get(el);
    if (seenElements.has(el) || (!joint && !heroElements.has(el) && !special)) continue;
    const f = fields(line.split('\t'));
    if (f.get_isValidConfig !== 'true' || f.get_elementConfigId !== el || !f.get_elementName || f.get_elementName === '<nil>') continue;
    seenElements.add(el);
    const oneBreakFlag=f.get_useOneBreak??'';
    if(oneBreakFlag!==''&&oneBreakFlag!=='true'&&oneBreakFlag!=='false') throw Error(`invalid useOneBreak ${el}: ${oneBreakFlag}`);
    if(oneBreakFlag==='true') oneBreak.add(Number(el));
    if (joint) {
      joint.element = '无火风地木冰水雷光暗'[Number(f.get_damageElementalType)];
      const penetration=Number(f.get_armerPenetration);
      if (!Number.isInteger(penetration)||penetration < -1||penetration>10000) throw Error(`合击穿透异常 ${el}`);
      if (penetration>=0) joint.penetrationBp=penetration;
    }
    const rate = Number(f.get_weakBreakDamageRate);
    if (special && !joint && !heroElements.has(el)) {
      // 布鲁达收尾无 310 标签，三个同播放器攻击框与冲锋六击的五档合计均吻合。
      const finisher=special.id==='50018602' && el==='500186002' && precision.contacts[special.id]?.[el]?.frames.length===3;
      const slash=special.id==='50063901' && /^50063900[2378]$/.test(el) && precision.contacts[special.id]?.[el];
      // 星云连弹仅标 22/39；必须同时有十发、同播放器资源及匹配的五档伤害。
      const missile=special.id==='50022001' && el==='500220002' && precision.petEvents[special.id].bursts[0].length===11 && rate===480;
      if ((!/\b310\b/.test(f.get_types) && !finisher && !slash && !missile) || /擂台/.test(f.get_elementName) || !['1', '2'].includes(f.get_damageType)) continue;
      const formula = Number(/get_function_2=(\d+)/.exec(f.get_formulaParams)?.[1]);
      if (![2, 101].includes(formula)) continue; // 已损生命等条件公式不能折算为固定攻击倍率。
      const list = petRows.get(special.id) ?? [];
      const direct=/\bget_function_1=1\b/.test(f.get_formulaParams)&&f.get_damageType==='1';
      list.push({ el: Number(el), element: '无火风地木冰水雷光暗'[Number(f.get_damageElementalType)], rate, ratios: special.ratios,direct });
      petRows.set(special.id, list);
    }
    if (rate > 0) weakBreak[el] = rate;
    const sp = [f.get_recoverSP, f.get_petRecoverSP, f.get_recoverInterval].map(Number);
    if (sp[0] > 0 || sp[1] > 0 || (!joint && sp[2] > 0)) recovery[el] = sp;
  }
}
// 按十二档显示舍入求唯一总击数，分组和次序另用同一播放器的注入轨道核对。
const equalHitGroups = {};
for (const [skill, slot, owner, elements] of [
  ['19900112', 0, '19900112', [199001013, 199001218]],
  ['19900101', 2, '19900110', [199001151, 199001152]],
  ['10700312', 0, '10700312', [107003063, 107003113, 107003153]],
]) {
  const stats = elements.map(el => JSON.stringify([weakBreak[el], recovery[el]]));
  if (new Set(stats).size !== 1 || elements.some(el => !weakBreak[el] || !recovery[el])) throw Error(`分组破韧或回复变化 ${skill}`);
  const values = elementRows.filter(r => r[1] === owner && elements.includes(Number(r[2])) && r[5] === 'OK');
  let min = elements.length, max = Infinity;
  for (let lv = 1; lv <= 12; lv++) {
    const total = parseFloat(levelIndex.get(`${skill}_${lv}`)?.[7 + slot]);
    const ratios = elements.map(el => Number(/(?:^|;)1=(\d+)(?:;|$)/.exec(values.find(r => Number(r[2]) === el && Number(r[3]) === lv)?.[6])?.[1]));
    if (!Number.isFinite(total) || !(ratios[0] > 0) || new Set(ratios).size !== 1) throw Error(`同倍率分组变化 ${skill}/${lv}`);
    min = Math.max(min, Math.ceil((total * 100 - 50) / ratios[0]));
    max = Math.min(max, Math.floor((total * 100 + 50) / ratios[0]));
  }
  if (min !== max) throw Error(`总击数不唯一 ${skill}`);
  const contacts=elements.map(el=>precision.contacts[owner]?.[el]);
  if (!contacts.every(Boolean) || new Set(contacts.map(c=>c.player)).size!==1 ||
    contacts.reduce((n,c)=>n+c.frames.length,0)!==min) throw Error(`注入帧与等级总倍率不符 ${skill}:${slot}`);
  equalHitGroups[`${skill}:${slot}`] = { elements, hits: min };
}

// 五档共用一套击数，按 0.1% 的整数单位精确校验。多段合计仅接受唯一解；
// 同倍率变体合并为一组，削韧或回能不一致时不挂具体元素。
const tiers = [1, 2, 3, 4, 5];
function splitDamage(rows, totals) {
  if (!totals.every(n => Number.isFinite(n) && n > 0)) return;
  const target = totals.map(v => Math.round(v * 10));
  const possible = rows.filter(row => row.ratios.length === 5 && tiers.every((_, i) =>
    row.ratios[i] > 0 && row.ratios[i] <= totals[i] && Number.isInteger(row.ratios[i] * 10)));
  if (!possible.length || possible.length > 8) return;
  const matches = [];
  let budget = 20000;
  function visit(index, remaining, parts) {
    if (--budget < 0 || matches.length > 1) return;
    if (remaining.every(n => n === 0)) { matches.push(parts); return; }
    if (index >= possible.length) return;
    const row = possible[index];
    const max = Math.min(60, ...remaining.map((n, i) => Math.floor(n / (row.ratios[i] * 10))));
    for (let hits = 0; hits <= max && budget >= 0 && matches.length <= 1; hits++) {
      visit(index + 1, remaining.map((n, i) => n - hits * (row.ratios[i] * 10)), hits ? [...parts, { ...row, hits }] : parts);
    }
  }
  visit(0, target, []);
  return budget >= 0 && matches.length === 1 ? matches[0] : undefined;
}
function splitTechnique(id, element, totals) {
  const groups = new Map();
  if(id==='50063901') return; // 旧轴两个阶段，按阶段内的原生判定分解。
  for (const row of petRows.get(id) ?? []) {
    if (row.element !== element) continue;
    const key = `${row.element}:${row.ratios.join(',')}`;
    const group = groups.get(key);
    if (!group) groups.set(key, { ...row, key, unique: true });
    else if (row.rate !== group.rate || JSON.stringify(recovery[row.el]) !== JSON.stringify(recovery[group.el])) group.unique = false;
  }
  const rows = [...groups.values()];
  const exact = rows.find(r => totals.every((n,i) => r.ratios[i] === n));
  return exact ? [{ ...exact, hits: 1 }] : splitDamage(rows, totals);
}
for (const id of jointIds) {
  const skill = jointSkills[id];
  if (!skill?.element || !Number.isFinite(skill.cooldownMs) || skill.ratios.filter(Number.isFinite).length !== 5 || !weakBreak[skill.elementId]) throw Error(`合击数据不完整 ${id}`);
}

// 深渊按完整条款编译，不能把第一处百分比当作无条件全伤。
const abyssBuffs = rows('abbysBuff').map(row => {
  const f = fields(row), id = row[0], name = f.get_name ?? id;
  const desc = f.get_simpleDesc1 || f.get_simpleDesc2 || '';
  const text = desc.replace(/<[^>]+>/g, '');
  return { id, name: name.trim(), text: text.trim() };
});
const buffGroups = rows('abbysBuffGroup').map(row => {
  const f = fields(row), id = row[0], list = f.get_buffList ?? '';
  return { id, buffs: list.replace(/^\[|\]$/g, '').split('|').filter(Boolean) };
});
const abyssIds=new Set(abyssBuffs.map(b=>b.id));
for(const {id,buffs} of buffGroups)if(!buffs.length||new Set(buffs).size!==buffs.length||buffs.some(k=>!abyssIds.has(k)))throw Error(`深渊分组缺失或重复 ${id}`);

const numberList = text => String(text ?? '').replace(/^\[|\]$/g, '').trim()
  .split('|').map(Number).filter(value => Number.isFinite(value) && value > 0);

// 敌人狂暴阶段：来自敌人表的多血条权重（get_hpIndex）与敌人包固定特性（狂暴 402）。
// 血条权重按总生命比例划分；每耗尽一条血条进入下一阶段，不假设固定血量百分比。
// 导出正文里的字面 \n 是数据写法，不是界面换行，写入静态数据前清掉。
const cleanDescribe = text => String(text ?? '').replace(/\\n/g, '').trim();
const enemyProps = new Map(rows('enemyPropertyskill').map(row => {
  const f = fields(row), id = row[0];
  return [Number(id), { id, name: f.get_propertySkillName ?? '', description: cleanDescribe(f.get_propertySkillDescribe), elementId: f.get_elementId ?? '' }];
}));
const rageProp = [...enemyProps.values()].find(prop => prop.name === '狂暴') ?? {
  id: '402', name: '狂暴',
  description: '自身攻击力提高，防御力降低，同时获得「吸血」效果。「吸血」：对目标造成伤害后，恢复生命值。',
};
const fixedProps = new Map();
for (const row of rows('enemyPack')) {
  const f = fields(row), enemyId = f.get_enemyId ?? '';
  if (!enemyId) continue;
  if (!fixedProps.has(enemyId)) fixedProps.set(enemyId, new Set());
  for (const id of numberList(f.get_fixPropertySkillList)) fixedProps.get(enemyId).add(id);
}
// TDEnemy.propertyId 关联模板。219 是 Break 本身的毫秒数，220 是结束动作，
// BATTLE_WEAKBREAK_SAFETIME 也不属于这个计时。
const templates = new Map(rows('template-value').map(row => [row[0], Object.fromEntries(
  (fields(row).get_baseAttribute ?? '').split('|').map(pair => pair.split('#')),
)]));
const jointPets = {};
for (const {get_id: id, get_propertyId: property, technique: techniqueId, joint: skillId} of pets) {
  const percent = Number(templates.get(property)?.[223]);
  if (jointPets[id] || !techniqueId || !Number.isFinite(percent)) throw Error(`特技或合击归属不完整 ${id}`);
  jointPets[id] = { skillId, techniqueId, title: skillNames.get(skillId), techniqueTitle: skillNames.get(techniqueId), percent, levels: unlocks.get(id) };
}
const sceneModes=cn.table('scene_mode');
if(sceneModes.columns.map(c=>c.name).join()!=='id,dungeonTypeId,sceneTypeId,isMultiPlay,isTimeStop,skipEnterBattleStory' ||
   sceneModes.rows.find(r=>r.id===1)?.isMultiPlay!==0) throw Error('场景模式列或缺省键变化');
const multiplayer=sceneModes.rows.filter(r=>r.isMultiPlay===1).map(r=>r.id);
const growthBp=Array.from({length:10},(_,i)=>(i+1)*6000);
const expected=growthBp.map((value,i)=>`${i+1}#${value}`).join('|');
for(const pack of cn.table('enemy_pack').rows) {
  if(![0,1].includes(pack.EnableDynamicToughness)||pack.Nmax!==(pack.EnableDynamicToughness?expected:'')) throw Error(`动态架势曲线变化 ${pack.id}`);
}
const enemyPhases = {};
for (const row of rows('enemy')) {
  const id = row[0], f = fields(row);
  if (!id) continue;
  const weights = numberList(f.get_hpIndex);
  const hpBars = weights.length ? weights : [1];
  const rageStages = [];
  if (fixedProps.get(id)?.has(Number(rageProp.id))) {
    rageStages.push({ id: 'start', name: '狂暴（固定特性）', description: rageProp.description, trigger: 'start' });
  }
  if (hpBars.length > 1) {
    const total = hpBars.reduce((sum, value) => sum + value, 0);
    for (let barIndex = 1; barIndex < hpBars.length; barIndex += 1) {
      const remaining = hpBars.slice(barIndex).reduce((sum, value) => sum + value, 0);
      // 同名 400101 的技能槽不同。仅对同时具备二阶段标记和狂暴注入的三份模板推算触发。
      const butterfly = ['400065','400078','400121'].includes(id) && barIndex === 1;
      if (butterfly && (f.get_name!=='森彩灵蝶' || hpBars.join()!=='1,1' || !f.get_skillList.includes(`,101=${precision.butterfly.skill},`))) throw Error(`转阶段技能变化 ${id}`);
      rageStages.push({
        id: `bar-${barIndex}`, name: `狂暴 · 第 ${barIndex + 1} 阶段`,
        description: butterfly ? '按进入第二管血时立即施放「闹脾气」估算。' : '',
        ...(butterfly ? { temporaryReduction: true, rage:precision.butterfly } : {}),
        trigger: 'bar', barIndex, thresholdRatio: Math.round(remaining / total * 10000) / 10000,
      });
    }
  }
  // 破架势时长和合击系数统一在 buildEnemies 解析 unit_property 后写入。
  enemyPhases[id] = { hpBars, rageStages };
}

const { catalog, effects: soulEffects } = buildSoulessence(table, version);
const gear = buildEquipment(table, pairs);
const growth = buildGrowth(table, templates, heroes, pets);
precision.behavior=summonBehavior(cn,table);
const { skills: heroSkills, loadout } = buildHeroes(cn, heroes, growth, gear, heroGrades, heroCosts, skillNames);
const resources = { 'hero-skills': heroSkills, loadout, soulessence: catalog, ...buildPets(cn, table, pets, growth, logic, version),
  enemies: buildEnemies(cn, table, templates, enemyPhases) };
const pressure = cn.table('template_levelpressure').rows.map((r,i) => {
  if (r.id !== 1001+i || !(r.levelpressure>0 && r.break_levelpressure>0)) throw Error(`压制曲线异常 ${r.id}`);
  return [r.levelpressure, r.break_levelpressure];
});
if (pressure.length !== 110) throw Error('等级压制表缺档');
const petTechniques = compilePetPrograms(resources['pet-skills'], resources['pet-builds'], splitTechnique);
precision.petScales=compilePetScales(petTechniques);
for(const [id,el,count] of [[50022001,500220002,10],[50031302,500313001,25]]) {
  if(petTechniques[id].some(p=>p.parts[0].nativeElementId!==el || p.parts[0].hits!==count))throw Error(`弹道伤害归属变化 ${id}`);
}
// 024 属于另一招。当前资源只有第一段高击飞 036，后续六击缺父子弹证据，暂按同一资源估算。
for(const [i,{parts}] of petTechniques[50008102].entries()) {
  const row=petRows.get('50008102').find(p=>p.el===500081036);
  if(row.rate!==2310 || row.ratios[i]!==parts[0].ratio || parts[0].hits!==7)throw Error('碎冰兔冰矛归属变化');
  parts[0].nativeElementId=row.el;
}
bindPetHits(petTechniques,precision.petFrames,petRows,precision.contacts,mixedTracks);
for(const [id,windows] of Object.entries(precision.repeatWindows)) for(const {parts} of petTechniques[id]) {
  for(const [el,window] of Object.entries(windows)) {
    const rows=parts.filter(p=>p.nativeElementId===+el);
    if(rows.length!==1 || (rows[0].hits-1)*window.interval*timings[id].fps>=window.frames*1000) throw Error(`持续判定与显示次数不符 ${id}/${el}`);
  }
}
// 过载放电的球形闪电和冲击五档同倍率，发射的是 500249001。后续电流仍按同级合计估算。
for(const [i,{parts}] of petTechniques[50024901].entries()) {
  const ball=petRows.get('50024901').find(p=>p.el===500249001);
  if(parts[2].stage!==1 || parts[2].ratio!==ball.ratios[i] || parts[2].hits!==10) throw Error('球形闪电五档对应变化');
  parts[2].nativeElementId=ball.el;
}
delete precision.petFrames;
// 炎灼角羊后续三击由弹道资源中的唯一伤害元素结算。出生时点已知，爆炸仍估在动作末。
for(const [i,{parts}] of petTechniques[50003901].entries()) {
  const p=parts[0],blast=petRows.get('50003901').find(r=>r.el===500039004);
  const direct=precision.contacts[50003901][500039003].frames;
  if(parts.length!==1||p.hits!==5||direct.join()!=='60,65'||blast.ratios[i]!==p.ratio)throw Error('炎灼角羊两段倍率变化');
  p.nativeHits=Array.from({length:5},(_,j)=>[direct[j]??timings[50003901].frames,j<2?500039003:blast.el,p.ratio]);
}
// 砸地、喷射、爆炸有同倍率元素。砸地窗口容量不足，保留正文分组，不把估算补成直接帧。
for(const [i,{parts}] of petTechniques[50076601].entries()) for(const [index,el] of [[2,500766014],[5,500766024]]) {
  if(petRows.get('50076601').find(p=>p.el===el).ratios[i]!==parts[index].ratio)throw Error('龙炎降世分段变化');
  parts[index].nativeElementId=el;
}
for(const [id,nodes] of Object.entries(precision.petEvents)) {
  const {execute,hits}=nodes;
  if(!hits)continue;
  const source=petRows.get(id);
  for(const [i,program] of petTechniques[id].entries()) {
    if(execute) {
      const row=elementRows.find(r=>r[1]===id&&+r[2]===execute&&+r[3]===i+1);
      const params=Object.fromEntries(row[6].split(';').map(s=>s.split('=')));
      if(+params[1]!==program.execute.percent*100 || +params[2]!==Math.round(program.execute.cap*100))throw Error(`收割上限不符 ${id}`);
    }
    const pool=hits.slice();
    for(const p of program.parts) {
      p.nativeHits=Array.from({length:p.hits},()=>{
        const index=pool.findIndex(([,el])=>source.find(r=>r.el===el)?.ratios[i]===p.ratio);
        if(index<0)throw Error(`多窗口连段不符 ${id}/${i+1}`);
        return [...pool.splice(index,1)[0],p.ratio];
      });
      p.nativeElementId=p.nativeHits[0][1];
    }
    if(pool.length)throw Error(`多窗口漏段 ${id}`);
  }
  delete precision.petEvents[id].hits;
}
// 三个直接判定之外仅有一个同级弹道倍率。五档余量均等于四十击；两个环形模板
// 给出的是区域持续时间和生成间隔，不代表单目标碰撞次数。用均分时间估算接触。
for(const [i,program] of petTechniques[50030901].entries()) {
  const {rings,beamElement}=precision.petEvents[50030901], [start,,ms]=rings[0];
  const rate=el=>petRows.get('50030901').find(r=>r.el===el).ratios[i];
  const part=program.parts[0];
  if(program.parts.length!==1 || part.hits!==1)throw Error('光束旧合计行变化');
  const direct=Object.entries(precision.contacts[50030901]).flatMap(([el,t])=>t.frames.map(f=>[f,+el,rate(+el)]));
  const count=Math.round((part.ratio-direct.reduce((n,h)=>n+h[2],0))/rate(beamElement));
  if(count!==40)throw Error('光束次数变化');
  const beams=Array.from({length:count},(_,k)=>[start+k*ms*timings[50030901].fps/1000/count,beamElement,rate(beamElement)]);
  const nativeHits=[...direct,...beams].sort((a,b)=>a[0]-b[0]);
  if(Math.abs(nativeHits.reduce((n,h)=>n+h[2],0)-part.ratio)>1e-6)throw Error('光束总倍率变化');
  Object.assign(part,{nativeHits,nativeElementId:nativeHits[0][1],hits:nativeHits.length,ratio:part.ratio/nativeHits.length,split:true});
}
for (const {parts} of petTechniques['50018602']) {
  if (parts.length!==2 || parts.some((p,i)=>p.nativeElementId!==500186001+i || p.hits!==precision.contacts['50018602'][p.nativeElementId].frames.length)) throw Error('布鲁达冲锋与收尾未通过逐档核对');
}
for (const [id, pet] of Object.entries(resources['pet-skills'])) pet.levels = jointPets[id].levels;
const effects = compileEffectValues(loadout, catalog);
const bond = { source: `PC ${version} petFavorability`, levels: growth.bond };
const hashes = Object.fromEntries(Object.entries(resources).map(([name, value]) => [name, hash(JSON.stringify(value))]));
const soulHash = hash(JSON.stringify(catalog));
const heroProfiles = Object.fromEntries(heroes.map(h => {
  if (!h.get_name || !/^[1-5]$/.test(h.get_position)) throw Error(`角色职业或名称缺失 ${h.get_id}`);
  return [h.get_id, { name: h.get_name, profession: h.get_position }];
}));
// 轴首逐击属性只需要特技的播放器长度与帧率，避免载入整份排轴数据。
const petTimings=Object.fromEntries(Object.keys(petTechniques).map(id=>[id,timings[id]]));
const shared = { version, cnVersion: cn.version, hashes, restraint, pressure, defenseReference:defenseReference(cn,templates), ...combatLimits(table,cn), heroProfiles, heroGrades, heroCosts, minCooldownBp, equalHitGroups, precision, soulEffects, soulHash, gear, growth, petTechniques, petTimings,
  passiveRecovery: passiveRecovery(resources['pet-builds']), petSkills: Object.fromEntries(pets.map(p => [p.get_id, {
  levels: jointPets[p.get_id].levels,
  technique: p.technique, joint: p.joint, cooldown: petEnergy[p.technique].cooldownMs / 1000, special: p.get_isSpecial === '1',
}])) };
const sharedHash = hash(JSON.stringify(shared));
const gifts=giftCatalog(cn,heroProfiles);
const errors = checkClientEffects(shared, catalog);
if (errors.length) throw Error(errors.join('\n'));
const data = {
  schema: 1,
  source: {
    exportVersion: version,
    recoveryHash:precision.digest,
    sharedHash,
    sha256: hash(readFileSync(join(dir, `export-${version}.txt`))),
    timingRows: timingOk,
  },
  skills: timings,
  weakBreak,
  oneBreak: [...oneBreak].sort((a,b)=>a-b),
  dynamicToughness:{multiplayer,growthBp},
  recovery,
  petEnergy,
  petTechniques,
  joint: { timerMs: globals.PET_BREAKSKILL_TIMER, skills: jointSkills, pets: jointPets },
  abyssBuffs,
  buffGroups,
  enemyPhases,
};
writeFileSync(outFile, JSON.stringify(data) + '\n', 'utf8');
if (outFile === 'public/data/rotation.json') {
  for (const [name, value] of Object.entries(resources)) writeFileSync(`public/data/${name}.json`, JSON.stringify(value) + '\n', 'utf8');
  const path = 'src/data/combat-manifest.json';
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  // PC 客户端 _index/version 为 1.0.0.30，热更新后的技能表另用导出报告和内容指纹绑定。
  const game = process.env.SYMPHORIA_CLIENT_VERSION ?? combatSource.game;
  const run = (name, ...args) => execFileSync(process.execPath, [fileURLToPath(new URL(`./${name}.mjs`,import.meta.url)), dir,...args], {
    windowsHide:true, env: { ...process.env, SYMPHORIA_CLIENT_VERSION: game },
  });
  const localFile = 'public/data/hero-damage-local.json';
  run('build-hero-damage-local',localFile,version);
  run('build-hero-skill-tree','public/data/hero-skill-tree.json',localFile,version);
  run('build-hero-element-config',version);
  run('compile-hero-formulas',game,version);
  run('build-enemy-break','public/data/enemy-break.json',version);
  for (const key of ['hero-damage-local','hero-skill-tree','hero-element-names','hero-element-attrs','hero-formulas','enemy-break']) {
    const payload = JSON.parse(readFileSync(`public/data/${key}.json`,'utf8'));
    manifest.hashes[key] = hash(JSON.stringify(payload));
    if (key === 'hero-formulas') {
      manifest.client = payload.source;
      for (const [id, item] of Object.entries(shared.passiveRecovery)) {
        const row = payload.passiveRecovery[id];
        if (!row || row.amount !== Math.round(item.ratio*100) || row.formula !== ({ ATK:2, baseHP:104, recipientHP:108 })[item.basis]) throw Error(`奇波被动回复与实际公式不符 ${id}`);
      }
    }
  }
  manifest.cn = { version: cn.version, region: 'CN' };
  delete manifest.wiki;
  for (const key of ['windows','hero-damage','meta']) delete manifest.hashes[key];
  Object.assign(manifest.hashes, hashes);
  for (const [key, file, payload] of [['effects', 'effect-values', effects], ['bond', 'pet-bond', bond]]) {
    writeFileSync(`src/data/${file}.json`, JSON.stringify(payload) + '\n', 'utf8');
    manifest.hashes[key] = hash(JSON.stringify(payload));
  }
  manifest.hashes.shared = sharedHash;
  manifest.hashes.rotation = hash(JSON.stringify(data));
  manifest.batch = hash(JSON.stringify(manifest.hashes));
  writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  writeFileSync('src/data/combat-rules.json', JSON.stringify(shared) + '\n', 'utf8');
  writeFileSync('src/data/gifts.json', JSON.stringify(gifts) + '\n','utf8');
  writeFileSync('src/rotation/version.ts',
    `// 由 build-rotation-data.mjs 与 rotation.json 同步生成。\nexport const rotationHash = '${hash(JSON.stringify(data))}';\nexport const sharedHash = '${sharedHash}';\n`, 'utf8');
}
console.log(JSON.stringify({ outFile, crossChecks, timings: timingOk, weakBreak: Object.keys(weakBreak).length,
  recovery: Object.keys(recovery).length, petEnergy: Object.keys(petEnergy).length,
  petDirect: Object.values(petTechniques).filter(tiers => tiers[4].parts.length).length,
  abyssBuffs: abyssBuffs.length,
  buffGroups: buffGroups.length, enemyPhases: Object.keys(enemyPhases).length,
  multiBarEnemies: Object.values(enemyPhases).filter(item => item.hpBars.length > 1).length,
  rageEnemies: Object.values(enemyPhases).filter(item => item.rageStages.length > 0).length,
  sha256: data.source.sha256 }));
