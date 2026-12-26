import { createHash } from 'node:crypto';

/** 逐批校验，不读取其他工作树或当前生产目录。 */
export function checkClientEffects(shared, souls) {
  const errors = [];
  if (!shared?.gear || !shared.soulEffects) return ['缺少客户端装备和灵子共用规则'];
  if (shared.version !== souls.version || createHash('sha256').update(JSON.stringify(souls)).digest('hex') !== shared.soulHash) {
    errors.push('soulessence: 客户端灵子版本或内容不匹配');
  }
  let badStars = false;
  for (const [id, item] of Object.entries(souls.items)) {
    if (!Array.isArray(item.skill?.levels) || item.skill.levels.length !== souls.maxStar || !item.skill.levels.every((row, i) => row.level === i + 1)) {
      errors.push(`${id}: 灵子星级缺失、重复或乱序`);
      badStars = true;
    }
  }
  if (badStars) return errors;
  const loadout = clientGear(shared.gear);
  try {
    const { levels } = compileEffectValues(loadout, souls);
    const expected = { ...shared.soulEffects, ...shared.gear.effects };
    for (const key of new Set([...Object.keys(expected), ...Object.keys(levels)])) {
      if (JSON.stringify(expected[key]) !== JSON.stringify(levels[key])) errors.push(`${key}: 客户端参数与说明不一致`);
    }
  } catch (error) { errors.push(error.message); }
  return errors;
}

export function clientGear(gear) {
  return { entries: gear.entries, equipment: Object.values(gear.items).map(item => {
    const set = gear.sets[item.setId];
    return { entries: item.entries, set: set && { effects: [{ id: set.full, pieces: 4, description: set.fullDescription }] } };
  }) };
}

/** 纯编译步骤：离线候选批次、变异测试与生产生成共用，不访问文件或更改源数据。 */
export function compileEffectValues(loadout, souls, originals) {
  const levels = {}, units = {}, templates = {};
  const digest = createHash('sha256');
  function record(id, level, text, check = false) {
    const slotUnits = [];
    const values = [];
    const template = text.replace(/([\d.]+)(%|点)/g, (_, n, unit) => {
      slotUnits.push(unit === '%' ? 'bp' : 'flat');
      values.push(unit === '%' ? Math.round(Number(n) * 100) : Number(n));
      return `#${unit}`;
    });
    const key = `${id}:${level}`;
    if (check && originals) {
      const raw = originals.get(key);
      if (!raw || raw.length !== values.length) throw Error(`${key} 参数数量不匹配`);
      const normalized = raw.map(v => v.endsWith('%') ? Math.round(parseFloat(v) * 100)
        : slotUnits[0] === 'bp' ? Math.round(Number(v) * 10000) : Number(v));
      if (normalized.sort().join() !== [...values].sort().join()) throw Error(`${key} 客户端数值不同`);
    }
    if (templates[id] && templates[id] !== template) throw Error(`${key} 描述结构变化，请重新核对触发条件`);
    if (levels[key] || !values.length || values.some(v => !Number.isFinite(v))) throw Error(`无效效果 ${key}`);
    templates[id] = template;
    units[id] = slotUnits;
    levels[key] = values;
    digest.update(key).update(text);
  }
  for (const item of Object.values(souls.items)) {
    const { id, levels } = item.skill;
    if (levels.length !== souls.maxStar || !levels.every((lv, i) => lv.level === i + 1)) throw Error(`${id} 灵子星级缺失、重复或乱序`);
    for (const lv of levels) {
      record(id, lv.level, lv.description, true);
    }
  }
  const used = new Set(loadout.equipment.flatMap(e => e.entries.map(r => r.id)));
  for (const e of loadout.entries) if (used.has(e.id) && e.conditional) record(e.id, e.level, e.description);
  const sets = new Map(loadout.equipment.flatMap(e => e.set?.effects.map(s => [s.id, s]) ?? []));
  for (const e of sets.values()) if (e.pieces === 4) record(e.id, e.pieces, e.description);
  return { source: { version: souls.version, sha256: digest.digest('hex') }, units, levels };
}
