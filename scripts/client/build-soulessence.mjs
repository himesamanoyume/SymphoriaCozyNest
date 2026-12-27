import { identicalIds } from './roster.mjs';

// 「药草大丰收」等词条的正文先用 {1} 再用 {0}。规则按正文顺序读取，不按参数下标排序。
export function skillEntryText(entry) {
  const params = entry.get_skillParam.slice(1, -1).split('|');
  const used = new Set();
  const description = entry.get_skillDesc.replace(/<\/?color(?:=#[\da-f]+)?>/gi, '').replace(/\{(\d+)\}/g, (match, i, offset, text) => {
    const raw = params[i];
    if (!/^\d+(?:\.\d+)?%?$/.test(raw)) throw Error(`词条参数错误 ${entry.get_id}/${i}`);
    used.add(i);
    const n = parseFloat(raw);
    if (text.slice(offset + match.length).startsWith('点')) return String(n);
    return `${Math.round(n * (raw.endsWith('%') ? 100 : 10000)) / 100}%`;
  });
  if (used.size !== params.length || /[{}<>]/.test(description)) throw Error(`词条未完整解析 ${entry.get_id}`);
  // 高等级装备额外效果还有直接写在正文中的常数。
  const slots = [...description.matchAll(/([\d.]+)(%|点)/g)].map(([, n, unit]) => unit === '%' ? Math.round(Number(n) * 100) : Number(n));
  return { description, slots };
}

// 只读同一批正式导出。等级属性与技能星级各有自己的索引。
export function buildSoulessence(table, version) {
  const attrs = new Map(table('battleInfo').map(r => [r.get_attrVal, r]));
  const values = new Map(table('soulessence-value').map(r => [r.get_id, r.get_baseAttribute]));
  const ranks = table('soulessenceRank');
  const grades = table('soulessenceGrade');
  const skills=table('skillEntry');
  const entries = new Map(skills.map(r => [`${r.get_skillEntryId}:${r.get_skillLv}`, r]));
  if(entries.size!==skills.length||skills.some(r=>!['1','2'].includes(r.get_skillType)))throw Error('技能词条重复或类型未识别');
  const professions = ['全职业通用', '爆发', '破坏', '猛攻', '增幅', '赋予'];
  const items = {}, effects = {};
  for (const soul of table('soulessence')) {
    const id = soul.get_id, profession = professions[Number(soul.get_validProfession)];
    const limits = ranks.filter(r => r.get_relatedId === id).sort((a,b)=>a.get_rank-b.get_rank);
    const maxLevel = Math.max(...limits.map(r => Number(r.get_rankLevelLimit)));
    if (items[id] || !profession || maxLevel !== 100 || limits.some((r,i) => +r.get_rank!==i+1 || !(+r.get_rankLevelLimit>(i?+limits[i-1].get_rankLevelLimit:0)) || r.get_rankUpAttributeAll || r.get_rankUpAttribute)) {
      throw Error(`灵子成长或突破表发生变化 ${id}`);
    }
    const base = { 1: [], 3: [], 5: [] };
    let substat;
    for (let lv = 1; lv <= maxLevel; lv++) {
      const raw = values.get(`${soul.get_attribute}${String(lv).padStart(3, '0')}`);
      const row = new Map(raw?.split('|').map(pair => pair.split('#')));
      if (row.size !== 4) throw Error(`灵子属性缺失 ${id}/${lv}`);
      for (const key of Object.keys(base)) {
        const n = Number(row.get(key));
        if (!Number.isFinite(n) || n < 0) throw Error(`灵子基础属性错误 ${id}/${lv}/${key}`);
        base[key].push(n);
        row.delete(key);
      }
      const [[key, value]] = row;
      const attr = attrs.get(key);
      if (!attr || !Number.isFinite(Number(value)) || (substat && substat.id !== key)) throw Error(`灵子副属性错误 ${id}/${lv}`);
      substat ??= { id: key, name: attr.get_name, ratio: attr.get_isRatio === '1', values: [] };
      substat.values.push(Number(value));
    }
    const stars = grades.filter(r => r.get_soulessenceId === id).sort((a, b) => Number(a.get_grade) - Number(b.get_grade));
    const skillId = stars[0]?.get_skillId;
    if (stars.length !== 5) throw Error(`灵子星档缺失 ${id}`);
    const levels = stars.map((row, index) => {
      const level = index + 1, key = `${skillId}:${level}`;
      const entry = entries.get(key);
      if (Number(row.get_grade) !== index || Number(row.get_skillLv) !== level || row.get_skillId !== skillId ||
        entry?.get_skillId !== skillId || entry.get_skillType!=='2' || !entry.get_skillDesc || entry.get_mainAttr !== '[]' || effects[key]) throw Error(`灵子技能错位 ${id}/${key}`);
      const { description, slots } = skillEntryText(entry);
      effects[key] = slots;
      return { level, description };
    });
    items[id] = { name: soul.get_name, rarity: Number(soul.get_rarity), profession, icon: `/data/media/soulessence/${id}.webp`,
      maxLevel, base, substat, skill: { id: skillId, title: entries.get(`${skillId}:1`).get_skillName, levels } };
  }
  identicalIds('灵子突破',Object.keys(items),[...new Set(ranks.map(r=>r.get_relatedId))]);
  identicalIds('灵子星级',Object.keys(items),[...new Set(grades.map(r=>r.get_soulessenceId))]);
  identicalIds('灵子技能',Object.keys(effects),skills.filter(r=>r.get_skillType==='2').map(r=>`${r.get_skillEntryId}:${r.get_skillLv}`));
  return { catalog: { version, maxStar: 5, items }, effects };
}
