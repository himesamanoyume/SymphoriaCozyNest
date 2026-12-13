/**
 * 全量机制审计：把 wiki/客户端导出里的所有效果文本拆成条款，按机制分类，
 * 再标注项目里是否有对应实现。输出只用于找缺口，不参与运行时。
 *
 *   npx vite-node scripts/audit-mechanics.ts
 */
import { readFileSync } from "node:fs";

const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, "utf8"));

type Source = { where: string; text: string };

const corpus: Source[] = [];

// 1) 角色技能：每个技能最高等级的描述
for (const [heroId, hero] of Object.entries(read("hero-skills") as Record<string, { name: string; skills: { id: string; title: string; levels: { level: number; description: string }[] }[] }>)) {
  for (const skill of hero.skills) {
    const level = skill.levels[skill.levels.length - 1];
    corpus.push({ where: `角色 ${heroId}/${skill.title}`, text: level.description });
  }
}

// 2) 奇波技能
const pets = read("pet-skills") as Record<string, unknown>;
const petTexts: string[] = [];
const walkPet = (value: unknown, path: string) => {
  if (typeof value === "string") { if (value.length > 6 && /[%伤害效果]/.test(value)) petTexts.push(value); return; }
  if (Array.isArray(value)) { value.forEach((item, index) => walkPet(item, `${path}[${index}]`)); return; }
  if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) walkPet(item, `${path}.${key}`);
};
walkPet(pets, "pet");
for (const text of new Set(petTexts)) corpus.push({ where: "奇波技能", text });

// 3) 灵子
const souls = read("soulessence") as Record<string, unknown>;
const soulTexts: string[] = [];
const walkSoul = (value: unknown) => {
  if (typeof value === "string") { if (value.length > 6 && /[%伤害效果]/.test(value)) soulTexts.push(value); return; }
  if (Array.isArray(value)) { value.forEach(walkSoul); return; }
  if (value && typeof value === "object") for (const item of Object.values(value)) walkSoul(item);
};
walkSoul(souls);
for (const text of new Set(soulTexts)) corpus.push({ where: "灵子", text });

// 4) 装备（主属性/副属性/套装）
const loadout = read("loadout") as Record<string, unknown>;
const gearTexts: string[] = [];
const walkGear = (value: unknown) => {
  if (typeof value === "string") { if (value.length > 8 && /[%伤害效果]/.test(value)) gearTexts.push(value); return; }
  if (Array.isArray(value)) { value.forEach(walkGear); return; }
  if (value && typeof value === "object") for (const item of Object.values(value)) walkGear(item);
};
walkGear(loadout);
for (const text of new Set(gearTexts)) corpus.push({ where: "装备", text });

// 拆条款
const clauses: { where: string; text: string }[] = [];
for (const source of corpus) {
  for (const part of source.text.split(/[。；\n]/)) {
    const text = part.trim();
    if (text.length >= 4) clauses.push({ where: source.where, text });
  }
}

const CATEGORIES: { key: string; test: RegExp; impact: "伤害" | "功能" }[] = [
  { key: "增伤", test: /造成的伤害(提高|提升|增加|降低|减少)|伤害(提高|提升|增加|降低|减少)|增伤|伤害加成/, impact: "伤害" },
  { key: "易伤/受到伤害", test: /受到的?伤害(提高|提升|增加|降低|减少)|受到伤害|易伤/, impact: "伤害" },
  { key: "攻击力", test: /攻击力(提高|提升|增加|降低|减少)|攻击力\s*[+＋-]/, impact: "伤害" },
  { key: "防御力", test: /防御力(提高|提升|增加|降低|减少)/, impact: "伤害" },
  { key: "生命上限", test: /生命值?上限(提高|提升|增加)/, impact: "伤害" },
  { key: "暴击", test: /暴击率|暴击伤害/, impact: "伤害" },
  { key: "穿透", test: /穿透/, impact: "伤害" },
  { key: "抗性", test: /抗性/, impact: "伤害" },
  { key: "属性伤害", test: /[火风地木冰水雷光暗]属性伤害|全属性伤害/, impact: "伤害" },
  { key: "超限", test: /超限/, impact: "伤害" },
  { key: "印记", test: /印记/, impact: "伤害" },
  { key: "真实伤害", test: /真实伤害/, impact: "伤害" },
  { key: "额外伤害", test: /额外(造成|触发)?[^。]{0,8}伤害|追加伤害|引爆|绽放|追击|连携/, impact: "伤害" },
  { key: "护盾", test: /护盾/, impact: "功能" },
  { key: "治疗", test: /治疗|恢复[^。]{0,6}生命|回复[^。]{0,6}生命/, impact: "功能" },
  { key: "能量/蓄能", test: /能量|蓄能|星决蓄能/, impact: "功能" },
  { key: "控制", test: /冻结|眩晕|减速|禁锢|击飞|击退/, impact: "功能" },
  { key: "架势", test: /架势/, impact: "功能" },
  { key: "冷却", test: /冷却|充能/, impact: "功能" },
  { key: "叠层", test: /[0-9一二三四五六七八九十]+层|叠加|叠满/, impact: "伤害" },
  { key: "持续/周期", test: /持续\s*[0-9一二三四五六七八九十]+|每\s*[0-9.]+\s*秒/, impact: "伤害" },
];

const stats = new Map<string, { clauses: number; examples: Map<string, number> }>();
for (const clause of clauses) {
  for (const category of CATEGORIES) {
    if (!category.test.test(clause.text)) continue;
    const entry = stats.get(category.key) ?? { clauses: 0, examples: new Map() };
    entry.clauses += 1;
    const short = clause.text.slice(0, 60);
    entry.examples.set(short, (entry.examples.get(short) ?? 0) + 1);
    stats.set(category.key, entry);
  }
}

console.log(`文本条款 ${clauses.length} 条（来源：角色技能 / 奇波 / 灵子 / 装备）`);
for (const category of CATEGORIES) {
  const entry = stats.get(category.key);
  if (!entry) { console.log(`${category.key}\t0`); continue; }
  console.log(`${category.key}\t${entry.clauses}\t${category.impact}`);
}
