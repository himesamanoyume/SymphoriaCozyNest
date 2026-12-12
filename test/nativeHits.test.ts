import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseSkill } from "../src/logic/skills";
import { nativeHitComponents, type HeroDamageData } from "../src/logic/heroDamage";

const heroSkills = JSON.parse(readFileSync("public/data/hero-skills.json", "utf8")) as Record<
  string,
  { skills: { id: string; kind: string; title: string; levels: { level: number; description: string }[] }[] }
>;
const damage = JSON.parse(readFileSync("public/data/hero-damage.json", "utf8")) as HeroDamageData;

const parsed = (heroId: string, skillId: string, level = 12) => {
  const skill = heroSkills[heroId].skills.find((item) => item.id === skillId)!;
  const rec = skill.levels.find((item) => item.level === level)!;
  return parseSkill(skill, rec.description, rec.level);
};

describe("Wiki 原生逐命中段接入", () => {
  it("莉莉五段普攻按 confirmed 组拆开，精确总和 514.5%（正文 515% 是四舍五入）", () => {
    const text = parsed("102001", "10200101");
    const native = nativeHitComponents(text, damage, "102001");
    const stages = native.filter((component) => component.nativeAction?.startsWith("普攻"));
    expect(stages.length).toBeGreaterThan(0);
    expect(stages.reduce((sum, component) => sum + component.ratio * component.hits, 0)).toBeCloseTo(514.5, 6);
    expect(native.some((component) => component.ratio === 10.5 && component.hits === 5)).toBe(true);
    expect(native.find((component) => component.ratio === 10.5 && component.hits === 5)?.name)
      .toBe("原生 · 第三段 · 普攻3-无属性");
    expect(native.every((component) => component.native)).toBe(true);
  });

  it("西芙莉雅 233% 普攻仍是正文合计；confirmed 的跳跃可以拆", () => {
    const text = parsed("107001", "10700101");
    const native = nativeHitComponents(text, damage, "107001");
    expect(text.damage.some((component) => component.ratio === 233 && !component.native)).toBe(true);
    expect(native.some((component) => component.ratio === 233)).toBe(false);
    expect(native.some((component) => component.ratio === 94.5 && component.hits === 1)).toBe(true);
    expect(native.find((component) => component.ratio === 94.5)?.name).toBe("原生 · 跃击 · 下落攻击 第1击");
    expect(native.some((component) => component.ratio === 31.5)).toBe(false); // raw 组不应混入
    expect(native.some((component) => component.category === "星鸣技")).toBe(false); // E 属于另一技能

    const star = parsed("107001", "10700112");
    const starNative = nativeHitComponents(star, damage, "107001");
    const eHits = starNative.filter((component) => component.ratio === 42);
    expect(eHits).toHaveLength(4);
    expect(eHits.reduce((sum, component) => sum + component.hits, 0)).toBe(4);
    expect(eHits[0].element).toBe("木");
    expect(eHits[0].name).toBe("原生 · 第二段 第一击");
    expect(starNative.find((component) => component.nativeAction === "星结合击" && component.ratio === 84)?.name)
      .toBe("原生 · 星结合击 · 宠物合击");
  });

  it("没有数据或没有 confirmed 组时保持正文", () => {
    const text = parsed("107001", "10700101");
    expect(nativeHitComponents(text, null, "107001")).toEqual([]);
  });
});
