import { skillEntryText } from './build-soulessence.mjs';
import { identicalIds } from './roster.mjs';

export function buildEquipment(table, pairs) {
  const attrs = new Map(table('battleInfo').map(r => [r.get_attrVal, r]));
  const quality = table('accessoryQuality').map(r => {
    const increase = Number(r.get_value) / 10000;
    return { grade: Number(r.get_id), name: r.get_name, increase, multiplier: 1 + increase };
  }).sort((a,b)=>a.grade-b.grade);
  if(!quality.length||quality.some((q,i)=>q.grade!==i+1||!q.name||!Number.isFinite(q.increase)||q.increase<0||i&&q.increase<quality[i-1].increase))throw Error('装备品质缺档或成长异常');
  const effects = {}, entries = [], known = new Set();
  for (const row of table('skillEntry').filter(r => r.get_skillType === '1')) {
    const id = row.get_skillEntryId, level = Number(row.get_skillLv), key = `${id}:${level}`;
    if (known.has(key) || !Number.isInteger(level) || level < 1) throw Error(`装备词条档位异常 ${key}`);
    known.add(key);
    const { description: text, slots } = skillEntryText(row);
    const attributes = pairs(row.get_mainAttr), conditional = row.get_skillId !== '0';
    if (conditional) effects[key] = slots;
    // 结构化数值优先于显示文本（超限会心率一级实际 175 基点，说明参数只保留三位小数）。
    const description = id === '1008' ? text.replace(/[\d.]+%/, `${attributes[231] / 100}%`) : text;
    entries.push({ id, level, name: row.get_skillName, description, attributes, conditional });
  }
  const staticAttrs = new Map(table('skillsubAttrup').map(r => [r.get_id, r.get_attributeList]));
  const sets = {};
  for (const row of table('accessorySet')) {
    const links = pairs(row.get_skill);
    const raw = staticAttrs.get(String(links[2]));
    if (!raw || !links[4] || Object.keys(links).length!==2 || sets[row.get_id]) throw Error(`套装关联缺失 ${row.get_id}`);
    const attributes = Object.fromEntries(raw.split('|').map(part => {
      const [id, n] = part.split('#');
      if (!attrs.has(id) || !Number.isFinite(Number(n))) throw Error(`套装属性错误 ${part}`);
      return [id, Number(n)];
    }));
    const description = Object.entries(attributes).map(([key, n]) => {
      const attr = attrs.get(key);
      return `${attr.get_name}提高${attr.get_isRatio === '1' ? `${n / 100}%` : `${n}点`}。`;
    }).join('');
    sets[row.get_id] = { name: row.get_name, pair: String(links[2]), full: String(links[4]), attributes, description };
  }
  const mainRows = table('accessoryMain'), levels = table('accessory-level'), stars = table('accessoryUpgrade');
  const refs = table('accessory-entry');
  const items = {};
  for (const row of table('accessory')) {
    const id = row.get_id, slot = Number(row.get_type);
    const upgrades = levels.filter(r => r.get_accessoryId === id).sort((a,b)=>a.get_level-b.get_level);
    const maxLevel = Math.max(...upgrades.map(r => Number(r.get_level)));
    const grades=stars.filter(r=>r.get_rarity===row.get_rarity).map(r=>Number(r.get_grade)).sort((a,b)=>a-b);
    const maxStar = grades.length;
    if (items[id] || !Number.isFinite(maxLevel) || !Number.isFinite(maxStar) || row.get_position !== '0' ||
      ![1,2,3,4,5].includes(slot)||!maxStar||grades.some((g,i)=>g!==i+1)||
      upgrades.some((r,i) => +r.get_slot!==slot||+r.get_level!==i||r.get_rarity!==row.get_rarity) || (row.get_setId !== '0' && !sets[row.get_setId])) throw Error(`装备关联异常 ${id}`);
    const main = [];
    for (const group of [row.get_mainAttr, row.get_elementAttr]) {
      if (group === '0') continue;
      const list = mainRows.filter(r => r.get_groupId === group);
      if (!list.length) throw Error(`缺少装备主属性 ${id}/${group}`);
      for (const key of new Set(list.map(r => r.get_mainAttrId))) {
        const curve = list.filter(r => r.get_mainAttrId === key).sort((a, b) => a.get_level - b.get_level);
        const battleInfo = /^\[(\d+)\]$/.exec(curve[0].get_battleInfo)?.[1], attr = attrs.get(battleInfo);
        if (!attr || curve.length !== maxLevel + 1 || curve.some((r, i) => Number(r.get_level) !== i ||
          r.get_battleInfo !== `[${battleInfo}]` || !Number.isFinite(Number(r.get_value)))) throw Error(`主属性缺档 ${id}/${key}`);
        main.push({ id: group === row.get_elementAttr ? `element-${key}` : key, name: attr.get_name,
          battleInfo, ratio: attr.get_isRatio === '1', values: curve.map(r => Number(r.get_value)) });
      }
    }
    const unlocked = refs.filter(r => r.get_groupId === row.get_subAttr).map(r => ({
      id: r.get_skillId, level: Number(r.get_skillLv), star: Number(r.get_star),
    })).sort((a, b) => a.star - b.star);
    if (!main.length||new Set(main.map(m=>m.id)).size!==main.length||![0,1].includes(unlocked[0]?.star)||unlocked.at(-1)?.star !== maxStar ||
      unlocked.some((r,i) => r.star!==i+unlocked[0].star||!known.has(`${r.id}:${r.level}`))) throw Error(`主属性或升星词条缺失 ${id}`);
    items[id] = { name: row.get_name, slot, maxLevel, maxStar, rarityLabel: `${Number(row.get_rarity) + 1}星`,
      setId: row.get_setId, main, entries: unlocked };
  }
  identicalIds('装备',Object.keys(items),table('accessory').map(r=>r.get_id));
  identicalIds('装备套装',Object.keys(sets),[...new Set(Object.values(items).map(t=>t.setId).filter(k=>k!=='0'))]);
  for(const {id,level} of entries)if(level>1&&!known.has(`${id}:${level-1}`))throw Error(`装备词条缺档 ${id}:${level-1}`);
  return { items, quality, sets, entries, effects };
}
