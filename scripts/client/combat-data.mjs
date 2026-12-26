// 离线批次检查。Wiki 与客户端版本独立记录；只在各自来源内部要求同版。
import { createHash } from 'node:crypto';
import { dropPools } from '../wiki/pet-drops.mjs';
import { compilePassiveHeals } from './pet-recovery.mjs';
import { compilePetPrograms } from './pet-programs.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const files = ['meta', 'hero-damage', 'hero-skills', 'hero-formulas', 'hero-damage-local', 'hero-skill-tree',
  'hero-element-attrs', 'hero-element-names', 'loadout', 'pet-builds', 'pet-skills', 'soulessence', 'enemies', 'enemy-break'];
export function readBatch(root = '.') {
  const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
  return { ...Object.fromEntries(files.map(name => [name, read(`public/data/${name}.json`)])),
    // 允许 --against 读取尚无牵绊表的历史批次；现行批次在下方严格校验。
    bond: existsSync(join(root, 'src/data/pet-bond.json')) ? read('src/data/pet-bond.json') : null,
    windows: read('src/data/hit-windows.json'), effects: read('src/data/effect-values.json') };
}
const hash = obj => createHash('sha256').update(JSON.stringify(obj)).digest('hex');

export function inspectBatch(batch) {
  const { meta, windows, effects, loadout, soulessence } = batch;
  const formulas = batch['hero-formulas'], source = formulas.source, skills = batch['hero-skills'];
  const local = batch['hero-damage-local'].skills, tree = batch['hero-skill-tree'].skills;
  const builds = batch['pet-builds'], pets = batch['pet-skills'];
  const errors = [], review = [];
  const check = (ok, message) => { if (!ok) errors.push(message); };
  check(/^\d+(?:\.\d+)+$/.test(source.gameVersion) && /^\d+(?:\.\d+)+$/.test(source.exportVersion)
    && /^[0-9a-f]{64}$/.test(source.sha256), 'hero-formulas: 客户端版本、导出批次或哈希缺失');
  check(batch['hero-damage'].gameVersion === meta.gameVersion, 'hero-damage: Wiki 游戏版本漂移');
  for (const [name, version] of Object.entries({ 'hero-damage': batch['hero-damage'].resourceVersion,
    'pet-builds': builds.version, windows: windows.wiki, effects: effects.source.version })) {
    check(version === meta.resourceVersion, `${name}: Wiki 资源版本 ${version} ≠ ${meta.resourceVersion}`);
  }
  check(windows.client === source.sha256, 'hit-windows: 客户端哈希与 hero-formulas 不符');
  check(formulas.schema === 1, `hero-formulas: 未支持的结构 ${formulas.schema}`);
  for (const [name, schema] of Object.entries({ 'hero-damage-local': 1, 'hero-skill-tree': 1, 'hero-element-attrs': 2, 'hero-element-names': 2, 'enemy-break': 1 })) {
    const item = batch[name];
    check(item.schema === schema, `${name}: 未支持的结构 ${item.schema}`);
    check(item.source.startsWith(`AzurPromilia ${source.gameVersion} ·`), `${name}: 客户端游戏版本漂移`);
    check(item.source.includes(`导出 ${source.exportVersion}）`), `${name}: 导出批次漂移`);
  }
  const relevant = id => !!skills[id.slice(0, 6)] || id.startsWith('48') || !!skills[tree[id]?.[1]?.slice(0, 6)];
  const sourceRows = new Set(), referenced = new Set();
  for (const [key, row] of Object.entries(formulas.overrides)) {
    const [skill, level, el] = key.split(':');
    referenced.add(el);
    check(/^\d+:\d+:\d+$/.test(key) && +level > 0 && !!tree[skill] && relevant(skill), `${key}: 技能归属无效`);
    check(!!formulas.elements[el], `${key}: 缺少元素配置`);
    check(row.rows.length > 0 && Number.isSafeInteger(row.duration), `${key}: 缺少行号或时长`);
    for (const id of row.rows) {
      check(Number.isSafeInteger(id) && !sourceRows.has(id), `${key}: 来源行号重复或无效 ${id}`);
      sourceRows.add(id);
    }
    const config = formulas.elements[el];
    for (const [slot, value] of Object.entries(row.params)) {
      check(['1', '2', '7', '8', '17', '18', '19', '21'].includes(slot) && Number.isSafeInteger(value), `${key}: 未映射参数 ${slot}=${value}`);
    }
    if (config && !config.unresolved) check(row.params[1] > 0, `${key}: 已解析的伤害或治疗倍率非正`);
    const matched = local[skill]?.[level]?.filter(([id]) => String(id) === el) ?? [];
    check(matched.length === 1 && Math.round(matched[0][1] * 100) === row.params[1], `${key}: 参数 1 与本地倍率不一致`);
  }
  check(source.rows === sourceRows.size, `hero-formulas: 声明 ${source.rows} 行，实际 ${sourceRows.size} 行`);
  for (const [id, levels] of Object.entries(local)) if (relevant(id)) {
    for (const [lv, list] of Object.entries(levels)) for (const [el] of list) {
      const key = `${id}:${lv}:${el}`;
      check(!!formulas.overrides[key], `${key}: 缺少等级公式`);
    }
  }
  const issues = new Set(formulas.issues.map(issue => issue.el));
  for (const el of issues) check(formulas.elements[el]?.unresolved, `${el}: 残留的未知元素记录`);
  for (const [el, config] of Object.entries(formulas.elements)) {
    if (!referenced.has(el)) review.push(`${el}: 无可用技能等级引用`);
    if (config.unresolved) {
      check(issues.has(el), `${el}: 未登记的未知元素`);
      check(!config.recovery, `${el}: 未解析元素不可携带回能`);
      review.push(`${el}: 未解析，禁止按攻击计入`);
      continue;
    }
    const attrs = batch['hero-element-attrs'].elements[el], name = batch['hero-element-names'].elements[el]?.[0];
    check(name && name !== '<nil>' && attrs?.[0] === config.element && attrs[1] === config.type, `${el}: 元素名称、属性或伤害类型冲突`);
    const [gate, formula, tail] = config.formulas;
    const hand = ['608','587','588','611','590','612','613','592','559','576','577'].includes(el.slice(6)) && el.startsWith('104001');
    const empowered = ['586','609','610','589','622','591','561','614','615','624','625'].includes(el.slice(6)) && el.startsWith('104001');
    const expectedGate = hand ? 1008 : empowered ? 1007 : ['101003110', '101003111'].includes(el) ? 101100
      : ['109002394', '109002422'].includes(el) ? 1008 : ['109002439', '109002440'].includes(el) ? 1007 : 1;
    check(gate === expectedGate && [0, 201].includes(tail), `${el}: 未映射前置或后置公式 ${gate}/${tail}`);
    check(config.params.length === 26 && config.params.every(Number.isSafeInteger), `${el}: 默认参数结构变化`);
    check(Array.isArray(config.recovery) && config.recovery.length === 3 && config.recovery.every((n, i) =>
      Number.isSafeInteger(n) && n >= 0 && n <= (i === 2 ? 9999 : 1000000)), `${el}: 回能三元组缺失或异常`);
    const p = config.params;
    if (gate === 101100) check(p[12] === 101003079 && p[8] === 0, `${el}: 焰火目标状态或阈值变化`);
    if (empowered) check(p[9] === 450 && p[10] === 1, `${el}: 鬼手强化条件变化`);
    else if (hand) check(p[11] === 450 && p[12] === 2, `${el}: 鬼手普通条件变化`);
    else if (gate === 1007) check(p[9] === 109002438 && p[10] === 0, `${el}: 勇毅投枪正向条件变化`);
    else if (gate === 1008) check(p[11] === 109002438 && p[12] === 1, `${el}: 勇毅投枪反向条件变化`);
    if (config.type === 5 && formula === 2053 && el === '108002071') review.push(`${el}: 公式 2053 来源面板索引与星携归属待核，不作伤害`);
    else check(config.type === 5 ? formula === 104 : [1, 2, 6, 7].includes(config.type) && [2, 23, 101].includes(formula), `${el}: 未映射类型/公式 ${config.type}/${formula}`);
  }
  for (const id of Object.keys(tree)) {
    const path = new Set();
    for (let node = id; node !== '0'; node = tree[node][1]) {
      if (!tree[node] || path.has(node)) { errors.push(`${id}: 技能树缺失或循环 ${node}`); break; }
      path.add(node);
    }
  }
  const roster = new Set(loadout.heroes.map(h => h.id));
  check(roster.size === loadout.heroes.length, '角色 ID 重复');
  for (const hero of loadout.heroes) {
    check(!!hero.name && hero.grades.length === 6 && hero.grades.every((g, i) => g.grade === i + 1), `${hero.id}: 角色名或定弦档位异常`);
  }
  // 两个外观共用求解入口；正文或属性有差异时不能继续静默合并。
  if (skills['199001'] && skills['199002']) {
    const appearances = ['199001', '199002'].map(id => {
      const hero = loadout.heroes.find(h => h.id === id);
      const levels = skills[id].skills.map(s => [s.id.slice(6), s.kind, s.levels]).sort(([a], [b]) => a.localeCompare(b));
      return hash([hero?.base, hero?.grades, hero?.favorability, hero?.profession, levels]);
    });
    check(appearances[0] === appearances[1], '199001/199002: 星临者外观属性或技能已分化，不得合并');
  }
  for (const id of new Set([...roster, ...Object.keys(skills)])) {
    check(roster.has(id) && !!skills[id], `${id}: 角色属性与技能目录不匹配`);
    for (const skill of skills[id]?.skills ?? []) {
      check(!!tree[skill.id], `${id}/${skill.id}: 技能树缺少正文技能`);
      check(!!skill.title && skill.levels.length && skill.levels.every((r, i) => r.level === i + 1), `${id}/${skill.id}: 空标题、缺级或重复等级`);
      check(skill.levels.every(r => r.description || /^被动技能\d+$/.test(skill.title)), `${id}/${skill.id}: 正文缺失`);
    }
  }
  const entries = new Map(loadout.entries.map(row => [`${row.id}:${row.level}`, row]));
  check(entries.size === loadout.entries.length, 'loadout: 词条 ID 与等级重复');
  const sets = new Map();
  for (const item of loadout.equipment) {
    check(!!item.name && item.main.length > 0 && new Set(item.main.map(s => s.id)).size === item.main.length, `${item.id}: 装备名或主属性重复、缺失`);
    for (const stat of item.main) check(stat.levels.length === item.maxLevel + 1 && stat.levels.every((r, i) => r.level === i && Number.isFinite(r.value)),
      `${item.id}/${stat.id}: 装备主属性缺级或数值异常`);
    for (const ref of item.entries) check(entries.has(`${ref.id}:${ref.level}`), `${item.id}: 缺少词条 ${ref.id}:${ref.level}`);
    for (const effect of item.set?.effects ?? []) {
      const key = `${effect.id}:${effect.pieces}`;
      check(!sets.has(key) || sets.get(key) === effect.description, `${key}: 套装效果跨部位冲突`);
      sets.set(key, effect.description);
    }
  }
  const shared = JSON.parse(readFileSync(new URL('../../src/data/combat-rules.json', import.meta.url), 'utf8'));
  check(soulessence.version === shared.version && hash(soulessence) === shared.soulHash, 'soulessence: 客户端灵子版本或内容不匹配');
  for (const [id, item] of Object.entries(soulessence.items)) {
    const skill = item.skill;
    check(skill?.levels.length === soulessence.maxStar && skill.levels.every((row, i) => row.level === i + 1), `${id}: 灵子星级缺失、重复或乱序`);
    for (const row of skill?.levels ?? []) {
      const key = `${skill.id}:${row.level}`;
      const slots = [...row.description.matchAll(/([\d.]+)(%|点)/g)].map(([, n, unit]) => unit === '%' ? Math.round(Number(n) * 100) : Number(n));
      check(JSON.stringify(slots) === JSON.stringify(shared.soulEffects[key]), `${id}/${key}: 灵子与客户端效果表不匹配`);
    }
  }
  for (const [key, values] of Object.entries(effects.levels)) {
    const text = entries.get(key)?.description ?? sets.get(key);
    const slots = [...(text ?? '').matchAll(/([\d.]+)(%|点)/g)];
    const units = effects.units[key.split(':')[0]];
    check(values.length > 0 && slots.length === values.length && units?.length === values.length
      && slots.every(([, n, unit], i) => unit === '%' ? units[i] === 'bp' && values[i] === Math.round(Number(n) * 100)
        : units[i] === 'flat' && values[i] === Number(n)), `${key}: 效果参数或单位与正文不符`);
  }
  // 奇波被动与角色公式使用同一次原始导出，独立计数，不能共享来源行。
  try {
    const passive = compilePassiveHeals(formulas.passiveRecovery, builds, local);
    check(hash(passive) === hash(windows.passiveRecovery ?? {}), '奇波独立治疗与编译结果不一致');
    for (const [id, { row, el }] of Object.entries(passive)) {
      check(Number.isSafeInteger(row) && !sourceRows.has(row) && batch['hero-element-attrs'].elements[el]?.[1] === 5,
        `${id}: 奇波独立治疗来源或类型异常`);
      sourceRows.add(row);
    }
  } catch (error) { errors.push(error.message); }
  const traits = new Map(), factors = new Set(builds.factors.map(f => f.id));
  const shiny = new Set(builds.factors.filter(f => f.rarity === 6 && !f.unresolved).map(f => f.id));
  const pools = new Set(Object.values(builds.pools).flat());
  if (builds.shinySource) {
    const source = JSON.parse(readFileSync(new URL('./shiny-pools.json', import.meta.url), 'utf8'));
    check(source.wiki === builds.version && hash(source.source) === hash(builds.shinySource), '闪光因子来源或版本变化');
    for (const id of new Set([...Object.keys(source.pets), ...Object.keys(builds.pets)])) {
      const ids = builds.pets[id]?.shiny;
      check(Array.isArray(ids) && new Set(ids).size === ids.length && ids.every(k => pools.has(k) && shiny.has(k))
        && JSON.stringify(ids) === JSON.stringify(source.pets[id]), `${id}: 闪光池与已核对的物种来源不一致`);
    }
  } else errors.push('缺少奇波闪光池来源');
  check(factors.size === builds.factors.length, 'pet-builds: 因子 ID 重复');
  for (const [start, pattern] of [[532086, /奇波特技进行治疗时，造成的治疗效果提高([\d.]+)%/],
    [532098, /每施放1次技能，自身造成的治疗效果提高([\d.]+)%，至多可叠加5层，持续10秒/]]) {
    for (let i = 0; i < 3; i++) {
      const id = String(start + i), text = builds.factors.find(f => f.id === id)?.description ?? '';
      const expected = (start === 532086 ? [10, 15, 20] : [2.6, 4, 5.3])[i];
      check(Number(pattern.exec(text)?.[1]) === expected && local[id]?.[1]?.[0]?.[1] === expected,
        `${id}: 奇波治疗加成与客户端等级参数不符`);
    }
  }
  // 负面学习因子是无名配置；单点数以原始整数核对，比例用百分数，不能把 -45 点当成 -0.45%。
  for (const [id, value, count] of [['531019', -0.5, 10], ['531123', -1.5, 1], ['531124', -2.5, 10],
    ['531053', -0.45, 1], ['531159', -0.45, 1]]) {
    const rows = local[id]?.[1] ?? [];
    const factor = builds.factors.find(f => f.id === id);
    check(factor && !factor.static && !factor.unresolved && rows.length === count && rows.every(([, amount]) => amount === value),
      `${id}: 负面学习因子等级覆盖变化`);
  }
  // Wiki 会在资源号不变时更正因子正文。交叉核对已确认单位的参数，不把无名元素当攻击。
  for (const [id, pattern, elements, sign] of [
    ['533803', /各自生命值上限([\d.]+)%/, [533803002], 1],
    ['533817', /全属性伤害提高([\d.]+)%/, Array.from({ length: 10 }, (_, i) => 533817002 + i), -1],
    ['533824', /超限强度及暴击伤害提高([\d.]+)%/, [533824002, 533824003], 1],
  ]) {
    const text = builds.factors.find(f => f.id === id)?.description ?? '';
    const amount = sign * Number(pattern.exec(text)?.[1]);
    const rows = local[id]?.[1] ?? [];
    check(rows.length === elements.length && elements.every(el => rows.some(([key, value]) => key === el && value === amount)),
      `${id}: 因子正文与客户端等级参数不符`);
  }
  try {
    check(hash(compilePetPrograms(pets, builds, windows.techniques)) === hash(windows.petPrograms ?? {}), '奇波特技施放记录与目录不一致');
  } catch (error) { errors.push(error.message); }
  for (const id of new Set([...Object.keys(pets), ...Object.keys(builds.pets)])) {
    const profile = builds.pets[id], pet = pets[id];
    if (!profile || !pet) { errors.push(`${id}: 奇波培养与技能目录不匹配`); continue; }
    check(pet.skills.filter(s => s.category === '特技').length === 1, `${id}: 缺少或重复轴首特技`);
    for (const trait of profile.traits) {
      const text = JSON.stringify([trait.title, trait.body]);
      check(!traits.has(trait.id) || traits.get(trait.id) === text, `${id}/${trait.id}: 同 ID 特性正文冲突`);
      traits.set(trait.id, text);
    }
    // 逐档双向核对：目录的 marks 可能缺行、重复或仍引用同资源号修订前的旧句。
    const observed = new Map();
    for (const mark of profile.marks) {
      const skill = pet.skills.find(s => s.id === mark.skillId);
      const descriptions = skill?.descriptions?.[0];
      check(skill?.category === '特技' && mark.category === skill.category && mark.levels.length > 0,
        `${id}/${mark.skillId}: 印记所属特技或等级无效`);
      for (const lv of mark.levels) {
        const key = `${mark.skillId}@${lv}`, text = descriptions?.[lv - 1];
        check(Number.isInteger(lv) && text && mark.sentence && text.includes(mark.sentence), `${id}/${key}: 印记来源不存在或原句漂移`);
        check(!observed.has(key), `${id}/${key}: 印记条款重复或出现尚未支持的多项产消`);
        observed.set(key, mark);
      }
    }
    for (const skill of pet.skills.filter(s => s.category === '特技')) for (const [index, text] of skill.descriptions[0].entries()) {
      const key = `${skill.id}@${index + 1}`, mark = observed.get(key);
      if (!text.includes('印记') && !mark) continue;
      const matches = [...text.matchAll(/(获得|添加|消耗)(\d+)枚([火风地木冰水雷光暗])印记/g)];
      const [phrase, action, count, element] = matches[0] ?? [];
      check(matches.length === 1 && mark?.sentence?.includes(phrase) && mark.action === (action === '添加' ? '获得' : action)
        && mark.element === element && mark.count === Number(count) && mark.count > 0, `${id}/${key}: 印记目录与同级正文不符`);
    }
    for (const factor of profile.innate) check(factors.has(factor), `${id}: 先天因子不存在 ${factor}`);
    try { dropPools(profile.drops, id); } catch (error) { errors.push(error.message); }
  }
  for (const [pool, ids] of Object.entries(builds.pools)) for (const id of ids) check(factors.has(id), `${pool}: 学习因子不存在 ${id}`);
  for (const enemy of batch.enemies) if (enemy.levels.length) check(!!batch['enemy-break'].enemies[enemy.id], `${enemy.id}: 缺少架势记录`);
  const bond = batch.bond;
  check(!!bond?.source && Array.isArray(bond.levels) && bond.levels.length === 10, '牵绊配置缺少来源或档位');
  if (Array.isArray(bond?.levels)) for (const [i, row] of bond.levels.entries()) {
    check(row?.level === i + 1 && Number.isInteger(row.bp) && row.bp > 0 && row.bp <= 10000
      && row.hero && Object.keys(row.hero).length === 4 && [2001, 2003, 2005, 2229].every(k => Number.isInteger(row.hero[k]) && row.hero[k] > 0),
    `牵绊 Lv${i + 1}：档位、比例或固定加成字段异常`);
  }
  const hashes = Object.fromEntries([...files, 'windows', 'effects', 'bond'].map(name => [name, hash(batch[name] ?? null)]));
  const manifest = { schema: 1, wiki: { gameVersion: meta.gameVersion, resourceVersion: meta.resourceVersion, hotfix: meta.hotfix }, client: source,
    batch: hash(hashes), hashes, review };
  return { manifest, errors };
}

// 数组优先用身份键对齐，避免一条新技能令后续所有行看起来都被修改。命中轨道、公式参数等保留顺序。
export function diffBatch(before, after) {
  const changes = [];
  function visit(path, a, b) {
    if (a === b) return;
    if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
      if (Array.isArray(a)) {
        const keys = [['id', 'level'], ['id'], ['level'], ['grade']].find(fields => [a, b].every(list =>
          list.every(row => fields.every(field => row?.[field] != null)) && new Set(list.map(row => fields.map(f => row[f]).join(':'))).size === list.length));
        if (keys) {
          const index = list => Object.fromEntries(list.map(row => [keys.map(f => row[f]).join(':'), row]));
          visit(path, index(a), index(b));
          return;
        }
      }
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) visit(path ? `${path}/${key}` : key, a[key], b[key]);
      return;
    }
    changes.push({ path, kind: a === undefined ? 'added' : b === undefined ? 'removed' : 'changed', before: a, after: b });
  }
  visit('', before, after);
  return changes;
}
