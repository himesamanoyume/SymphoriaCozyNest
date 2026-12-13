/**
 * 伤害段覆盖审计：把全部角色技能跑一遍本地段流程，一次性列出所有缺口。
 *
 *   npx vite-node scripts/audit-hero-segments.ts
 *
 * 输出四类问题：
 *   1. 有伤害正文、但一个本地段都没挂上的技能
 *   2. 正文行在本地没有对应（按「类别 · 名称」汇总）
 *   3. 本地段缺名字 / 缺属性结构
 *   4. 参考父行与子段总和对不上（超过 1%）
 */
import { readFileSync } from "node:fs";
import { buildSegments, mergeSegments, type HeroSegmentBundle } from "../src/logic/heroSegments";
import { parseSkill } from "../src/logic/skills";

const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, "utf8"));

const skills = read("hero-skills");
const bundle: HeroSegmentBundle = {
  local: read("hero-damage-local"),
  names: read("hero-element-names"),
  tree: read("hero-skill-tree"),
  attrs: read("hero-element-attrs"),
};

const noSegments: string[] = [];
const unmapped = new Map<string, number>();
const noName = new Set<number>();
const noAttrs = new Set<number>();
const mismatch: string[] = [];
let skillCount = 0;
let textRows = 0;
let segments = 0;

for (const [heroId, hero] of Object.entries(skills)) {
  for (const skill of (hero as { skills: { id: string; title: string; levels: { level: number; description: string }[] }[] }).skills) {
    const level = skill.levels[skill.levels.length - 1];
    const text = parseSkill(skill, level.description, level.level);
    if (!text.damage.length) continue;
    skillCount += 1;
    textRows += text.damage.length;
    const found = buildSegments(heroId, skill.id, level.level, text, bundle, (hero as { name: string }).name);
    segments += found.length;
    for (const segment of found) {
      if (!bundle.names.elements[String(segment.el)]) noName.add(segment.el);
      if (!bundle.attrs.elements[String(segment.el)]) noAttrs.add(segment.el);
    }
    if (!found.length) {
      noSegments.push(`${heroId}/${skill.id}/${skill.title}`);
      for (const row of text.damage) {
        const key = `${row.category} · ${row.name}`;
        unmapped.set(key, (unmapped.get(key) ?? 0) + 1);
      }
      continue;
    }
    const merged = mergeSegments(text, found, bundle.attrs);
    for (const row of merged) {
      if (row.native || row.reference) continue;
      // 印记超限 / 灼烧 / 真伤 是自成一体的机制行，本来就是正文数值，不算缺口。
      if (row.type !== "normal" || /印记|灼烧|真伤|超限/.test(row.name)) continue;
      const key = `${row.category} · ${row.name}`;
      unmapped.set(key, (unmapped.get(key) ?? 0) + 1);
    }
    for (let i = 0; i < merged.length; i += 1) {
      if (!merged[i].reference) continue;
      let total = 0;
      for (const row of merged) if (row.block === merged[i].key) total += row.ratio * row.hits;
      if (Math.abs(total - merged[i].ratio) > Math.max(0.5, merged[i].ratio * 0.01)) {
        mismatch.push(`${heroId}/${skill.id} 「${merged[i].name}」正文 ${merged[i].ratio}% ↔ 子段 ${total.toFixed(1)}%`);
      }
    }
  }
}

const line = "─".repeat(72);
console.log(`技能 ${skillCount} · 正文行 ${textRows} · 本地段 ${segments}`);
console.log(line);
console.log(`1) 没有本地段的技能：${noSegments.length}`);
for (const id of noSegments) console.log("   " + id);
const MECHANIC = /露米|印记|超限|蓄力|引爆|派生|连携|追击|绽放|共鸣/;
const mechanicRows = [...unmapped.entries()].filter(([key]) => MECHANIC.test(key));
const mappingRows = [...unmapped.entries()].filter(([key]) => !MECHANIC.test(key));
const countRows = (list: [string, number][]) => list.reduce((sum, [, n]) => sum + n, 0);
console.log(`\n2) 正文行没有本地对应：${countRows([...unmapped.entries()])} 行 / ${unmapped.size} 种`);
console.log(`   其中机制类（元素表没有独立行）：${countRows(mechanicRows)} 行；其余疑似映射问题：${countRows(mappingRows)} 行`)
for (const [key, count] of [...mappingRows].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`   ${count}\t${key}`);
console.log(`\n3) 本地段缺名字：${noName.size} 个元素；缺属性结构：${noAttrs.size} 个元素`);
if (noAttrs.size) console.log("   " + [...noAttrs].slice(0, 20).join(", "));
console.log(`\n4) 参考父行与逐段合计不同（参考行不计入输出轴）：${mismatch.length}`);
for (const row of mismatch.slice(0, 30)) console.log("   " + row);

const total = noSegments.length + unmapped.size + noName.size + noAttrs.size + mismatch.length;
console.log(line);
console.log(total === 0 ? "没有发现缺口。" : `共 ${total} 处待处理。`);
