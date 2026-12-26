export function attributeList(text) {
  if (!text) return {};
  const attrs = {};
  for (const item of text.split('|')) {
    const [id, n] = item.split('#');
    if (!/^\d+$/.test(id) || !n || !Number.isFinite(Number(n)) || id in attrs) throw Error(`属性列表非法 ${item}`);
    attrs[id] = Number(n);
  }
  return attrs;
}

export function combatLimits(table, cn) {
  const reference = new Map(cn.table('battle_info').rows.map(row=>[String(row.attrVal),row]));
  const annotations = cn.table('common_annotation');
  const limits = {};
  let overloadCritical;
  for (const row of table('battleInfo')) {
    const id = row.get_attrVal, ref = reference.get(id);
    if (!ref || ['attrID','useMininumValue','minimumValue','useMaximumValue','maximumValue','infoDesc','isObsolete'].some(k=>String(ref[k])!==row[`get_${k}`])
      || `[${ref.attrGroup}]`!==row.get_attrGroup) throw Error(`战斗属性分组或上下限不一致 ${id}`);
    reference.delete(id);
    if (ref.isObsolete) continue;
    if (ref.useMininumValue || ref.useMaximumValue) limits[id] = [ref.useMininumValue?ref.minimumValue:null,ref.useMaximumValue?ref.maximumValue:null];
    if (id==='231') {
      const annotation=annotations.rows.find(a=>a.id===ref.infoDesc);
      const desc=annotations.texts['zh-CN'][annotation?.Desc];
      overloadCritical=Number(/超限伤害变为([\d.]+)倍/.exec(desc)?.[1]);
    }
  }
  if (reference.size || !(overloadCritical>1)) throw Error('战斗属性或超限会心说明缺失');
  return {limits,overloadCritical};
}

export function buildGrowth(table, templates, heroes, pets) {
  const attributes = table('battleInfo').filter(r => r.get_isObsolete === 'false').map(r => {
    const group = /^\[(\d+)\|(\d+)\]$/.exec(r.get_attrGroup);
    return { id: r.get_attrVal, name: r.get_name, ratio: r.get_isRatio === '1', baseId: group?.[1] ?? null,
      groupType: Number(group?.[2] ?? 0), section: Number(r.get_showType), order: Number(r.get_sort) };
  });
  const levels = new Map(table('template-hero').map(r => [`${r.get_type}:${r.get_level}`, r.get_baseAttribute]));
  function values(key, ids) {
    const row = templates.get(key);
    return Object.fromEntries(ids.map(id => {
      const n = row?.[id];
      if (!n || !Number.isFinite(Number(n))) throw Error(`模板缺少属性 ${key}/${id}`);
      return [id, Number(n)];
    }));
  }
  const heroIds = ['1', '3', '5', '7', '8', '229', '230', '231'];
  const petIds = ['5', '1', '3', '7', '230', '229'];
  const curve = (select, ids) => Array.from({ length: 100 }, (_, i) => values(select(i + 1), ids));
  const heroBase = {}, heroLevels = {}, petBase = {};
  for (const h of heroes) {
    const type = h.get_levelUpType;
    heroBase[h.get_id] = { type, attributes: values(h.get_propertyId, heroIds) };
    // 51 级开始使用突破后的模板键，不能用起始键逐级递增，也不重复加突破数值。
    heroLevels[type] ??= curve(lv => levels.get(`${type}:${lv}`), heroIds);
  }
  for (const p of pets) petBase[p.get_id] = values(p.get_id, petIds);
  const petLevels = curve(lv => String(5001000 + lv), petIds);
  const bond = table('petFavorability').map(r => ({ level: Number(r.get_level), bp: Number(r.get_levelEffect), hero: attributeList(r.get_levelEffectHero) }));
  if (bond.length !== 10 || bond.some((r, i) => r.level !== i + 1 || !r.bp || ![2001, 2003, 2005, 2229].every(id => r.hero[id] > 0))) throw Error('奇波牵绊配置不完整');
  if (attributes.length !== 193 || new Set(attributes.map(r => r.id)).size !== attributes.length) throw Error('战斗属性目录变化');
  return { attributes, heroBase, heroLevels, petBase, petLevels, bond };
}
