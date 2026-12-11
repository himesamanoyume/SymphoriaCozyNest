import { describe, expect, it } from "vitest";
import { richTextTokens } from "../src/logic/richText";

describe("效果文本着色", () => {
  it("只给元素伤害的倍率与属性词上色", () => {
    const tokens = richTextTokens("造成31.5%攻击力的风属性伤害；治疗50%攻击力。");
    expect(tokens).toEqual([
      { text: "造成" },
      { text: "31.5%", tone: "wind" },
      { text: "攻击力的" },
      { text: "风属性伤害", tone: "wind" },
      { text: "；治疗50%攻击力。" },
    ]);
  });

  it("医疗与增益百分比保持普通颜色", () => {
    expect(richTextTokens("回复20%生命值，攻击力提升10%。")).toEqual([
      { text: "回复20%生命值，攻击力提升10%。" },
    ]);
  });

  it("超限伤害同样按元素着色", () => {
    const tokens = richTextTokens("造成53%攻击力的木属性超限伤害");
    expect(tokens.filter((token) => token.tone)).toEqual([
      { text: "53%", tone: "wood" },
      { text: "木属性超限伤害", tone: "wood" },
    ]);
  });

  it("印记按元素着色", () => {
    expect(richTextTokens("施放后获得1枚木印记，并消耗1枚风印记。")).toEqual([
      { text: "施放后获得1枚" },
      { text: "木印记", tone: "wood" },
      { text: "，并消耗1枚" },
      { text: "风印记", tone: "wind" },
      { text: "。" },
    ]);
  });

  it("伤害与印记混合时各自着色，互不吞并", () => {
    const tokens = richTextTokens("造成31.5%攻击力的风属性伤害，并获得1枚风印记。");
    expect(tokens.filter((token) => token.tone)).toEqual([
      { text: "31.5%", tone: "wind" },
      { text: "风属性伤害", tone: "wind" },
      { text: "风印记", tone: "wind" },
    ]);
  });
});
