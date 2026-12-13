/**
 * 全量机制审计：用游戏自己的属性表（193 条）当词典，扫所有效果文本，
 * 看哪些属性被文本引用、项目是否读取。输出缺口清单。
 *
 *   npx vite-node scripts/audit-mechanics.ts
 */
import { readFileSync } from "node:fs";

const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, "utf8"));
const clauses: { where: string; text: string }[] = [];

for (const [heroId, hero] of Object.entries(read("hero-skills") as Record<string, { skills: { levels: { description: string }[] }[] }>)) {
  for (const skill of hero.skills) {
    const level = skill.levels[skill.levels.length - 1];
    for (const part of level.description.split(/[。；\n]/)) if (part.trim().length >= 4) clauses.push({ where: `角色 ${heroId}`, text: part.trim() });
  }
}
const collect = (root: unknown, where: string) => {
  const seen = new Set<string>();
  const walk = (value: unknown) => {
    if (typeof value === "string") { if (value.length > 6 && /[%伤害效果弱点架势]/.test(value)) seen.add(value); return; }
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (value && typeof value === "object") for (const item of Object.values(value)) walk(item);
  };
  walk(root);
  for (const text of seen) for (const part of text.split(/[。；\n]/)) if (part.trim().length >= 4) clauses.push({ where, text: part.trim() });
};
collect(read("pet-skills"), "奇波");
collect(read("soulessence"), "灵子");
collect(read("loadout"), "装备");

const attributes = (read("loadout").attributes as { id: string; name: string }[]).filter((attr) => attr.name && attr.name !== "-");
const USED = new Set(["1", "3", "5", "7", "8", "21", "23", "29", "107", "111", "229", "1229", "2229", "231", "51", "52", "53", "54", "55", "56", "57", "58", "59", "60", "125", "127", "129", "131", "133"]);

// 长名字优先，避免「攻击」吃掉「攻击力」
const dictionary = [...attributes].sort((a, b) => b.name.length - a.name.length);

const hits = new Map<string, { attr: { id: string; name: string }; clauses: string[] }>();
for (const clause of clauses) {
  const found = dictionary.find((attr) => attr.name.length >= 2 && clause.text.includes(attr.name));
  if (!found) continue;
  const entry = hits.get(found.id) ?? { attr: found, clauses: [] };
  entry.clauses.push(`${clause.where}｜${clause.text.slice(0, 50)}`);
  hits.set(found.id, entry);
}

const rows = [...hits.values()].sort((a, b) => b.clauses.length - a.clauses.length);
const used = rows.filter((row) => USED.has(row.attr.id));
const missing = rows.filter((row) => !USED.has(row.attr.id));

console.log(`条款 ${clauses.length}｜属性 ${attributes.length}｜项目读取 ${USED.size}`);
console.log(`\n== 文本引用且已建模（${used.length} 个属性）==`);
for (const row of used) console.log(`  ✔ ${row.attr.id.padStart(5)} ${row.attr.name}\t${row.clauses.length}`);

console.log(`\n== 文本引用但项目没读（${missing.length} 个属性）==`);
for (const row of missing) {
  console.log(`  ✘ ${row.attr.id.padStart(5)} ${row.attr.name}\t${row.clauses.length}`);
  for (const sample of [...new Set(row.clauses)].slice(0, 2)) console.log(`      · ${sample}`);
}
