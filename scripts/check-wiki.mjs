// 与 promilia.wiki 的数据对拍：角色（定位 / 名称 / 定弦 / 标签）、装备（名称 / 适用职业）、灵子（名称 / 职业）。
// 用法：node scripts/check-wiki.mjs
// 需要联网（走系统代理即可）。这个脚本只在本地核对，不参与 CI。

import { readFileSync } from "node:fs";

const UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36" };
const loadout = JSON.parse(readFileSync("public/data/loadout.json", "utf8"));
const heroSkills = JSON.parse(readFileSync("public/data/hero-skills.json", "utf8"));
const heroDamage = JSON.parse(readFileSync("public/data/hero-damage.json", "utf8"));
const souls = JSON.parse(readFileSync("public/data/soulessence.json", "utf8"));
const meta = JSON.parse(readFileSync("public/data/meta.json", "utf8"));

const problems = [];
const notes = [];

// 逐动作伤害精度表必须与当前 meta 同版本，避免把不同客户端版本的精确值混进来。
if (heroDamage.gameVersion !== meta.gameVersion || heroDamage.resourceVersion !== meta.resourceVersion) {
  problems.push(
    `hero-damage.json 版本是 ${heroDamage.gameVersion}（资源 ${heroDamage.resourceVersion}），` +
      `public/data/meta.json 是 ${meta.gameVersion}（资源 ${meta.resourceVersion}），请重新抓取。`,
  );
} else {
  notes.push(`hero-damage.json 版本一致（${meta.gameVersion}，资源 ${meta.resourceVersion}）。`);
}

/** 维基详情里的 sourceVersion 形如 CN_PC_1.0.0.30_3217420_NATIVE_CHS：校验国服公测版本号与资源号。 */
const checkedVersions = new Set();
function checkDataset(detail, where) {
  const raw = detail.growthSources?.sourceVersion;
  const match = /CN_PC_([\d.]+)_(\d+)/.exec(raw ?? "");
  if (!match || checkedVersions.has(raw)) return;
  checkedVersions.add(raw);
  const [, version, resource] = match;
  if (version !== meta.gameVersion || resource !== meta.resourceVersion) {
    problems.push(
      `${where}：维基已是 ${version}（资源 ${resource}），public/data/meta.json 还是 ${meta.gameVersion}（资源 ${meta.resourceVersion}）；更新数据前先改 meta。`,
    );
  } else {
    notes.push(`数据版本一致：国服公测 ${version}（资源 ${resource}）`);
  }
}

async function detail(module, id) {
  const res = await fetch(`https://promilia.wiki/content/v2/details/${module}/${id}.json`, { headers: UA });
  if (!res.ok) throw new Error(`${module}/${id}: HTTP ${res.status}`);
  return res.json();
}

/* ---------- 角色 ---------- */
const roleById = new Map(); // 我们的职业 id → 维基 category
for (const hero of loadout.heroes) {
  const wiki = await detail("hero", hero.id);
  checkDataset(wiki, `角色 ${hero.name}`);
  if (wiki.title !== hero.name) problems.push(`角色 ${hero.id}：名称「${hero.name}」vs 维基「${wiki.title}」`);

  const seen = roleById.get(hero.profession);
  if (seen && seen !== wiki.category) {
    problems.push(`职业 id ${hero.profession} 同时对应「${seen}」与「${wiki.category}」（${hero.name}）`);
  } else {
    roleById.set(hero.profession, wiki.category);
  }

  const wikiGrades = wiki.heroProfile?.grades ?? [];
  if (wikiGrades.length !== hero.grades.length) {
    problems.push(`${hero.name}：定弦 ${hero.grades.length} 档 vs 维基 ${wikiGrades.length} 档`);
  } else {
    for (const [i, grade] of wikiGrades.entries()) {
      if (hero.grades[i].grade !== grade.grade) problems.push(`${hero.name}：第 ${i + 1} 档 id ${hero.grades[i].grade} vs ${grade.grade}`);
      if (hero.grades[i].name !== grade.title) problems.push(`${hero.name} 定弦 ${grade.grade}：名称「${hero.grades[i].name}」vs「${grade.title}」`);
      if (hero.grades[i].description.trim() !== (grade.description ?? "").trim()) {
        problems.push(`${hero.name} 定弦 ${grade.grade}：描述与维基不一致`);
      }
    }
  }

  const ourTags = heroSkills[hero.id]?.tags ?? [];
  const missing = (wiki.tags ?? []).filter((tag) => !ourTags.includes(tag) && tag !== "无");
  if (missing.length) problems.push(`${hero.name}：技能标签缺 ${JSON.stringify(missing)}`);
}
notes.push(`职业 id → 名称（维基）：${JSON.stringify(Object.fromEntries([...roleById].sort()))}`);

/* ---------- 装备 ---------- */
const equipProfessions = {};
for (const item of loadout.equipment) {
  const wiki = await detail("equipment", item.id);
  checkDataset(wiki, `装备 ${item.name}`);
  if (wiki.title !== item.name) problems.push(`装备 ${item.id}：名称「${item.name}」vs「${wiki.title}」`);
  const profession = (wiki.attributes ?? []).find((a) => a.label === "适用职业")?.value ?? "(无)";
  equipProfessions[profession] = (equipProfessions[profession] ?? 0) + 1;
  if (profession !== item.professionName) {
    problems.push(`${item.name}(${item.id})：适用职业「${item.professionName}」vs「${profession}」`);
  }
}
notes.push(`装备适用职业：${JSON.stringify(equipProfessions)}`);

/* ---------- 灵子 ---------- */
for (const [id, soul] of Object.entries(souls.items)) {
  const wiki = await detail("soulessence", id);
  if (wiki.title !== soul.name) problems.push(`灵子 ${id}：名称「${soul.name}」vs「${wiki.title}」`);
  if (wiki.category !== soul.profession) problems.push(`${soul.name}(${id})：职业「${soul.profession}」vs「${wiki.category}」`);
}

console.log(`对拍：角色 ${loadout.heroes.length}、装备 ${loadout.equipment.length}、灵子 ${Object.keys(souls.items).length}`);
for (const note of notes) console.log("- " + note);
console.log(`问题 ${problems.length} 条`);
for (const line of problems.slice(0, 60)) console.log("  ✗ " + line);
process.exitCode = problems.length ? 1 : 0;
