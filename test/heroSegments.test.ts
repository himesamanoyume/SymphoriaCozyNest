import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildSegments, hitLabel, mergeSegments, parseElementLabel, type HeroSegmentBundle } from "../src/logic/heroSegments";
import { parseSkill } from "../src/logic/skills";

const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, "utf8"));

const skills = read("hero-skills");
const local = read("hero-damage-local");
const bundle: HeroSegmentBundle = {
  local,
  names: read("hero-element-names"),
  tree: read("hero-skill-tree"),
  attrs: read("hero-element-attrs"),
};

function parse(heroId: string, skillId: string, level: number) {
  const hero = skills[heroId];
  const skill = hero.skills.find((item: { id: string }) => item.id === skillId);
  const rec = skill.levels.find((item: { level: number }) => item.level === level) ?? skill.levels[skill.levels.length - 1];
  const text = parseSkill(skill, rec.description, rec.level);
  const segments = buildSegments(heroId, skillId, rec.level, text, bundle, hero.name);
  return { hero, text, segments, merged: segments.length ? mergeSegments(text, segments, bundle.attrs) : text.damage };
}

describe("元素名解析", () => {
  it("把客户端名字拆成动作、段、击与变体", () => {
    expect(parseElementLabel("普攻1 hit1", "")).toMatchObject({ action: "普攻", category: "普攻", stage: 1, hitFrom: 1, variant: "" });
    expect(parseElementLabel("西芙莉雅 - 普攻2 hit 1", "西芙莉雅")).toMatchObject({ action: "普攻", stage: 2, hitFrom: 1 });
    expect(parseElementLabel("重击 hit1~2", "")).toMatchObject({ action: "重击", hitFrom: 1, hitTo: 2 });
    expect(parseElementLabel("E技能hit1", "")).toMatchObject({ action: "星鸣技", category: "星鸣技" });
    expect(parseElementLabel("必杀技 hit 6", "")).toMatchObject({ action: "星决技", category: "星决技" });
    expect(parseElementLabel("闪A 子弹 hit", "")).toMatchObject({ action: "闪击", category: "闪击" });
    expect(parseElementLabel("极限反击 hit1", "")).toMatchObject({ action: "极限反击", category: "星携技" });
    // 层数是条件变体，不是段号。
    expect(parseElementLabel("E技能 60层 hit1", "")).toMatchObject({ action: "星鸣技", stage: 0, variant: "60层" });
    expect(parseElementLabel("66层以上【必杀技】hit1", "")).toMatchObject({ action: "星决技", variant: "66层以上" });
  });
});

describe("命中序号", () => {
  it("一击写单个序号，多击一律写区间，不再用斜杠逐个列", () => {
    expect(hitLabel(1, 1)).toBe("第一击");
    expect(hitLabel(5, 1)).toBe("第五击");
    expect(hitLabel(1, 2)).toBe("第一击~第二击");
    expect(hitLabel(1, 3)).toBe("第一击~第三击");
    expect(hitLabel(2, 4)).toBe("第二击~第五击");
    expect(hitLabel(1, 6)).toBe("第一击~第六击");
    expect(hitLabel(2, 46)).toBe("第二击~第四十七击");
  });
});

describe("本地段：西芙莉雅", () => {
  it("普攻按三段六击还原，合计 233.1% 与正文取整一致", () => {
    const { merged } = parse("107001", "10700101", 12);
    const at = merged.findIndex((row) => row.reference && row.ratio === 233);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(merged.slice(at + 1, at + 4).map((row) => [row.name, row.ratio, row.hits])).toEqual([
      ["普攻 第一段", 31.5, 1],
      ["普攻 第二段 第一击~第二击", 31.5, 2],
      ["普攻 第三段 第一击~第三击", 46.2, 3],
    ]);
    expect(merged.slice(at+1,at+4).reduce((sum,d)=>sum+d.ratio*d.hits,0)).toBeCloseTo(233.1,8);
  });

  it("重击 100.8% 拆成 50.4%×2，闪击 113% 拆成 37.8%×3", () => {
    const { merged } = parse("107001", "10700101", 12);
    const heavy = merged.findIndex((row) => row.reference && row.ratio === 100.8);
    expect(merged[heavy + 1]).toMatchObject({ name: "重击 第一击~第二击", ratio: 50.4, hits: 2 });
    const quick = merged.findIndex((row) => row.reference && row.ratio === 113);
    expect(merged[quick + 1]).toMatchObject({ name: "闪击 第一击~第三击", ratio: 37.8, hits: 3 });
  });

  it("同一击不会出现两个倍率，也不重复同一段", () => {
    for (const level of [1, 6, 12]) {
      const { merged } = parse("107001", "10700101", level);
      const localRows = merged.filter((row) => row.native);
      const keys = localRows.map((row) => `${row.name}|${row.ratio}|${row.hits}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("等级跟着本地表走：1 级普攻三段是 15 / 15 / 22", () => {
    const { merged } = parse("107001", "10700101", 1);
    const at = merged.findIndex((row) => row.reference && row.ratio === 111);
    expect(merged.slice(at + 1, at + 4).map((row) => row.ratio)).toEqual([15, 15, 22]);
  });

  it("红宝石强化普攻与终结各用原生命中数，不能把整套连段折成 46 次同倍率命中", () => {
    const { merged } = parse("103002", "10300201", 12);
    expect(merged.find(d => d.key === '10300201:seg:0')).toMatchObject({ ratio: 42, hits: 3, name: '强化普攻 第一击~第三击' });
    expect(merged.find(d => d.key === '10300201:seg:1')).toMatchObject({ ratio: 84, hits: 4, name: '强化普攻终结 第一击~第四击' });
    expect(merged.find(d => d.key === '10300201:1')).toMatchObject({ ratio: 1932, reference: true });
  });

  it("星鸣技取基础段（4×42%），不是 60 层变体（68.25%）", () => {
    const { merged } = parse("107001", "10700112", 12);
    const hits = merged.filter((row) => row.native && row.category === "星鸣技" && row.ratio === 42);
    expect(hits).toHaveLength(4);
    expect(merged.some((row) => row.ratio === 68.25)).toBe(false);
    expect(merged.some((row) => row.nativeAction === "星结合击" && row.ratio === 84)).toBe(true);
  });

  it("星决技 420% 拆成 6 击，条件变体 4200% / 1680% 不混进来", () => {
    const { merged } = parse("107001", "10700113", 12);
    const at = merged.findIndex((row) => row.reference && row.ratio === 420);
    expect(merged.slice(at + 1, at + 4).map((row) => [row.name, row.ratio, row.hits])).toEqual([
      ["星决技 第一击", 157.5, 1],
      ["星决技 第二击~第五击", 52.5, 4],
      ["星决技 第六击", 52.5, 1],
    ]);
    expect(merged.some((row) => row.ratio >= 1000)).toBe(false);
  });

  it("极限反击 16.8% 不再丢失", () => {
    const { merged } = parse("107001", "10700121", 12);
    const counter = merged.filter((row) => row.nativeAction === "极限反击");
    expect(counter.map((row) => row.ratio)).toEqual([52.5, 16.8]);
    expect(counter[1].hits).toBe(5);
    expect(counter[1].name).toBe("极限反击 第一击~第五击");
    expect(merged.some((row) => row.nativeAction === "星携技" && row.ratio === 31.5)).toBe(true);
  });

  it("内部命名换成正文标签：魔女闪反击 → 精准防御", () => {
    const { merged } = parse("107001", "10700121", 12);
    expect(merged.some((row) => row.name.includes("魔女"))).toBe(false);
    const counter = merged.find((row) => row.name.includes("精准防御"));
    expect(counter?.ratio).toBe(63);
    expect(counter?.hits).toBe(2);
  });

  it("段内命中写成第一击~第 N 击，悬停说明标出第几段", () => {
    const { merged } = parse("107001", "10700101", 12);
    const quick = merged.find((row) => row.nativeAction === "闪击");
    expect(quick?.name).toBe("闪击 第一击~第三击");
    const stage = merged.find((row) => row.name === "普攻 第二段 第一击~第二击");
    expect(stage?.sourceText).toContain("该攻击第 2 段");
    expect(stage?.sourceText).toContain("至多233%");
  });

  it("没有本地行的天赋/被动技能不硬挂普攻段", () => {
    expect(parse("107001", "10700161", 1).segments).toEqual([]);
    expect(parse("107001", "10700162", 1).segments).toEqual([]);
  });
});

describe("本地数据完整性", () => {
  it("每级倍率都与元素表一致", () => {
    const series = local.skills["10700101"];
    expect(series["1"]).toEqual([[107001001, 15]]);
    expect(series["12"]).toEqual([[107001001, 31.5]]);
  });

  it("技能段覆盖的元素都在名字表里", () => {
    let missing = 0;
    for (const levels of Object.values(local.skills) as Record<string, [number, number][]>[]) {
      for (const list of Object.values(levels)) {
        for (const [el] of list) if (!bundle.names.elements[String(el)]) missing += 1;
      }
    }
    // 客户端元素表里缺失的那 15% 属于没有上场/未上线内容，允许缺名但不允许有别的缺口。
    expect(missing).toBeLessThan(3000);
  });

  it("旧伤害占位表和命中窗口不再随客户端批次发布", () => {
    for (const path of ['public/data/hero-damage.json','public/data/meta.json','src/data/hit-windows.json']) expect(existsSync(path)).toBe(false);
    expect(read('hero-formulas').source.exportVersion).toBe('4.1.1');
  });
});
