import { expect, it } from "vitest";
import type { AxisEntry } from "../src/logic/axis";
import { estimateLayers } from "../src/logic/layers";
import { parseBreakBonus } from "../src/logic/teamSolve";
import { axisSpendLayers } from "../src/logic/teamSolve";

const entry = (consume: Record<string, number>) =>
  ({ component: { key: "x" }, hits: 1, consume, produce: {} }) as unknown as AxisEntry;

it("主控的印记消耗只按输出轴记账", () => {
  expect(axisSpendLayers()).toEqual({});
  expect(axisSpendLayers([])).toEqual({});
  expect(axisSpendLayers([entry({ 火: 2 }), entry({ 火: 1, 风: 1 })])).toEqual({ marksSpent: 4 });
});

it("每消耗 1 枚印记叠一层，按轴里实际消耗的次数给层数", () => {
  const text = "每消耗1枚印记，赋予敌方1层「趁胜追击」效果：使敌方架势被破坏期间受到的非超限伤害提高10%，至多可叠加6层";
  const layers = estimateLayers(text, axisSpendLayers([entry({ 风: 3 })])).layers;
  expect(layers).toBe(3);
  expect(parseBreakBonus(text, layers)).toEqual({ damage: 0, nonOverload: 30 });
  // 轴里确实没有消耗时不预付层数；没配轴才算不知道。
  expect(estimateLayers(text, axisSpendLayers([entry({})])).layers).toBe(0);
  expect(estimateLayers(text, axisSpendLayers([])).layers).toBe(1);
});
