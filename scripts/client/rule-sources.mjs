// 离线索引按来源 ID + 档位去重。正文拆句只用于定位证据，不作为运行时触发规则。
import { createHash } from 'node:crypto';

export function ruleSources(batch) {
  const records = new Map();
  const add = (key, text, fields, owner) => {
    const signature = JSON.stringify([text, fields]);
    const old = records.get(key);
    if (old) {
      if (old.signature !== signature) throw Error(`同档规则来源冲突 ${key}：${old.owners[0]} / ${owner}`);
      if (!old.owners.includes(owner)) old.owners.push(owner);
      return;
    }
    const clauses = text.split(/[。；\n]+/).map(s => s.trim()).filter(Boolean);
    records.set(key, { key, clauses, fields, owners: [owner], signature });
  };
  const { loadout, soulessence } = batch;
  for (const [hero, data] of Object.entries(batch['hero-skills'])) for (const skill of data.skills) {
    for (const row of skill.levels) add(`skill:${skill.id}:${row.level}`, row.description,
      [skill.kind, skill.title, row.energyCost, row.cooldownSeconds], hero);
  }
  for (const hero of loadout.heroes) for (const row of hero.grades) {
    add(`grade:${hero.id}:${row.grade}`, row.description, [row.name, row.attributes], hero.id);
  }
  for (const item of loadout.equipment) for (const set of item.set?.effects ?? []) {
    add(`set:${set.id}:${set.pieces}`, set.description, [set.name, set.conditional, set.attributes], item.id);
  }
  const owners = new Map();
  for (const equipment of loadout.equipment) for (const ref of equipment.entries) {
    const items = owners.get(ref.id) ?? new Set();
    items.add(equipment.id);
    owners.set(ref.id, items);
  }
  for (const [id, item] of Object.entries(soulessence.items)) if (item.skill) {
    const items = owners.get(item.skill.id) ?? new Set();
    items.add(id);
    owners.set(item.skill.id, items);
    for (const row of item.skill.levels) add(`entry:${item.skill.id}:${row.level}`, row.description,
      [item.skill.title, true, {}], id);
  }
  for (const row of loadout.entries) for (const owner of owners.get(row.id) ?? ['unlinked']) {
    add(`entry:${row.id}:${row.level}`, row.description, [row.name, row.conditional, row.attributes], owner);
  }
  const builds = batch['pet-builds'];
  for (const [pet, profile] of Object.entries(builds.pets)) for (const t of profile.traits) add(`trait:${t.id}:1`, t.body, [t.title], pet);
  for (const factor of builds.factors) add(`factor:${factor.id}:1`, factor.description,
    [factor.name, factor.static, factor.unresolved, factor.attributes, factor.rarity, factor.talentDnaType], factor.id);
  for (const [pet, data] of Object.entries(batch['pet-skills'])) for (const skill of data.skills) {
    if (skill.descriptions.length !== 1 || !skill.descriptions[0]?.length) throw Error(`奇波技能描述轨道变化 ${pet}/${skill.id}`);
    for (const [i, text] of skill.descriptions[0].entries()) add(`pet:${skill.id}:${i + 1}`, text,
      [skill.title, skill.category, skill.cooldown], pet);
  }
  return records;
}

// 单独保存于构建脚本目录，不把数千档指纹打进页面。变化必须按档位复核，刷新数据清单不会顺带放行。
export function ruleLock(records) {
  const groups = {};
  for (const [key, record] of records) {
    const at = key.lastIndexOf(':'), group = key.slice(0, at), level = key.slice(at + 1);
    const levels = groups[group] ??= {};
    levels[level] = createHash('sha256').update(record.signature).update(JSON.stringify([...record.owners].sort())).digest('base64url').slice(0, 22);
  }
  return Object.fromEntries(Object.keys(groups).sort().map(id => [id, groups[id]]));
}

export function ruleChanges(before, after) {
  const changes = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[id] ?? {}, b = after[id] ?? {};
    for (const level of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (a[level] === b[level]) continue;
      changes.push({ key: `${id}:${level}`, kind: !a[level] ? '新增' : !b[level] ? '移除' : '变化' });
    }
  }
  return changes;
}
