import { describe, expect, it } from "vitest";
import { computeDamage } from "../src/logic/damage";
import type { DamageComponent } from "../src/logic/skills";

/** 用户截图里的西芙莉雅面板：暴击率 17.5%、暴击伤害 211.5%、超限会心 89.5%。 */
const panel = { "1": 2897, "5": 11380, "7": 1750, "8": 21150, "21": 5000, "229": 1621, "231": 8950 };

const component = (over: Partial<DamageComponent> = {}): DamageComponent => ({
  key: "k",
  name: "重击",
  label: "重击 · 100.8%",
  basis: "ATK",
  ratio: 100.8,
  hits: 1,
  element: "风",
  type: "normal",
  category: "重击",
  canCrit: true,
  sourceText: "100.8%攻击力的风属性伤害",
  ...over,
});

describe("暴击与超限会心是两套互不相干的乘区", () => {
  it("常规伤害用暴击率 17.5% × 暴击伤害 211.5%，期望倍率 = 1 + 0.175 × (2.115 − 1)", () => {
    const result = computeDamage(component(), panel, 100);
    expect(result.critRate).toBeCloseTo(0.175, 6);
    expect(result.critMultiplier).toBeCloseTo(2.115, 6);
    expect(result.expected / result.normal).toBeCloseTo(1 + 0.175 * 1.115, 2);
  });

  it("超限伤害用超限会心 89.5%，固定 2 倍，不吃暴击伤害", () => {
    const overload = component({ type: "overload", ratio: 40, name: "风印记超限" });
    const result = computeDamage(overload, panel, 100);
    expect(result.critRate).toBeCloseTo(0.895, 6);
    expect(result.critMultiplier).toBe(2);
    expect(result.expected / result.normal).toBeCloseTo(1.895, 2);
    // 把暴击伤害从 211.5% 拉到 300%，超限伤害一分不变
    const moreCritDamage = computeDamage(overload, { ...panel, "8": 30000 }, 100);
    expect(moreCritDamage.expected).toBe(result.expected);
  });

  it("常规伤害也不吃超限会心", () => {
    const result = computeDamage(component(), panel, 100);
    const noOverloadCrit = computeDamage(component(), { ...panel, "231": 0 }, 100);
    expect(noOverloadCrit.expected).toBe(result.expected);
  });

  it("canCrit=false 时超限段同样不暴击", () => {
    const result = computeDamage(component({ type: "overload", ratio: 40, canCrit: false }), panel, 100);
    expect(result.critRate).toBe(0);
    expect(result.critMultiplier).toBe(1);
    expect(result.expected).toBe(result.normal);
  });
});
