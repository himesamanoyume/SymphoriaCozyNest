import { describe, expect, it } from "vitest";
import type { AxisGroup, AxisLedgerRow } from "../src/logic/axis";
import { axisShareParts, type AxisShareEntry } from "../src/logic/axisShare";
import type { DamageComponent } from "../src/logic/skills";

const groups: AxisGroup[] = [
  { id: "g1", name: "开场", description: "", color: "#111111" },
  { id: "g2", name: "循环", description: "", color: "#222222" },
];

const component = (over: Partial<DamageComponent> = {}): DamageComponent => ({
  key: "k",
  name: "重击",
  label: "重击 · 100%",
  basis: "ATK",
  ratio: 100,
  hits: 1,
  element: "风",
  type: "normal",
  category: "重击",
  canCrit: true,
  sourceText: "100%攻击力的风属性伤害",
  ...over,
});

const entry = (over: Partial<AxisShareEntry> = {}): AxisShareEntry => ({
  component: component(),
  groupId: "g1",
  skillTitle: "疾风之箭",
  ...over,
});

const row = (damage: number, ok = true): AxisLedgerRow => ({
  component: component(),
  damage,
  before: {},
  after: {},
  failed: ok ? [] : ["风印记 0/1"],
  ok,
});

describe("输出轴整体伤害占比", () => {
  it("按伤害组合并，保留组名与组颜色", () => {
    const parts = axisShareParts(
      [entry(), entry(), entry({ groupId: "g2", skillTitle: "烈风回旋曲" }), entry({ groupId: null })],
      [row(100), row(200), row(50), row(50)],
      groups,
      "group",
    );
    expect(parts.map((part) => [part.label, part.damage, part.color])).toEqual([
      ["开场", 300, "#111111"],
      ["循环", 50, "#222222"],
      ["未分组", 50, "var(--fg-faint)"],
    ]);
    expect(parts.reduce((sum, part) => sum + part.share, 0)).toBeCloseTo(1, 10);
    expect(parts[0].share).toBeCloseTo(0.75, 10);
  });

  it("按技能合并同名技能，并按伤害排序", () => {
    const parts = axisShareParts(
      [
        entry({ skillTitle: "疾风之箭" }),
        entry({ skillTitle: "穿流之舞", component: component({ type: "overload", name: "风印记超限" }) }),
        entry({ skillTitle: "疾风之箭" }),
      ],
      [row(100), row(200), row(100)],
      groups,
      "skill",
    );
    expect(parts.map((part) => [part.label, part.damage])).toEqual([
      ["疾风之箭", 200],
      ["穿流之舞", 200],
    ]);
    expect(parts.every((part) => !!part.color)).toBe(true);
  });

  it("按伤害类型：常规 / 超限 / 真实", () => {
    const parts = axisShareParts(
      [
        entry(),
        entry({ component: component({ type: "overload", name: "风印记超限" }) }),
        entry({ component: component({ type: "true", name: "真实" }) }),
      ],
      [row(100), row(300), row(100)],
      groups,
      "type",
    );
    expect(parts.map((part) => [part.label, part.damage])).toEqual([
      ["超限伤害", 300],
      ["常规伤害", 100],
      ["真实伤害", 100],
    ]);
  });

  it("按元素取伤害段的主元素，并带元素色", () => {
    const parts = axisShareParts(
      [
        entry({ component: component({ element: "风/木" }) }),
        entry({ component: component({ element: "木" }) }),
      ],
      [row(100), row(300)],
      groups,
      "element",
    );
    expect(parts.map((part) => [part.label, part.damage, part.tone])).toEqual([
      ["木", 300, "wood"],
      ["风", 100, "wind"],
    ]);
  });

  it("按每一段保持轴内顺序，并给出可对照的序号", () => {
    const parts = axisShareParts(
      [
        entry({ skillTitle: "疾风之箭" }),
        entry({ skillTitle: "穿流之舞", groupId: "g2" }),
        entry({ skillTitle: "疾风之箭", groupId: null }),
      ],
      [row(100), row(200), row(50)],
      groups,
      "row",
    );
    expect(parts.map((part) => part.label)).toEqual([
      "1. 疾风之箭 · 重击",
      "2. 穿流之舞 · 重击",
      "3. 疾风之箭 · 重击",
    ]);
    expect(parts[1].share).toBeCloseTo(200 / 350, 10);
    expect(parts[0].color).toBe("#111111");
    expect(parts[1].color).toBe("#222222");
    expect(parts[2].tone).toBe("wind");
  });

  it("总伤为 0 或没有段时返回空", () => {
    expect(axisShareParts([], [], groups, "group")).toEqual([]);
    expect(axisShareParts([entry()], [row(0)], groups, "group")).toEqual([]);
  });
});
