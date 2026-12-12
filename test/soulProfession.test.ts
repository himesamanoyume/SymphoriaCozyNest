import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { soulProfessionMatches, soulSelfAttributes, soulTeamContribution, soulDynamicTeam, type SoulessenceData } from "../src/logic/soulessence";

const data = JSON.parse(readFileSync("public/data/soulessence.json", "utf8")) as SoulessenceData;
const byName = (name: string) => {
  const entry = Object.entries(data.items).find(([, item]) => item.name === name);
  if (!entry) throw new Error(`没有灵子 ${name}`);
  return { id: entry[0], item: entry[1] };
};

describe("灵子职业匹配", () => {
  it("全职业通用与同职业才算匹配", () => {
    const { item } = byName("唤灵"); // 赋予
    expect(soulProfessionMatches(item, "赋予")).toBe(true);
    expect(soulProfessionMatches(item, "猛攻")).toBe(false);
    const universal = Object.values(data.items).find((item) => item.profession === "全职业通用")!;
    expect(soulProfessionMatches(universal, "猛攻")).toBe(true);
  });

  it("职业不符时特殊效果不生效，只剩基础与副属性", () => {
    const { id, item } = byName("花之舞"); // 猛攻：自身超限强度 / 超限会心
    const choice = { id, level: item.maxLevel, star: 5 };
    const matched = soulSelfAttributes(item, choice, true);
    const mismatched = soulSelfAttributes(item, choice, false);
    expect(matched["1229"]).toBeGreaterThan(0);
    expect(mismatched["1229"]).toBeUndefined();
    expect(mismatched["231"]).toBeUndefined();
    // 基础属性与副属性照旧
    for (const key of Object.keys(item.base)) expect(mismatched[key]).toBe(matched[key]);
  });

  it("团队效果与「热火朝天」的印记加成也被职业限制", () => {
    const { id, item } = byName("唤灵"); // 赋予：全队攻击
    const choice = { id, level: item.maxLevel, star: 5 };
    expect(soulTeamContribution(item, choice, {}, true).attributes["1001"]).toBeGreaterThan(0);
    expect(soulTeamContribution(item, choice, {}, false).attributes).toEqual({});
    const heat = byName("热火朝天");
    expect(soulDynamicTeam(heat.item, { 风: 1, 木: 1 }, true)["1001"]).toBeGreaterThan(0);
    expect(soulDynamicTeam(heat.item, { 风: 1, 木: 1 }, false)).toEqual({});
  });
});
