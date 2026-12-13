import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseSkill, proratePeriodic } from "../src/logic/skills";

describe("周期伤害按战斗时长截断", () => {
  it("战斗时长 0 = 完整跳数", () => {
    const component = { hits: 6, period: 1 };
    expect(proratePeriodic(component, 0)).toBe(component);
    expect(proratePeriodic(component, 10).hits).toBe(6);
  });

  it("按秒截断跳数", () => {
    expect(proratePeriodic({ hits: 6, period: 1 }, 4).hits).toBe(4);
    expect(proratePeriodic({ hits: 6, period: 2 }, 5).hits).toBe(2);
    expect(proratePeriodic({ hits: 6, period: 1 }, 0.5).hits).toBe(0);
  });

  it("非周期段不受影响", () => {
    const plain = { hits: 3 };
    expect(proratePeriodic(plain, 1)).toBe(plain);
  });

  it("火印记灼烧带每秒一跳的周期标记", () => {
    // 找一个会消耗火印记的技能，检查烧灼段
    const skills = JSON.parse(readFileSync("public/data/hero-skills.json", "utf8"));
    let checked = false;
    for (const hero of Object.values(skills) as { skills: { id: string; kind: string; title: string; levels: { level: number; description: string }[] }[] }[]) {
      for (const skill of hero.skills) {
        const level = skill.levels[skill.levels.length - 1];
        if (!/消耗[^。]{0,12}枚?[^。]{0,6}火印记/.test(level.description)) continue;
        const parsed = parseSkill(skill, level.description, level.level);
        const burn = parsed.damage.find((row) => row.key.endsWith(":mark:火:burn"));
        if (!burn) continue;
        expect(burn.period).toBe(1);
        expect(proratePeriodic(burn, 3).hits).toBe(3);
        checked = true;
        break;
      }
      if (checked) break;
    }
    expect(checked).toBe(true);
  });
});
