// 角色维度：loadout.json 的 attributes + heroes，hero-skills.json，以及按动作拆分的 hero-damage.json。
// hero-damage.json 保留维基的逐动作 damagePercent（2 位）与命中窗口；正文只有 1 位小数，
// 精确值通常落在正文没写的隐藏子组里，暂不改变现有单段解析，先作为本地精度基线。
// 单独运行：node scripts/wiki/heroes.mjs [--accept-version]

import { readFile } from 'node:fs/promises';
import { collectFormTracks, writeFormTracks } from './form-tracks.mjs';
import { writeGifts } from './gifts.mjs';
import path from 'node:path';
import {
  DATA_DIR, guardVersion, fetchJson, fetchCatalog, fetchDetail, downloadMedia,
  writeJson, printSummary, parseFlags, parseSourceVersion,
} from './common.mjs';

const flags = parseFlags();
const version = await guardVersion({ acceptVersion: flags.acceptVersion });

const aggregate = await fetchJson('/content/v2/hero-loadout.json');
const catalog = await fetchCatalog('hero');
const catalogById = new Map(catalog.items.map((item) => [item.id, item]));

/** 把维基的逐动作伤害组压成适合本地计算/对照的紧凑表（保留精确 damagePercent 与命中窗口）。 */
function compactDamageGroups(level) {
  const details = level?.breakInfo?.damageDetails;
  const groups = details?.groups ?? [];
  if (!groups.length) return null;
  return {
    notice: details.notice ?? '',
    groups: groups.map((group) => {
      const windows = (group.nativeEvidence?.formWindows ?? []).map((window) => [
        window.startFrame,
        window.frameCount,
        window.hitFrame,
        window.hitCount,
        window.condition,
      ]);
      const windowHitCount = windows.reduce((sum, window) => sum + (window[3] ?? 0), 0);
      const confirmedHits = (group.hits ?? []).reduce((sum, hit) => sum + (hit.count ?? 0), 0);
      return {
        i: group.index,
        n: (group.names ?? []).join('|') || group.actionLabel || '',
        a: group.actionLabel,
        s: group.actionSkillId,
        el: group.sourceIds?.[0] ? Number(group.sourceIds[0]) : null,
        r: typeof group.damagePercent === 'number' ? group.damagePercent : null,
        t: group.damageText ?? '',
        y: group.damageType,
        e: group.damageElementalType,
        b: group.basis,
        st: group.nativeEvidence?.state ?? '',
        h: windowHitCount || confirmedHits,
        w: windows,
      };
    }),
  };
}

/* ---------- loadout.json：attributes + heroes ---------- */
const attributes = aggregate.attributes.map(({ id, name, baseId, groupType, section, order }) => ({
  id, name, ratio: false, baseId, groupType, section, order,
}));

const heroes = [];
const heroSkills = {};
const heroDamage = {};
const formTracks = {};
const giftProfiles = [];
const sourceVersions = new Set();
for (const [id, hero] of Object.entries(aggregate.heroes)) {
  const item = catalogById.get(id);
  const detail = await fetchDetail('hero', id);
  const { sourcePackageVersion, gifts } = detail.heroProfile ?? {};
  giftProfiles.push({ id, title: detail.title, profession: hero.profession, heroProfile: { sourcePackageVersion, gifts } });
  collectFormTracks(formTracks, detail, version.resourceVersion);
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
  const damageSkills = {};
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

    const damageLevels = {};
    for (const level of skill.levels ?? []) {
      const compact = compactDamageGroups(level);
      if (compact) damageLevels[String(level.level)] = compact;
    }
    if (Object.keys(damageLevels).length) {
      damageSkills[skill.id] = { title: skill.title, kind: skill.kind, levels: damageLevels };
    }
  }
  heroSkills[id] = {
    name: detail.title,
    category: detail.category,
    tags: detail.tags,
    image: detail.image?.url,
    skills,
    avatar,
  };
  heroDamage[id] = { name: detail.title, skills: damageSkills };
}

await writeGifts(giftProfiles, version.resourceVersion);

const loadoutFile = path.join(DATA_DIR, 'loadout.json');
const existing = JSON.parse(await readFile(loadoutFile, 'utf8'));
const beforeHeroIds = existing.heroes.map((h) => h.id);
const nextLoadout = { attributes, heroes, equipment: existing.equipment, entries: existing.entries };
await writeJson(loadoutFile, nextLoadout);
await writeJson(path.join(DATA_DIR, 'hero-skills.json'), heroSkills);
// 维基逐段数值运行时已不读取：转储写到 data-wiki/ 供对照与属性结构生成，public/data 只留 schema。
await writeJson(path.join(DATA_DIR, '..', '..', 'data-wiki', 'hero-damage.json'), {
  schema: 1,
  source: 'https://promilia.wiki',
  gameVersion: version.gameVersion,
  resourceVersion: version.resourceVersion,
  note: 'r=damagePercent(%); st=confirmed/raw; h=hit count; w=[startFrame,frameCount,hitFrame,hitCount,condition]',
  heroes: heroDamage,
});
writeFormTracks(formTracks, version.resourceVersion);
await writeJson(path.join(DATA_DIR, 'hero-damage.json'), {
  schema: 2,
  source: 'https://promilia.wiki',
  gameVersion: version.gameVersion,
  resourceVersion: version.resourceVersion,
  note: '只保留 schema 与版本信息；逐段数值、段名与分组来自本地客户端导出（hero-damage-local / hero-element-names / hero-skill-tree / hero-element-attrs）。',
  heroes: {},
});

printSummary('角色', beforeHeroIds, heroes.map((h) => h.id));
console.log(`[角色技能] ${Object.keys(heroSkills).length} 名角色`);
console.log(`[角色伤害配置] ${Object.keys(heroDamage).length} 名角色`);
console.log(`版本：${[...sourceVersions].join(', ') || '(详情未提供 growthSources)'}`);
