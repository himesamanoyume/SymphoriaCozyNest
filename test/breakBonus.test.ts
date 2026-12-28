import { describe, expect, it } from "vitest";
import { computeDamage, type TargetProfile } from "../src/logic/damage";
import { expectedDamageCpu, type DamageRequest } from "../src/logic/damageBatch";
import { parseBreakBonus } from "../src/logic/teamSolve";

const totals: Record<string, number> = { "1": 3000, "21": 0, "7": 0, "8": 0, "229": 0 };
const target: TargetProfile = { level: 60, defense: 0, elementResistance: 0, resistance: 0, suppression: false, advantage: 0 };
const normal = { key: "n", name: "", label: "", sourceText: "", basis: "ATK" as const, ratio: 100, hits: 1, element: "火", type: "normal" as const, category: "普攻", canCrit: false };
const overload = { ...normal, key: "o", name: "", label: "", sourceText: "", type: "overload" as const };
const truth = { ...normal, key: "t", name: "", label: "", sourceText: "", type: "true" as const };

describe("Break 增伤", () => {
  it('目标基础50%与同属性加算，非超限再乘第二项，未破或不可破均不生效',()=>{
    const enemy={...target,broken:true,baseBreakDamage:50};
    const mods={breakDamage:20,breakNonOverload:60};
    expect(computeDamage(normal,totals,60,enemy,mods).normal).toBe(8160);
    expect(computeDamage(truth,totals,60,enemy,mods).normal).toBe(8160);
    expect(computeDamage(overload,totals,60,enemy,mods).normal).toBe(5100);
    expect(computeDamage(normal,totals,60,{...enemy,canBreak:false},mods).normal).toBe(3000);
    expect(computeDamage(normal,totals,60,{...enemy,broken:false},mods).normal).toBe(3000);
  });
  it("解析架势破坏期间的增伤（叠层只算第一层）", () => {
    expect(parseBreakBonus("使敌方架势被破坏期间受到的非超限伤害提高10%，至多可叠加6层")).toEqual({ damage: 0, nonOverload: 10 });
    expect(parseBreakBonus("目标架势被破坏期间受到的伤害提高15%")).toEqual({ damage: 15, nonOverload: 0 });
    expect(parseBreakBonus("命中敌方时造成100%攻击力伤害")).toEqual({ damage: 0, nonOverload: 0 });
  });

  it("架势未破坏时不吃增伤", () => {
    const base = computeDamage(normal, totals, 60, target).normal;
    const mods = { breakDamage: 20, breakNonOverload: 60 };
    expect(computeDamage(normal, totals, 60, target, mods).normal).toBe(base);
  });

  it("破坏后：普通段与真伤吃 221+234，超限段只吃 221", () => {
    const broken: TargetProfile = { ...target, broken: true };
    const base = computeDamage(normal, totals, 60, target).normal;
    const mods = { breakDamage: 20, breakNonOverload: 60 };
    // 1.2 × 1.6
    expect(computeDamage(normal, totals, 60, broken, mods).normal).toBeCloseTo(base * 1.2 * 1.6, 6);
    // 超限只吃 221
    const overloadBase = computeDamage(overload, totals, 60, target).normal;
    expect(computeDamage(overload, totals, 60, broken, mods).normal).toBeCloseTo(overloadBase * 1.2, 6);
    // 真实伤害属于「非超限」，221 与 234 都吃
    const trueBase = computeDamage(truth, totals, 60, target).normal;
    expect(computeDamage(truth, totals, 60, broken, mods).normal).toBeCloseTo(trueBase * 1.2 * 1.6, 6);
  });

  it("面板 221/234 也会生效", () => {
    const broken: TargetProfile = { ...target, broken: true };
    const panel = { ...totals, "221": 2000, "234": 3000 };
    const base = computeDamage(normal, totals, 60, target).normal;
    // 1.2 × 1.3
    expect(computeDamage(normal, panel, 60, broken).normal).toBeCloseTo(base * 1.2 * 1.3, 6);
  });

  it("CPU 批量与逐条一致（GPU 在有 Break 时整批回退 CPU）", () => {
    const broken: TargetProfile = { ...target, broken: true };
    const requests: DamageRequest[] = [
      { component: normal, panel: totals, heroLevel: 60, target: broken, mods: { breakDamage: 10, breakNonOverload: 40 } },
      { component: overload, panel: totals, heroLevel: 60, target: broken, mods: { breakDamage: 10, breakNonOverload: 40 } },
      { component: truth, panel: totals, heroLevel: 60, target: broken, mods: { breakDamage: 10 } },
    ];
    const batch = expectedDamageCpu(requests);
    requests.forEach((request, index) => {
      expect(batch[index]).toBe(computeDamage(request.component, request.panel, request.heroLevel, request.target, request.mods).expected);
    });
  });
});
