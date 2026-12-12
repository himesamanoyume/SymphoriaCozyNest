import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const meta = JSON.parse(readFileSync("public/data/meta.json", "utf8")) as {
  gameVersion: string;
  resourceVersion: string;
};
const damage = JSON.parse(readFileSync("public/data/hero-damage.json", "utf8")) as {
  source: string;
  gameVersion: string;
  resourceVersion: string;
  heroes: Record<
    string,
    { name: string; skills: Record<string, { title: string; kind: string; levels: Record<string, { groups: DamageGroup[] }> }> }
  >;
};

interface DamageGroup {
  i: number;
  n: string;
  a: string;
  s: string;
  r: number | null;
  t: string;
  y: number;
  e: number;
  b: string;
  st: string;
  h: number;
  w: (number | string | null)[][];
}

const groups = (hero: string, skill: string, level = 12) =>
  damage.heroes[hero]?.skills[skill]?.levels[String(level)]?.groups ?? [];

describe("维基逐动作伤害精度数据", () => {
  it("数据版本与 public/data/meta.json 对齐", () => {
    expect(damage.source).toBe("https://promilia.wiki");
    expect(damage.gameVersion).toBe(meta.gameVersion);
    expect(damage.resourceVersion).toBe(meta.resourceVersion);
    expect(Object.keys(damage.heroes)).toHaveLength(23);
  });

  it("保留文本里没有的 2 位精确值", () => {
    // 西芙莉雅：露米 s2 的 7.56% 与 E 60 层的 68.25% 都不在技能正文里
    expect(groups("107001", "10700101").find((group) => group.n.includes("s2"))?.r).toBe(7.56);
    expect(groups("107001", "10700112").find((group) => group.n.includes("60层") && group.n.includes("hit1"))?.r).toBe(68.25);
  });

  it("确认组带命中次数，原始组保留比例但可以没有窗口", () => {
    const lily = groups("102001", "10200101");
    const confirmed = lily.filter((group) => group.st === "confirmed");
    expect(confirmed).toHaveLength(15);
    expect(confirmed.every((group) => group.h > 0)).toBe(true);

    const raw = groups("107001", "10700101").filter((group) => group.st === "raw" && group.r !== null);
    expect(raw.length).toBeGreaterThan(0);
    expect(raw.some((group) => group.n.includes("普攻1"))).toBe(true);
  });

  it("每个已记录窗口都是 5 元组，比例都是有限数字或 null", () => {
    for (const hero of Object.values(damage.heroes)) {
      for (const skill of Object.values(hero.skills)) {
        for (const level of Object.values(skill.levels)) {
          for (const group of level.groups) {
            expect(group.r === null || Number.isFinite(group.r)).toBe(true);
            for (const window of group.w) expect(window).toHaveLength(5);
          }
        }
      }
    }
  });
});
