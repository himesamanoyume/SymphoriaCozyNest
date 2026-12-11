import { describe, expect, it } from "vitest";
import { matchGlossary, registerGlossary } from "../src/glossary";

describe("全站名词匹配", () => {
  it("优先最长、覆盖当前光标，命中标题内任意字", () => {
    registerGlossary([
      ["余音之痕", { title: "余音之痕 · 星携技", body: "测试" }],
      ["星携技", { title: "星携技", body: "测试" }],
    ]);
    const line = "余音之痕 · 星携技";
    expect(matchGlossary(line, 0)?.key).toBe("余音之痕");
    expect(matchGlossary(line, 3)?.key).toBe("余音之痕");
    expect(matchGlossary(line, 8)?.key).toBe("星携技");
    expect(matchGlossary(line, 5)).toBeNull();
    expect(matchGlossary("无关文字", 1)).toBeNull();
  });
});
