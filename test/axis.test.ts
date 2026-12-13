import { describe, expect, it } from "vitest";
import {
  duplicateGroupRun,
  evaluateAxis,
  groupSegmentsAtEarliest,
  joinSegmentsToGroup,
  mergeSegmentsIntoNewGroup,
  moveGroupRun,
  moveGroupRunToEdge,
  moveSegments,
  moveSegmentsToEdge,
  parseAxisShare,
  type AxisSegmentState,
} from "../src/logic/axis";

const seg = (id: string, groupId: string | null = null): AxisSegmentState => ({
  id,
  componentKey: "k",
  hits: 1,
  consume: {},
  produce: {},
  groupId,
});

const ids = (list: AxisSegmentState[]) => list.map((s) => s.id).join(",");

describe("输出轴顺序", () => {
  it("新组落在最靠前的选中段位置", () => {
    const flat = ["1", "2", "3", "4", "5", "6", "7", "8"].map((id) => seg(id));
    const grouped = groupSegmentsAtEarliest(flat, ["2", "3", "7"], "g1");
    expect(grouped).not.toBeNull();
    expect(ids(grouped!)).toBe("1,2,3,7,4,5,6,8");
    expect(grouped!.filter((s) => s.groupId === "g1").map((s) => s.id)).toEqual(["2", "3", "7"]);
    expect(groupSegmentsAtEarliest(flat, ["nope"], "g1")).toBeNull();
  });

  it("整组换位到未分组段前/后", () => {
    const list = [seg("1"), seg("2", "g1"), seg("3", "g1"), seg("4"), seg("5"), seg("6")];
    expect(ids(moveGroupRun(list, "g1", null, "5", true)!)).toBe("1,4,2,3,5,6");
    expect(ids(moveGroupRun(list, "g1", null, "5", false)!)).toBe("1,4,5,2,3,6");
  });

  it("目标是另一个组时按整组边界落位", () => {
    const list = [seg("1"), seg("2", "g1"), seg("3", "g1"), seg("4", "g2"), seg("5", "g2"), seg("6")];
    expect(ids(moveGroupRun(list, "g2", "g1", null, true)!)).toBe("1,4,5,2,3,6");
    expect(ids(moveGroupRun(list, "g2", "g1", null, false)!)).toBe("1,2,3,4,5,6");
  });

  it("单段/多段换位、加入组、拖入新建组", () => {
    const list = [seg("1"), seg("2", "g1"), seg("3", "g1"), seg("4"), seg("5")];
    expect(ids(moveSegments(list, ["5"], "2", true, null)!)).toBe("1,5,2,3,4");
    expect(ids(moveSegmentsToEdge(list, ["4"], "top")!)).toBe("4,1,2,3,5");
    expect(joinSegmentsToGroup(list, ["4"], "g1").map((s) => `${s.id}:${s.groupId}`)).toEqual([
      "1:null", "2:g1", "3:g1", "4:g1", "5:null",
    ]);
    expect(ids(mergeSegmentsIntoNewGroup(list, ["5"], "4", true, "g2")!)).toBe("1,2,3,5,4");
  });

  it("首尾落点保持整组", () => {
    const list = [seg("1"), seg("2", "g1"), seg("3", "g1"), seg("4", "g2"), seg("5", "g2"), seg("6")];
    expect(ids(moveGroupRunToEdge(list, "g1", "top")!)).toBe("2,3,1,4,5,6");
    expect(ids(moveGroupRunToEdge(list, "g1", "end")!)).toBe("1,4,5,6,2,3");
  });

  it("复制整组时副本紧跟原组，且归属新组", () => {
    const list = [seg("1"), seg("2", "g1"), seg("3", "g1"), seg("4", "g2"), seg("5")];
    let n = 0;
    const result = duplicateGroupRun(list, "g1", "g3", () => `c${++n}`);
    expect(result).not.toBeNull();
    expect(ids(result!.segments)).toBe("1,2,3,c1,c2,4,5");
    expect(result!.segments.filter((s) => s.groupId === "g3").map((s) => s.id)).toEqual(["c1", "c2"]);
    expect(result!.segments.find((s) => s.id === "2")!.groupId).toBe("g1");
    expect(duplicateGroupRun(list, "nope", "g3", () => "c")).toBeNull();
  });
});

describe("输出轴存档", () => {
  it("空组名读回时恢复默认", () => {
    const parsed = parseAxisShare({
      version: 1,
      heroId: "107001",
      segments: [],
      groups: [{ id: "g1", name: "  ", description: "", color: "#d94f8a" }],
    });
    expect(parsed?.groups[0].name).toBe("伤害组");
  });
});

describe("输出轴的印记需求", () => {
  const comp = (element: string, key = "k") => ({ key, name: "段", element, ratio: 100, type: "normal" }) as never;
  const entry = (consume: Record<string, number>, produce: Record<string, number> = {}, key = "k") =>
    ({ component: comp("风", key), consume, produce });
  const totals = { "1": 1000 } as never;
  const target = { defense: 0, elementResistance: 0, resistance: 0, level: 60, advantage: 1 } as never;

  it("供不上时按缺口打分，供得上才算满足", () => {
    const entries = [entry({ 风: 3 }, {}, "a"), entry({ 木: 2 }, {}, "b"), entry({ 风: 2, 木: 1 }, {}, "c")];
    const none = evaluateAxis(entries, totals, 60, () => target, {}, {});
    expect(none.valid).toBe(false);
    expect(none.coverage).toBe(0);
    expect(none.missing).toEqual({ 风: 5, 木: 3 });

    const partial = evaluateAxis(entries, totals, 60, () => target, {}, { 风: 4, 木: 1 });
    expect(partial.valid).toBe(false);
    expect(partial.coverage).toBeCloseTo(5 / 8, 5);
    expect(partial.missing).toEqual({ 风: 1, 木: 2 });

    const enough = evaluateAxis(entries, totals, 60, () => target, {}, { 风: 5, 木: 3 });
    expect(enough.valid).toBe(true);
    expect(enough.coverage).toBe(1);
    expect(enough.missing).toEqual({});
  });

  it("轴内产出能补上后续消耗；开场库存仍按上限封顶", () => {
    const entries = [entry({ 风: 3 }, { 风: 1 }, "a"), entry({ 风: 3 }, {}, "b")];
    expect(evaluateAxis(entries, totals, 60, () => target, {}, { 风: 4 }).valid).toBe(false);
    expect(evaluateAxis(entries, totals, 60, () => target, {}, { 风: 5 }).valid).toBe(true);
    // 开场按 MARK_CAP 封顶，多给的也不算
    expect(evaluateAxis([entry({ 风: 6 })], totals, 60, () => target, {}, { 风: 99 }).valid).toBe(false);
  });
});

describe("命中人数", () => {
  const component = {
    key: "c1", name: "", label: "", sourceText: "", basis: "ATK" as const,
    ratio: 100, hits: 1, element: "火", type: "normal" as const, category: "普攻", canCrit: false,
  };
  const target = { level: 60, defense: 0, elementResistance: 0, resistance: 0, suppression: false, advantage: 0 };
  const totals = { "1": 1000 };

  it("命中 N 名敌人就是把这一段的伤害乘 N", () => {
    const run = (hits: number) => evaluateAxis(
      [{ component, hits, consume: {}, produce: {} }],
      totals, 60, () => target, {}, {},
    ).total;
    const one = run(1);
    expect(one).toBeGreaterThan(0);
    expect(run(5)).toBeCloseTo(one * 5, 6);
    expect(run(20)).toBeCloseTo(one * 20, 6);
  });

  it("缺省或越界都收敛到 1–20", () => {
    const run = (hits: number | undefined) => evaluateAxis(
      [{ component, hits, consume: {}, produce: {} }],
      totals, 60, () => target, {}, {},
    ).total;
    const one = run(1);
    expect(run(undefined)).toBeCloseTo(one, 6);
    expect(run(0)).toBeCloseTo(one, 6);
    expect(run(99)).toBeCloseTo(one * 20, 6);
  });

  it("存档里的命中会被保留并夹到 1–20", () => {
    const parsed = parseAxisShare({
      version: 1, heroId: "107001", groups: [],
      segments: [
        { id: "a", componentKey: "k", hits: 7, consume: {}, produce: {} },
        { id: "b", componentKey: "k", hits: 0, consume: {}, produce: {} },
        { id: "c", componentKey: "k", hits: 99, consume: {}, produce: {} },
        { id: "d", componentKey: "k", consume: {}, produce: {} },
      ],
    });
    expect(parsed?.segments.map((s) => s.hits)).toEqual([7, 1, 20, 1]);
  });
});
