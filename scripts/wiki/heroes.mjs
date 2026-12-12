// 角色维度：loadout.json 的 attributes + heroes，以及 hero-skills.json。
// 单独运行：node scripts/wiki/heroes.mjs [--accept-version]

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DATA_DIR, guardVersion, fetchJson, fetchCatalog, fetchDetail, downloadMedia,
  writeJson, printSummary, parseFlags, parseSourceVersion,
} from './common.mjs';

const flags = parseFlags();
await guardVersion({ acceptVersion: flags.acceptVersion });

const aggregate = await fetchJson('/content/v2/hero-loadout.json');
const catalog = await fetchCatalog('hero');
const catalogById = new Map(catalog.items.map((item) => [item.id, item]));

/* ---------- loadout.json：attributes + heroes ---------- */
const attributes = aggregate.attributes.map(({ id, name, baseId, groupType, section, order }) => ({
  id, name, ratio: false, baseId, groupType, section, order,
}));

const heroes = [];
const heroSkills = {};
const sourceVersions = new Set();
for (const [id, hero] of Object.entries(aggregate.heroes)) {
  const item = catalogById.get(id);
  const detail = await fetchDetail('hero', id);
  const parsed = parseSourceVersion(detail.growthSources?.sourceVersion);
  if (parsed) sourceVersions.add(detail.growthSources.sourceVersion);

  const avatarUrl = item?.image?.url ?? detail.image?.url;
  const avatar = avatarUrl ? await downloadMedia(avatarUrl, 'heroes', id, { ext: '.webp' }) : null;

  heroes.push({
    id: hero.id,
    name: item?.title ?? detail.title,
    profession: hero.profession,
    base: hero.base,
    favorability: hero.favorability,
    grades: hero.grades.map(({ grade, name, description, attributes: gradeAttributes }) => ({ grade, name, description, attributes: gradeAttributes })),
    recommendations: hero.recommendations,
    avatar,
  });

  const skills = [];
  for (const skill of detail.skills ?? []) {
    const icon = skill.image?.url
      ? await downloadMedia(skill.image.url, 'skills', skill.id, { ext: '.png' })
      : null;
    const entry = {
      id: skill.id,
      kind: skill.kind,
      title: skill.title,
      body: skill.body,
      levels: skill.levels.map(({ level, description, cooldownSeconds, energyCost }) => ({ level, description, cooldownSeconds, energyCost })),
    };
    if (icon) entry.icon = icon;
    skills.push(entry);
  }
  heroSkills[id] = {
    name: detail.title,
    category: detail.category,
    tags: detail.tags,
    image: detail.image?.url,
    skills,
    avatar,
  };
}

const loadoutFile = path.join(DATA_DIR, 'loadout.json');
const existing = JSON.parse(await readFile(loadoutFile, 'utf8'));
const beforeHeroIds = existing.heroes.map((h) => h.id);
const nextLoadout = { attributes, heroes, equipment: existing.equipment, entries: existing.entries };
await writeJson(loadoutFile, nextLoadout);
await writeJson(path.join(DATA_DIR, 'hero-skills.json'), heroSkills);

printSummary('角色', beforeHeroIds, heroes.map((h) => h.id));
console.log(`[角色技能] ${Object.keys(heroSkills).length} 名角色`);
console.log(`版本：${[...sourceVersions].join(', ') || '(详情未提供 growthSources)'}`);
