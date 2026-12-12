import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROFESSION_NAMES } from "../src/logic/loadout";

interface HeroRow {
  id: string;
  name: string;
  profession: string;
}

const loadout = JSON.parse(readFileSync("public/data/loadout.json", "utf8")) as { heroes: HeroRow[] };
const roleOf = (heroId: string) => {
  const hero = loadout.heroes.find((h) => h.id === heroId);
  return hero ? PROFESSION_NAMES[hero.profession] : undefined;
};

describe("角色职业（定位）对照", () => {
  it("职业 id 与名称的对应和 promilia.wiki 一致", () => {
    // 维基角色详情的 category / 职业：1=爆发、2=破坏、3=猛攻、4=增幅、5=赋予。
    // 之前按顺序猜成 1=增幅 … 5=爆发，导致璐璐卡（赋予）被当成爆发，灵子过滤全错。
    expect(PROFESSION_NAMES).toEqual({
      "1": "爆发",
      "2": "破坏",
      "3": "猛攻",
      "4": "增幅",
      "5": "赋予",
    });
  });

  it("每个角色的职业都能映射，且抽查与维基一致", () => {
    for (const hero of loadout.heroes) {
      expect(PROFESSION_NAMES[hero.profession], `${hero.name} 的职业 id ${hero.profession}`).toBeTruthy();
    }
    expect(roleOf("108002")).toBe("赋予"); // 璐璐卡
    expect(roleOf("107002")).toBe("赋予"); // 米砂
    expect(roleOf("101008")).toBe("爆发"); // 佩佩
    expect(roleOf("109002")).toBe("爆发"); // 夏儿
    expect(roleOf("199001")).toBe("增幅"); // 星临者（女）
    expect(roleOf("107001")).toBe("猛攻"); // 西芙莉雅
    expect(roleOf("107003")).toBe("破坏"); // 阿比
  });
});
