import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeDamage, type TargetProfile } from "../src/logic/damage";
import { parseSkill } from "../src/logic/skills";

const skills = JSON.parse(readFileSync("public/data/hero-skills.json", "utf8"));

const parsed = (skillId: string) => {
  for (const hero of Object.values(skills) as { name: string; skills: { id: string; title: string; kind: string; levels: { level: number; description: string }[] }[] }[]) {
    const skill = hero.skills.find((item) => item.id === skillId);
    if (!skill) continue;
    const level = skill.levels[skill.levels.length - 1];
    return parseSkill(skill, level.description, level.level);
  }
  throw new Error(`skill not found: ${skillId}`);
};

describe("印记附加伤害", () => {
  it("火印记：40% 首击 + 每秒 10% 火超限 ×6（合计 60%）", () => {
    const skill = parsed("10300212");
    const over = skill.damage.find((row) => row.key.endsWith(":mark:火"));
    const burn = skill.damage.find((row) => row.key.endsWith(":mark:火:burn"));
    expect(over).toMatchObject({ ratio: 40, type: "overload", element: "火" });
    expect(burn).toMatchObject({ ratio: 10, hits: 6, type: "overload", element: "火" });
    expect((burn?.ratio ?? 0) * (burn?.hits ?? 0)).toBe(60);
  });

  it("光印记：40% 首击 + 30% 攻击力真实伤害", () => {
    const skill = parsed("10101012");
    const over = skill.damage.find((row) => row.key.endsWith(":mark:光"));
    const extra = skill.damage.find((row) => row.key.endsWith(":mark:光:true"));
    expect(over).toMatchObject({ ratio: 40, type: "overload" });
    expect(extra).toMatchObject({ ratio: 30, type: "true", canCrit: false });
  });

  it("附加伤害与朋友给的例子数值一致", () => {
    const totals: Record<string, number> = { "1": 3000, "52": 20000, "21": 5000, "229": 1000, "231": 0, "7": 0, "8": 0, "59": 0 };
    const target: TargetProfile = { level: 60, defense: 800, elementResistance: 0, resistance: 0, suppression: false, advantage: 0 };
    const base = { key: "x", name: "", label: "", sourceText: "", basis: "ATK" as const, hits: 1, canCrit: true, category: "印记" };
    expect(computeDamage({ ...base, ratio: 40, element: "火", type: "overload" }, totals, 60, target).normal).toBe(29700);
    expect(computeDamage({ ...base, ratio: 60, element: "火", type: "overload" }, totals, 60, target).normal).toBe(44550);
    expect(computeDamage({ ...base, ratio: 30, element: "光", type: "true", canCrit: false }, totals, 60, target).normal).toBe(1125);
  });
});
