// 从数据导出模组 4.1.0 的 state 目录生成排轴模拟使用的紧凑静态数据。
// 用法：node scripts/client/build-rotation-data.mjs <导出目录> [输出文件]
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pagesFor } from './pick-version.mjs';
import { compilePetPrograms } from './pet-programs.mjs';

const dir = process.argv[2];
if (!dir) throw Error('缺少 4.1.0 导出目录');
const outFile = process.argv[3] ?? 'public/data/rotation.json';
const version = '4.1.0';
const files = readdirSync(dir);
const rows = stem => pagesFor(files, version, stem).flatMap(file =>
  readFileSync(join(dir, file), 'utf8').replace(/\r/g, '').trimEnd().split('\n').slice(1).map(line => line.split('\t')));
const hash = value => createHash('sha256').update(value).digest('hex');

// skillsubLogic 等表以 rowId + 多段 get_xxx=值 的单元格存储。
const fields = row => Object.fromEntries(row.slice(1).filter(cell => cell.includes('=')).map(cell => {
  const at = cell.indexOf('=');
  return [cell.slice(0, at), cell.slice(at + 1)];
}));

const timings = {};
let timingOk = 0;
for (const [id, state, , , , , fpsText, frameText, , , , limited] of rows('skill-timing')) {
  if (state !== 'OK' || limited === 'true') continue;
  const fps = Number(fpsText);
  if (!Number.isInteger(fps) || fps <= 0) continue;
  const frames = frameText.split('|').filter(Boolean).map(part => part.split(':').map(Number));
  const count = Math.max(0, ...frames.map(part => part[3] || 0));
  if (!count) continue;
  timings[id] = { fps, frames: count, seconds: Math.round(count / fps * 1000) / 1000 };
  timingOk++;
}

const weakBreak = {};
const recovery = {};

// 当前只用 4.1.0 导出数据：没有导出命中/取消帧，衔接时间按完整动作时长处理。
// 不读取任何 promilia.wiki 快照或派生数据。

// 奇波特技能量：来自 skillsubLogic 的 get_kiBoSpMax / get_kiBoInitialSp / get_spCost。
// spCost 按上限百分比换算（多数为 100，即充满一次）；回复来自元素配置 get_petRecoverSP。
const petEnergy = {};
const petSkills = JSON.parse(readFileSync('public/data/pet-skills.json', 'utf8'));
const petBuilds = JSON.parse(readFileSync('public/data/pet-builds.json', 'utf8'));
const globals = Object.fromEntries(rows('game').map(row => [row[0], Number(fields(row).get_intVal)]));
if (!globals.PET_BREAKSKILLLIST || !(globals.PET_BREAKSKILL_TIMER > 0)) throw Error('缺少合击槽位或计时配置');
const jointFormula = fields(rows('elementFormula').find(row => row[0] === '223') ?? []).get_functionOutput;
if (jointFormula !== 'target.WEAKNESS_POINT_MAX[0]*target.WP_BREAK_TOUGH[0]/10000*self.WP_BREAK_PERCENT[0]/10000') {
  throw Error('击破公式发生变化，请核对排轴结算');
}
const jointIds = new Set(Object.values(petSkills).flatMap(pet => pet.skills
  .filter(skill => skill.category === '合击' && skill.slot === globals.PET_BREAKSKILLLIST).map(skill => skill.id)));
const jointCooldown = new Map();
const logic = new Map();
const petSpecialIds = new Set(Object.values(petSkills).flatMap(pet =>
  (pet.skills ?? []).filter(skill => String(skill.category) === '特技').map(skill => String(skill.id))));
for (const row of rows('skillsubLogic')) {
  const f = fields(row), id = f.get_skillId;
  logic.set(id, f);
  if (jointIds.has(id)) jointCooldown.set(id, Number(f.get_coolDown));
  if (!id || !petSpecialIds.has(id)) continue;
  const max = Number(f.get_kiBoSpMax) || 0;
  const initial = Number(f.get_kiBoInitialSp) || 0;
  const rawCost = Number(f.get_spCost) || 0;
  if (!max && !rawCost) continue;
  const cost = max > 0 && rawCost > 0 ? Math.min(max, Math.round(max * rawCost) / 100) : rawCost;
  petEnergy[id] = { max, initial, cost };
}

// 按技能等级表的显示倍率筛掉同技能下的辅助元素，再用元素配置核实属性和破韧倍率。
const levelRows = rows('skill-levels');
const levelIndex = new Map(levelRows.map(row => [row[0], row]));
const levelRatios = new Map(levelRows.filter(row => jointIds.has(row[1]) && row[6] === 'OK')
  .map(row => [row[0], Math.round(parseFloat(row[7]) * 100)]));
const heroSkills = JSON.parse(readFileSync('public/data/hero-skills.json', 'utf8'));
const carryCooldownMs = {};
for (const hero of Object.values(heroSkills)) for (const skill of hero.skills) for (const lv of skill.levels) {
  const row = levelIndex.get(`${skill.id}_${lv.level}`);
  if (skill.kind === '星携技') carryCooldownMs[skill.id] = Number(logic.get(skill.id)?.get_coolDown);
  if (!row || (skill.kind !== '星携技' && Number(row[4]) !== Number(lv.cooldownSeconds) * 1000)
    || Number(row[5]) !== Number(lv.energyCost)) throw Error(`技能冷却或耗能变化 ${skill.id}/${lv.level}`);
}
const specialElements = new Map();
const jointSkills = {};
const jointElements = new Map();
const formulas = JSON.parse(readFileSync('public/data/hero-formulas.json', 'utf8'));
const checked = new Set();
for (const [, id, el, lv, , status, params] of rows('skill-element-values')) {
  const key = `${id}:${lv}:${el}`;
  const previous = formulas.overrides[key];
  if (previous && status === 'OK' && Object.entries(previous.params).every(([i, n]) => params.split(';').includes(`${i}=${n}`))) checked.add(key);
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
if (checked.size !== Object.keys(formulas.overrides).length) throw Error('角色元素等级参数与 4.1.0 不一致');
// 旧英雄公式目录仅用作可选元素索引；结算数值一律取本次导出，逐页处理大表。
const heroElements = formulas.elements;
const petRows = new Map();
const seenElements = new Set();
for (const file of pagesFor(files, version, 'element-config')) {
  for (const line of readFileSync(join(dir, file), 'utf8').split(/\r?\n/).slice(1)) {
    const [, el] = line.split('\t', 2);
    const joint = jointElements.get(el);
    const special = specialElements.get(el);
    if (seenElements.has(el) || (!joint && !heroElements[el] && !special)) continue;
    const f = fields(line.split('\t'));
    if (f.get_isValidConfig !== 'true' || f.get_elementConfigId !== el || !f.get_elementName || f.get_elementName === '<nil>') continue;
    seenElements.add(el);
    if (joint) joint.element = '无火风地木冰水雷光暗'[Number(f.get_damageElementalType)];
    const rate = Number(f.get_weakBreakDamageRate);
    if (special && !joint && !heroElements[el]) {
      if (!/\b310\b/.test(f.get_types) || /擂台/.test(f.get_elementName) || !['1', '2'].includes(f.get_damageType)) continue;
      const list = petRows.get(special.id) ?? [];
      list.push({ el: Number(el), element: '无火风地木冰水雷光暗'[Number(f.get_damageElementalType)], rate, ratios: special.ratios });
      petRows.set(special.id, list);
    }
    if (rate > 0) weakBreak[el] = rate;
    const sp = [f.get_recoverSP, f.get_petRecoverSP, f.get_recoverInterval].map(Number);
    if (sp[0] > 0 || sp[1] > 0 || (!joint && sp[2] > 0)) recovery[el] = sp;
  }
}
// 复用技能正文和印记编译器，不传任何历史轨道。单击倍率必须逐档与本地表吻合。
const petTechniques = {};
for (let lv = 1; lv <= 5; lv++) {
  const pets = Object.fromEntries(Object.entries(petSkills).map(([id, pet]) => [id, { skills: pet.skills
    .filter(s => s.category === '特技').map(s => ({ ...s, descriptions: [s.descriptions[0].slice(0, lv)] })) }]));
  for (const [id, program] of Object.entries(compilePetPrograms(pets, petBuilds, {}))) {
    const displayed = levelIndex.get(`${id}_${lv}`)?.slice(7).map(parseFloat);
    const parts = program.parts.map(part => {
      if (!displayed?.includes(part.ratio)) throw Error(`奇波特技倍率变化 ${id}/${lv}`);
      const candidates = (petRows.get(id) ?? []).filter(r => r.element === part.element && r.ratios[lv - 1] > 0);
      const exact = candidates.filter(r => r.ratios[lv - 1] === part.ratio);
      const choices = exact.length ? exact : candidates.filter(r => {
        const n = part.ratio / r.ratios[lv - 1];
        return n > 1 && n <= 60 && Math.abs(n - Math.round(n)) < 1e-6;
      });
      if (!choices.length || choices.some(r => r.rate !== choices[0].rate || r.ratios[lv - 1] !== choices[0].ratios[lv - 1])) return part;
      const ratio = choices[0].ratios[lv - 1];
      const repeat = Math.round(part.ratio / ratio);
      // 火环正文已将 3 击合计列为倍率；头甲撞击的「四次」为中文数字。
      const hits = ['50000502', '50000602', '50000702'].includes(id) ? repeat
        : ['50005102', '50005202', '50005302'].includes(id) ? 4 : part.hits * repeat;
      return { ...part, ratio, hits, nativeElementId: choices[0].el };
    });
    (petTechniques[id] ??= []).push({ parts, ...(program.gain && { gain: program.gain }), ...(program.spend && { spend: program.spend }) });
  }
}
for (const id of jointIds) {
  const skill = jointSkills[id];
  if (!skill?.element || !Number.isFinite(skill.cooldownMs) || skill.ratios.filter(Number.isFinite).length !== 5 || !weakBreak[skill.elementId]) throw Error(`合击数据不完整 ${id}`);
}

// 深渊增益先按静态正文直观归类；只有能以本站现有乘区明确表达的才给出建议字段，
// 其余保留原文供查看，不伪造精确效果。数值单位：百分比字段为百分点，防御降低同。
const abyssBuffs = rows('abbysBuff').map(row => {
  const f = fields(row), id = row[0], name = f.get_name ?? id;
  const desc = f.get_simpleDesc1 || f.get_simpleDesc2 || '';
  const text = desc.replace(/<[^>]+>/g, '');
  const percent = Number(/(\d+(?:\.\d+)?)\s*%/.exec(text)?.[1] ?? 0);
  const element = /(火|风|地|木|冰|水|雷|光|暗)属性/.exec(text)?.[1];
  let effect = null;
  if (percent) {
    if (/敌方.*易伤|受到.*伤害提升/.test(text)) effect = element
      ? { kind: 'vulnerabilityElement', element, value: percent } : { kind: 'vulnerability', value: percent };
    else if (/全队.*伤害提升|全队.*伤害提高|造成伤害提升|造成伤害提高/.test(text)) effect =
      { kind: 'damage', value: percent };
    else if (/超限伤害提升|超限伤害提高/.test(text)) effect = { kind: 'overloadDamage', value: percent };
    else if (/全属性伤害提升|全属性伤害提高/.test(text)) effect = { kind: 'allElement', value: percent };
  }
  const breakPercent = Number(/架势破坏效率(?:提升|提高)\s*(\d+(?:\.\d+)?)\s*%/.exec(text)?.[1] ?? 0);
  if (!effect && breakPercent) effect = { kind: 'efficiency', value: breakPercent };
  return { id, name: name.trim(), text: text.trim(), ...(effect ? { effect } : {}) };
});
const buffGroups = rows('abbysBuffGroup').map(row => {
  const f = fields(row), id = row[0], list = f.get_buffList ?? '';
  return { id, buffs: list.replace(/^\[|\]$/g, '').split('|').filter(Boolean) };
}).filter(group => group.buffs.length);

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
for (const [id, pet] of Object.entries(petSkills)) {
  const skill = pet.skills.find(item => jointIds.has(item.id));
  const percent = Number(templates.get(id)?.[223]);
  if (skill && Number.isFinite(percent)) jointPets[id] = { skillId: skill.id, percent, levels: [1] };
}
for (const row of rows('pet-skill')) {
  const f = fields(row), pet = jointPets[f.get_petId];
  if (pet) pet.levels[Number(f.get_skillLevel) - 1] = Number(f.get_petLevel);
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
      // 402 是独立的开场特性。两管血的森彩灵蝶换阶段减伤由玩家观察确认，
      // 4.1.0 没有给出减伤的事件参数，不能把技能动画长度当作状态持续时间。
      const butterfly = f.get_name === '森彩灵蝶' && hpBars.length === 2 && barIndex === 1;
      rageStages.push({
        id: `bar-${barIndex}`, name: `狂暴 · 第 ${barIndex + 1} 阶段`,
        description: butterfly ? '进入第二管血时触发短暂减伤。' : '',
        ...(butterfly ? { temporaryReduction: true } : {}),
        trigger: 'bar', barIndex, thresholdRatio: Math.round(remaining / total * 10000) / 10000,
      });
    }
  }
  const template = templates.get(f.get_propertyId) ?? templates.get(id);
  const breakDurationMs = Number(template?.[219]);
  const points = numberList(f.get_kinsAtkPoint);
  const toughnessRate = Number(template?.[224]);
  enemyPhases[id] = { hpBars, rageStages, ...(breakDurationMs > 0 ? { breakDurationMs } : {}),
    ...(points.length && Number.isFinite(toughnessRate) ? { joint: { points, toughnessRate } } : {}) };
}

const data = {
  schema: 1,
  source: {
    exportVersion: version,
    sha256: hash(readFileSync(join(dir, 'export-4.1.0.txt'))),
    timingRows: timingOk,
  },
  skills: timings,
  weakBreak,
  recovery,
  petEnergy,
  petTechniques,
  carryCooldownMs,
  joint: { timerMs: globals.PET_BREAKSKILL_TIMER, skills: jointSkills, pets: jointPets },
  abyssBuffs,
  buffGroups,
  enemyPhases,
};
writeFileSync(outFile, JSON.stringify(data) + '\n', 'utf8');
if (outFile === 'public/data/rotation.json') writeFileSync('src/rotation/version.ts',
  `// 由 build-rotation-data.mjs 与 rotation.json 同步生成。\nexport const rotationHash = '${hash(JSON.stringify(data))}';\n`, 'utf8');
console.log(JSON.stringify({ outFile, timings: timingOk, weakBreak: Object.keys(weakBreak).length,
  recovery: Object.keys(recovery).length, petEnergy: Object.keys(petEnergy).length,
  abyssBuffs: abyssBuffs.length, mappedBuffs: abyssBuffs.filter(b => b.effect).length,
  buffGroups: buffGroups.length, enemyPhases: Object.keys(enemyPhases).length,
  multiBarEnemies: Object.values(enemyPhases).filter(item => item.hpBars.length > 1).length,
  rageEnemies: Object.values(enemyPhases).filter(item => item.rageStages.length > 0).length,
  sha256: data.source.sha256 }));
