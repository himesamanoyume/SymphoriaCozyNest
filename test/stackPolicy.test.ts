import { describe, expect, it } from "vitest";
import { buffNameOf, layersOf } from "../src/logic/stackPolicy";
import { petExtraEffects } from "../src/logic/petEffects";
import { resolvedAttributes } from "../src/logic/effects";

describe("叠层口径", () => {
  it("默认只吃第一层", () => {
    expect(layersOf(undefined)).toBe(1);
    expect(layersOf(0)).toBe(1);
    expect(layersOf(5)).toBe(1);
  });

  it("具名增益能被认出来", () => {
    expect(buffNameOf("自身获得「越战越勇」效果，暴击伤害提高10%")).toBe("越战越勇");
    expect(buffNameOf("暴击伤害提高10%")).toBe(null);
  });

  it("越战越勇（至多 5 层）只按一层给暴伤", () => {
    const source = petExtraEffects.get("533820")!;
    const context = {
      targetKind: "hero" as const, targetElements: [] as string[], isPartner: true, isMain: true,
      sourceBase: {}, sourceTotal: {},
    };
    expect(resolvedAttributes(source, context)["8"]).toBe(1000);
  });
});
