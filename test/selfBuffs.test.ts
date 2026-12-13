import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { collectSelfSkillBuffs } from "../src/logic/selfBuffs";
import { parseSelfBuffText } from "../src/logic/team";

describe("主控自身技能增益", () => {
  it("「自身造成的伤害提高」按百分比×100 记（与装备同单位）", () => {
    expect(parseSelfBuffText("「与君结缘」效果期间，自身造成的伤害提高10%").attributes["21"]).toBe(1000);
    expect(parseSelfBuffText("拥有「蓄电」效果时，自身雷属性伤害提高20%").attributes["58"]).toBe(2000);
    expect(parseSelfBuffText("自身普攻伤害提高12%").attributes["125"]).toBe(1200);
  });

  it("叠层默认只吃第一层", () => {
    // 「可叠 N 层」要时间/条件才能叠满，配装口径按一次触发算。
    expect(parseSelfBuffText("自身造成的伤害提高1%，可叠9层").attributes["21"]).toBe(100);
    expect(parseSelfBuffText("自身造成的伤害提高1%，至多可叠9层").attributes["21"]).toBe(100);
  });

  it("红宝石的自身技能给暴击率与普攻增伤，且同名描述只算一次", () => {
    const skills = JSON.parse(readFileSync("public/data/hero-skills.json", "utf8"));
    const hero = (Object.values(skills) as { name: string; skills: { id: string; title: string; levels: { level: number; description: string }[] }[] }[])
      .find((item) => item.name.includes("红宝"));
    expect(hero).toBeTruthy();
    const result = collectSelfSkillBuffs(hero!, {});
    const merged: Record<string, number> = {};
    for (const bundle of result.bundles) for (const [id, value] of Object.entries(bundle.attributes)) merged[id] = (merged[id] ?? 0) + value;
    expect(merged["7"] ?? 0).toBeGreaterThan(0);
    expect(merged["125"] ?? 0).toBeGreaterThan(0);
    // 同名描述（以心燃焰 / 被动技能）只出现一次
    const names = result.bundles.map((bundle) => bundle.detail);
    expect(new Set(names).size).toBe(names.length);
  });
});
