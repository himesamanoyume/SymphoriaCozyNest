import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { conditionMet, detectCondition, namedLayerCounts, scanKit, unmetCondition } from "../src/logic/conditions";
import { estimateLayers } from "../src/logic/layers";
import { soulTeamContribution, soulSkillText, type SoulessenceData } from "../src/logic/soulessence";
import { layersFromCasts, parseBuffText, parseSelfBuffText, petTechniqueCasts, teammateCasts, type HeroSkillsMap, type PetSkillsMap } from "../src/logic/team";
import { computeStats } from "../src/logic/stats";

const read = <T,>(name: string): T => JSON.parse(readFileSync(`public/data/${name}.json`, "utf8"));
const souls = read<SoulessenceData>("soulessence");
const heroes = read<HeroSkillsMap>("hero-skills");
const pets = read<PetSkillsMap>("pet-skills");

it("条件按子句判：恢复生命、获得印记是效果，不是触发条件", () => {
  expect(detectCondition("携带者施放留场型星携技后，全队恢复携带者生命值上限26%的生命值，攻击力提高26%，持续24秒。")?.id).toBe("castCarry");
  expect(detectCondition("携带者破坏敌方架势槽后，全队攻击力提高30%，持续24秒。")?.id).toBe("break");
  expect(detectCondition("星决技命中敌方后，如12秒内破坏敌方架势，则全队攻击力提高32%，持续15秒。")?.id).toBe("break");
  expect(detectCondition("触发追击时，主控角色暴击伤害提高8%，持续24秒，至多可叠加6层。")?.id).toBe("chase");
  expect(detectCondition("每次拾取「蝶生之种」或「灵木之种」后，全队木属性伤害和风属性伤害提高4%")?.id).toBe("pickup");
  expect(detectCondition("全队攻击力提高8%，持续24秒。")).toBe(null);
});

it("破坏大王与星决限时破坏不能用全程已破替代，已破期间的条款仍可成立", () => {
  const item = souls.items["10238"];
  const text = soulSkillText(item, 5);
  const choice = { id: "10238", level: item.maxLevel, star: 5 };
  expect(soulTeamContribution(item, choice, {}, true).attributes["1001"]).toBeUndefined();
  expect(soulTeamContribution(item, choice, {}, true, undefined, { broken: false }).attributes["1001"]).toBeUndefined();
  expect(soulTeamContribution(item, choice, {}, true, undefined, { broken: true }).attributes["1001"]).toBeUndefined();
  expect(unmetCondition(text, { broken: true })?.reason).toContain('不能证明');
  expect(parseBuffText('星决技命中敌方后，如12秒内破坏敌方架势，则全队攻击力提高32%', {}, { broken: true }).attributes).toEqual({});
  expect(parseBuffText('敌方架势被破坏期间，全队攻击力提高10%', {}, { broken: true }).attributes).toEqual({ 1001: 1000 });
  expect(soulTeamContribution(item, choice, {}, true, undefined, { broken: true, breakable: false }).attributes["1001"]).toBeUndefined();
  expect(unmetCondition(text, { broken: false })?.label).toBe("破坏架势");
});

it("扬翼要追击来源：法兰塔星鸣技必定触发追击 3 次 → 3 层", () => {
  const plan = teammateCasts(heroes["111001"].skills);
  const layers = layersFromCasts(plan);
  expect(plan.map((cast) => [cast.kind, cast.times])).toEqual([["星鸣技", 1], ["星决技", 1]]);
  expect(layers.chase).toBe(3);
  const text = "触发追击时，主控角色暴击伤害提高8%，持续24秒，至多可叠加6层。";
  expect(estimateLayers(text, layers).layers).toBe(3);
  // 没有追击来源时一层都不给；连来源都没扫描过才按一次估。
  expect(estimateLayers(text, { chase: 0 }).layers).toBe(0);
  const blocked = parseBuffText("触发追击时，全队攻击力提高10%", { elements: ["风"] }, { castsByKind: { 星鸣技: 1 } });
  expect(blocked.attributes).toEqual({});
  expect(blocked.blocked[0]).toMatchObject({ label: "触发追击" });
});

it("星决技不能触发追击；奇波特技按特技自己判", () => {
  const kit = scanKit([heroes["111001"].skills.find((s) => s.id === "11100113")!.levels.at(-1)!.description]);
  expect(kit.chase).toBe(0);
  const pet = pets["500001"];
  const petLayers = layersFromCasts(petTechniqueCasts(pet));
  expect(petLayers.kit?.chase).toBe(0);
  expect(conditionMet("castUlt", petLayers).met).toBe(false);
});

it("战斗状态开关点亮后，这一类条件按成立计入", () => {
  const team = { elements: ["风"] };
  expect(parseBuffText("生命值高于80%时，全队攻击力提高10%", team).attributes["1001"]).toBeUndefined();
  expect(parseBuffText("生命值高于80%时，全队攻击力提高10%", team, { highHp: true }).attributes["1001"]).toBe(1000);
  expect(parseBuffText("生命值低于50%时，全队攻击力提高10%", team, { lowHp: true }).attributes["1001"]).toBe(1000);
  expect(parseBuffText("携带者受到伤害时，全队攻击力提高10%", team, { hurt: true }).attributes["1001"]).toBe(1000);
  expect(parseBuffText("触发完美闪避时，全队攻击力提高10%", team, { dodge: true }).attributes["1001"]).toBe(1000);
  expect(parseBuffText("击杀敌方后，全队攻击力提高10%", team, { kill: true }).attributes["1001"]).toBe(1000);
  expect(conditionMet("highHp", {}).met).toBe(false);
  expect(conditionMet("highHp", { highHp: true }).reason).toContain("生命值高");
});

it("忒拉拉定弦 1 的生命值门槛文字跟着开关给攻击力", () => {
  const data = read<{ heroes: { id: string; grades: { grade: number; name: string; attributes: Record<string, number>; description: string }[] }[] }>("loadout");
  const hero = data.heroes.find((h) => h.id === "108001")!;
  const sel = { level: 100, favorability: 1, grade: 1, equipment: [null, null, null, null, null] } as never;
  const grade = data.heroes.find((h) => h.id === "108001")!.grades[0];
  expect(Object.keys(grade.attributes)).toHaveLength(0);
  const off = computeStats(data as never, hero as never, sel).bundles.filter((b) => b.name.includes("定弦 1"));
  expect(off).toEqual([]);
  const on = computeStats(data as never, hero as never, sel, [], undefined, undefined, { highHp: true })
    .bundles.filter((b) => b.name.includes("定弦 1"));
  expect(on[0]?.attributes["1001"]).toBe(1200);
});

it('点滴积累没有实际秒数时，空轴预览、长轴和层数说明均不能预付一层或满层', () => {
  for (let star = 1; star <= 5; star++) {
    const text = soulSkillText(souls.items['10218'], star);
    for (const facts of [{}, { eventAxis: true, casts: 100, hits: 1000 }]) {
      expect(namedLayerCounts(text, facts).layers.size).toBe(0);
      expect(estimateLayers(text, facts)).toMatchObject({ layers: 0, max: 5 });
      expect(parseSelfBuffText(text, facts).attributes).toEqual({});
      expect(unmetCondition(text, facts)?.label).toBe('经过秒数');
    }
  }
});

it("具名叠层：花舞由星鸣/星决给 3 层，不因定义句写的是普攻而丢掉", () => {
  const item = Object.values(souls.items).find((entry) => entry.skill?.title === "花之舞")!;
  const text = soulSkillText(item, 5);
  const layers = { castsByKind: { 星鸣技: 1, 星决技: 1 }, casts: 2 };
  expect([...namedLayerCounts(text, layers).layers]).toEqual([["花舞", 3]]);
  const self = parseSelfBuffText(text, layers);
  expect(self.attributes["231"]).toBe(3900);
  expect(self.attributes["1229"]).toBe(4000);
  expect(self.blocked).toEqual([]);
  expect(unmetCondition(text, layers)).toBe(null);
  // 这套循环连普攻都没有、也不放星鸣/星决时，才整条不计入。
  expect(unmetCondition(text, { castsByKind: {} })?.label).toBe("施放普攻");
});
