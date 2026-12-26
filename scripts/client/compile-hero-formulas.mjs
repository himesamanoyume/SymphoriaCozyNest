// node scripts/client/compile-hero-formulas.mjs <导出目录> <游戏版本> [导出批次] [--check]
// 不在浏览器执行客户端表达式。保留公式号、默认参数和逐级覆盖，供白名单解释器使用。
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pagesFor, pickVersion } from './pick-version.mjs';
import { passiveHeals } from './pet-recovery.mjs';

const args = process.argv.slice(2);
const [dir, gameVersion, wanted] = args.filter(a => a !== '--check');
if (!dir || !/^\d+(?:\.\d+)+$/.test(gameVersion)) throw Error('请指定导出目录和游戏版本');
const version = pickVersion(dir, wanted);
const files = readdirSync(dir).sort();
const hash = createHash('sha256');
const data = name => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const roster = new Set(Object.keys(data('hero-skills')));
const local = data('hero-damage-local');
const output = 'public/data/hero-formulas.json';
// 勇气之灵等召唤物使用独立编号。只跟随可选角色的父子关系扩展，不能导入整个怪物表。
const tree = data('hero-skill-tree').skills;
const children = new Set(Object.keys(local.skills).filter(id => roster.has(tree[id]?.[1]?.slice(0, 6))));
const childElements = new Set([...children].flatMap(id => Object.values(local.skills[id]).flatMap(list => list.map(([el]) => String(el)))));
const relevant = id => roster.has(id.slice(0, 6)) || id.startsWith('48') || children.has(id);
const elements = {}, overrides = {}, issues = [];

function* rows(stem) {
  for (const file of pagesFor(files, version, stem)) {
    const text = readFileSync(join(dir, file), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    hash.update(file).update(text);
    for (const line of text.split('\n').slice(1)) if (line) yield line.split('\t');
  }
}
function integer(text) {
  if (!/^-?\d+$/.test(text) || !Number.isSafeInteger(Number(text))) throw Error(`非法整数 ${text}`);
  return Number(text);
}
const list = text => text === '[]' ? [] : text.slice(1, -1).split('|').map(integer);
function insert(table, key, value) {
  if (Object.hasOwn(table, key) && JSON.stringify(table[key]) !== JSON.stringify(value)) throw Error(`冲突记录 ${key}`);
  table[key] = value;
}
const config = new Map();
const healingIds = new Map(Object.entries(passiveHeals).map(([skill, [el]]) => [String(el), skill]));
const healingRows = new Map(), passiveRecovery = {};
for (const [row, el, ...cells] of rows('element-config')) {
  if (!relevant(el) && !childElements.has(el) && !healingIds.has(el)) continue;
  const d = Object.fromEntries(cells.filter(c => c.includes('=')).map(c => {
    const at = c.indexOf('=');
    return [c.slice(0, at), c.slice(at + 1)];
  }));
  // 4.2.0 不再将非伤害或缺失配置投射到伤害结构。保留关联，禁止填造攻击参数。
  if (d.damageView) {
    if (healingIds.has(el) || config.has(row)) throw Error(`治疗配置缺失或重复来源行 ${row}/${el}`);
    if (!elements[el]) issues.push({ el, reason: `damageView:${d.damageView}` });
    insert(elements, el, { unresolved: true });
    config.set(row, el);
    continue;
  }
  const ids = [1, 2].map(n => integer(new RegExp(`get_function_${n}=(-?\\d+)`).exec(d.get_formulaParams)?.[1] ?? '0'));
  ids.push(integer(d.get_function_3));
  if (healingIds.has(el)) {
    const skill = healingIds.get(el), params = list(d.get_functionParams);
    if (d.get_elementConfigId !== el || d.get_isValidConfig !== 'true' || d.get_damageType !== '5' || d.get_healUp !== '10000'
      || ids[0] !== 1 || ids[1] !== passiveHeals[skill][1] || ![0, 201].includes(ids[2]) || params.length !== 26
      || [17, 18, 19, 21].some(i => params[i - 1] !== 0) || healingRows.has(row)) throw Error(`奇波独立治疗配置变化 ${row}/${el}`);
    healingRows.set(row, { skill, el, formula: ids[1] });
    continue;
  }
  const record = {
    formulas: ids, params: list(d.get_functionParams), tags: list(d.get_types),
    type: integer(d.get_damageType), element: integer(d.get_damageElementalType),
    weakBreak: integer(d.get_weakBreakDamageRate),
  };
  if (!d.get_elementName || d.get_elementName === '<nil>' || d.get_isValidConfig !== 'true' || !ids[1]) {
    record.unresolved = true;
    if (!elements[el]) issues.push({ el, reason: 'missingNameOrFormula' });
  } else {
    // 无效 element-config 的其他偏移也可能无效，不能将占位行的异常整数解释为回能。
    const sp = [integer(d.get_recoverSP), integer(d.get_petRecoverSP), integer(d.get_recoverInterval)];
    if (sp.some(v => v < 0) || sp[0] > 1000000 || sp[1] > 1000000 || sp[2] > 9999) throw Error(`回能字段超出已知范围 ${el}: ${sp}`);
    record.recovery = sp;
  }
  insert(elements, el, record);
  if (config.has(row)) throw Error(`重复元素来源行 ${row}: ${config.get(row)} / ${el}`);
  config.set(row, el);
}
let count = 0;
const imported = new Set();
const sourceRows = new Set();
for (const [row, skill, el, lv, duration, status, text] of rows('skill-element-values')) {
  if (healingRows.has(row) || healingIds.has(el)) {
    const config = healingRows.get(row);
    const amount = /^1=(\d+);2=0$/.exec(text)?.[1];
    if (config?.skill !== skill || config.el !== el || status !== 'OK' || lv !== '1' || duration !== '0' || !amount || passiveRecovery[skill]) {
      throw Error(`奇波独立治疗等级关联变化 ${row}/${skill}/${el}`);
    }
    passiveRecovery[skill] = { row: integer(row), el: integer(el), formula: config.formula, amount: integer(amount) };
    continue;
  }
  if (!relevant(skill)) continue;
  if (sourceRows.has(row)) throw Error(`重复技能来源行 ${row}: ${skill}/${lv}/${el}`);
  sourceRows.add(row);
  if (config.get(row) !== el || status !== 'OK') throw Error(`无法关联 ${row}: ${skill}/${lv}/${el} ${status}`);
  const params = {};
  for (const pair of text.split(';').filter(Boolean)) {
    const [id, value] = pair.split('=');
    insert(params, integer(id), integer(value));
  }
  if (params[1] != null && !local.skills[skill]?.[lv]?.some(([id, ratio]) => id === Number(el) && Math.round(ratio * 100) === params[1])) {
    throw Error(`基础倍率与 hero-damage-local 不一致：${skill}/${lv}/${el}`);
  }
  const key = `${skill}:${lv}:${el}`;
  const existing = overrides[key];
  if (existing) {
    if (existing.duration !== integer(duration) || JSON.stringify(existing.params) !== JSON.stringify(params)) throw Error(`冲突记录 ${key}`);
    existing.rows.push(integer(row));
  } else overrides[key] = { rows: [integer(row)], duration: integer(duration), params };
  imported.add(key);
  count++;
}
for (const [skill, levels] of Object.entries(local.skills)) {
  if (!relevant(skill)) continue;
  for (const [lv, list] of Object.entries(levels)) for (const [el] of list) {
    if (!imported.has(`${skill}:${lv}:${el}`)) throw Error(`缺少公式记录 ${skill}/${lv}/${el}`);
  }
}
const source = { gameVersion, exportVersion: version, sha256: hash.digest('hex'), rows: count };
if (Object.keys(passiveRecovery).length !== healingIds.size || healingRows.size !== healingIds.size) throw Error('奇波独立治疗缺少来源行');
const body = JSON.stringify({ schema: 1, source, elements, overrides, issues, passiveRecovery }) + '\n';
if (args.includes('--check')) {
  if (readFileSync(output, 'utf8').trim() !== body.trim()) throw Error('公式数据已变化，请复核版本差异');
} else writeFileSync(output, body, 'utf8');
console.log({ ...source, elements: Object.keys(elements).length, unresolved: issues.length });
