import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { explainDamage } from "../src/logic/damageExplain";
import type { StatsResult } from "../src/logic/stats";

const attributes = (JSON.parse(readFileSync("public/data/loadout.json", "utf8")) as { attributes: StatsResult["bundles"] }).attributes as unknown as import("../src/logic/loadout").LoadoutData["attributes"];

const component = {
  key: "k",
  name: "普攻",
  label: "普攻",
  basis: "ATK" as const,
  ratio: 233,
  hits: 1,
  element: "风",
  type: "normal" as const,
  category: "普攻",
  canCrit: true,
  sourceText: "233%攻击力的风属性伤害",
};

const stats = (bundles: { name: string; attributes: Record<string, number> }[], selfMods: Record<string, number | Record<string, number>> = {}) =>
  ({ bundles: bundles.map((b) => ({ ...b, white: false })), totals: {}, whiteTotals: {}, effects: [], equipment: [], sets: [], affixLevels: {}, selfMods }) as unknown as StatsResult;

describe("计算过程的分项归因", () => {
  it("属性增伤按来源拆开，合计等于总值", () => {
    const explain = explainDamage(attributes, stats([
      { name: "装备 · 青藤礼赞 · 风属性伤害增幅", attributes: { 53: 12000 } },
      { name: "套装 · 林间舞会 4件", attributes: { 53: 7800 } },
    ]), component);
    expect(explain.element.map((part) => part.value)).toEqual([120, 78]);
    expect(explain.element.reduce((sum, part) => sum + part.value, 0)).toBe(198);
    expect(explain.element.every((part) => part.unit === "pct")).toBe(true);
  });

  it("队伍乘区（全属性 / 伤害提高）也计入对应分项", () => {
    const explain = explainDamage(attributes, stats([]), component, [
      { label: "队友1 · 兰香子 · 风信", kind: "allElement", value: 6 },
      { label: "套装/自身 · 伤害提高", kind: "damage", value: 12 },
    ]);
    expect(explain.element.reduce((sum, part) => sum + part.value, 0)).toBe(6);
    expect(explain.generic.reduce((sum, part) => sum + part.value, 0)).toBe(12);
  });

  it("目标易伤（全易伤 + 当前元素）与架势破坏也按来源拆开", () => {
    const explain = explainDamage(attributes, stats([
      { name: "定弦 4 · 架势破坏", attributes: { 221: 3000, 234: 1000 } },
    ]), component, [
      { label: "敌方 · 易伤", kind: "vulnerability", value: 20 },
      { label: "敌方 · 风属性易伤", kind: "vulnerability", element: "风", value: 15 },
      { label: "敌方 · 火属性易伤", kind: "vulnerability", element: "火", value: 99 },
      { label: "队友 · 破架势", kind: "breakDamage", value: 12 },
      { label: "队友 · 非超限破架势", kind: "breakNonOverload", value: 8 },
    ]);
    expect(explain.vulnerability).toEqual([
      { label: "敌方 · 易伤", value: 20, unit: "pct" },
      { label: "敌方 · 风属性易伤", value: 15, unit: "pct" },
    ]);
    expect(explain.break.map((part) => `${part.label}=${part.value}`)).toEqual(expect.arrayContaining([
      "队友 · 破架势=12",
      "队友 · 非超限破架势=8",
      "定弦 4 · 架势破坏 · 架势破坏增伤=30",
      "定弦 4 · 架势破坏 · 破架势非超限增伤=10",
    ]));
  });

  it("攻击/超限强度这类「基础 × (1+百分比) + 固定」的属性，分项标明类型", () => {
    const explain = explainDamage(attributes, stats([
      { name: "角色等级", attributes: { 1: 740.1, 229: 4000 } },
      { name: "好感度", attributes: { 1: 6 } },
      { name: "套装 · 星云同声 4件", attributes: { 1229: 500, 2229: 120 } },
    ]), component);
    expect(explain.base.find((part) => part.label === "角色等级")?.value).toBeCloseTo(740.1, 3);
    expect(explain.base.find((part) => part.label === "好感度")?.value).toBe(6);
    const strength = explain.strength.map((part) => `${part.label}=${part.value}${part.unit === "pct" ? "%" : ""}`);
    expect(strength).toEqual([
      "角色等级=4000",
      "套装 · 星云同声 4件 · 固定值=120",
      "套装 · 星云同声 4件 · 百分比=5%",
    ]);
  });
});
