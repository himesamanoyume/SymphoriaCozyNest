import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { filterTriggerableText, heroDamageElements, damageElementsOfText } from "../src/logic/team";
import { soulSelfAttributes, soulTeamContribution, type SoulessenceData } from "../src/logic/soulessence";

const heroes = JSON.parse(readFileSync("public/data/hero-skills.json", "utf8")) as Record<string, { skills: { levels: { description: string }[] }[] }>;
const souls = JSON.parse(readFileSync("public/data/soulessence.json", "utf8")) as SoulessenceData;
const soul = (name: string) => Object.entries(souls.items).find(([, item]) => item.name === name)!;

describe("条件效果的可触发性", () => {
  it("角色的伤害元素只看自己的伤害段，不看增益文本里的“X属性伤害提高”", () => {
    expect([...heroDamageElements(heroes["102001"])]).toEqual(["风"]); // 莉莉：只有风
    expect([...heroDamageElements(heroes["107001"])].sort()).toEqual(["木", "风"].sort()); // 西芙莉雅
    expect(damageElementsOfText("全队风属性伤害提高12%")).toEqual(new Set());
    expect(damageElementsOfText("造成233%攻击力的风属性伤害")).toEqual(new Set(["风"]));
  });

  it("「携带者造成X属性伤害后」按携带者能否打出该属性过滤", () => {
    const text = "携带者造成暗属性伤害后，使全队攻击力提高2.4%，持续10秒。";
    expect(filterTriggerableText(text, ["风"])).toBe("");
    expect(filterTriggerableText(text, ["风", "暗"])).toContain("使全队攻击力提高2.4%");
    // 未提供角色信息时保持旧行为
    expect(filterTriggerableText(text)).toBe(text);
  });

  it("莉莉带一梦千约：职业相符但打不出暗伤害 → 特殊效果不计", () => {
    const [id, item] = soul("一梦千约");
    const choice = { id, level: 100, star: 5 };
    const lily = heroDamageElements(heroes["102001"]);
    expect(soulTeamContribution(item, choice, {}, true, lily).attributes).toEqual({});
    // 兰香子（冰、暗）能触发
    const shannon = heroDamageElements(heroes["101014"]);
    expect(soulTeamContribution(item, choice, {}, true, shannon).attributes["1001"]).toBeGreaterThan(0);
    expect(soulSelfAttributes(item, choice, true, lily)["1001"]).toBeUndefined();
  });
});
