import { describe, expect, it } from "vitest";
import {
  balanceColumns,
  columnsFor,
  distributeColumns,
  ensureLayout,
  migrateLayouts,
  moveLayout,
  moveLayoutMany,
  noteLayoutStore,
  prependLayout,
  remapColumns,
  removeLayout,
  roundRobinInverse,
} from "../src/stores/notebookLayout";
import { noteOrderStore } from "../src/stores/notebookOrder";

describe("笔记的列布局", () => {
  it("拖到另一列第一张卡上方时，成为该列的第一个", () => {
    noteLayoutStore.set({
      "3": [
        ["note:egg", "note:pet"],
        ["fac:star", "fac:hatch"],
        ["fac:wind"],
      ],
    });
    moveLayout(3, "note:pet", "fac:star", true);
    expect(noteLayoutStore.get()["3"]).toEqual([
      ["note:egg"],
      ["note:pet", "fac:star", "fac:hatch"],
      ["fac:wind"],
    ]);
  });

  it("同一列内按前/后插入", () => {
    noteLayoutStore.set({ "3": [["a", "b", "c"], ["d"], []] });
    moveLayout(3, "a", "b", false);
    expect(noteLayoutStore.get()["3"]).toEqual([["b", "a", "c"], ["d"], []]);
  });

  it("多选时整组搬走，块内保持阅读顺序", () => {
    noteLayoutStore.set({ "3": [["a", "b"], ["c", "d"], ["e"]] });
    // 阅读顺序 = a,c,b,d,e；选 {b,c} 时块顺序应是 c,b。
    moveLayoutMany(3, ["b", "c"], "e", true);
    expect(noteLayoutStore.get()["3"]).toEqual([["a"], ["d"], ["c", "b", "e"]]);
    expect(noteLayoutStore.get()["3"].flat()).toEqual(["a", "d", "c", "b", "e"]);
  });

  it("多选里包含目标卡时不移动，目标不存在时不丢卡", () => {
    const original = [["a", "b"], ["c", "d"], ["e"]];
    noteLayoutStore.set({ "3": original });
    moveLayoutMany(3, ["b", "c"], "c", true);
    expect(noteLayoutStore.get()["3"]).toEqual(original);

    moveLayoutMany(3, ["a", "e"], "nope", false);
    expect(noteLayoutStore.get()["3"].flat().sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(new Set(noteLayoutStore.get()["3"].flat()).size).toBe(5);
  });

  it("5 列变 2 列再变回 5 列时恢复原来的摆放", () => {
    const notes = ["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8", "n9", "n10"];
    const facilities = ["f1", "f2", "f3", "f4", "f5"];
    const keys = [...notes.map((id) => `note:${id}`), ...facilities.map((uid) => `fac:${uid}`)];
    const five = distributeColumns(keys, 5);
    noteLayoutStore.set({ "5": five });
    noteOrderStore.set(roundRobinInverse(five));

    ensureLayout(notes, facilities, 2);
    expect(noteLayoutStore.get()["2"]).toHaveLength(2);
    ensureLayout(notes, facilities, 5);
    expect(noteLayoutStore.get()["5"]).toEqual(five);
  });

  it("手动摆放后再收窄/加宽仍恢复手动摆放", () => {
    const notes = ["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8", "n9", "n10"];
    const five = distributeColumns(notes.map((id) => `note:${id}`), 5);
    noteLayoutStore.set({ "5": five });
    noteOrderStore.set(roundRobinInverse(five));
    moveLayout(5, "note:n2", "note:n1", true);
    const arranged = noteLayoutStore.get()["5"];

    ensureLayout(notes, [], 2);
    ensureLayout(notes, [], 5);
    expect(noteLayoutStore.get()["5"]).toEqual(arranged);
  });

  it("5 列缩到 2 列时按列映射，不把同一旧列拆到两列", () => {
    const keys = Array.from({ length: 15 }, (_, i) => `note:n${i}`);
    const five = distributeColumns(keys, 5);
    noteLayoutStore.set({ "5": five });
    noteOrderStore.set(roundRobinInverse(five));

    ensureLayout(keys.map((key) => key.slice(5)), [], 2);
    const two = noteLayoutStore.get()["2"];
    expect(two).toHaveLength(2);
    expect([...two.flat()].sort()).toEqual([...keys].sort());
    expect(two[0][0]).toBe(five[0][0]);

    for (const column of five) {
      const home = two.findIndex((target) => target.includes(column[0]));
      expect(column.every((key) => two[home].includes(key))).toBe(true);
      expect(two[home].filter((key) => column.includes(key))).toEqual(column);
    }
  });

  it("5 列缩到 2 列时，旧第 3 列的第一张卡落在右列顶部", () => {
    const keys = Array.from({ length: 15 }, (_, i) => `note:n${i}`);
    const five = distributeColumns(keys, 5);
    noteLayoutStore.set({ "5": five });
    noteOrderStore.set(roundRobinInverse(five));

    ensureLayout(keys.map((key) => key.slice(5)), [], 2);
    expect(noteLayoutStore.get()["2"][1][0]).toBe(five[2][0]);
  });

  it("2 列加宽到 4 列时四列都分到卡片且不丢卡", () => {
    const keys = Array.from({ length: 12 }, (_, i) => `note:n${i}`);
    const two = distributeColumns(keys, 2);
    noteLayoutStore.set({ "2": two });
    noteOrderStore.set(roundRobinInverse(two));

    ensureLayout(keys.map((key) => key.slice(5)), [], 4);
    const four = noteLayoutStore.get()["4"];
    expect(four).toHaveLength(4);
    expect(four.every((column) => column.length > 0)).toBe(true);
    expect([...four.flat()].sort()).toEqual([...keys].sort());
    expect(four[0][0]).toBe(two[0][0]);
  });

  it("显示用的列布局与 ensureLayout 的结果一致", () => {
    const keys = Array.from({ length: 9 }, (_, i) => `note:n${i}`);
    const three = distributeColumns(keys, 3);
    const layouts = { "3": three };
    const noteKeys = keys;
    expect(columnsFor(layouts, noteKeys, [], 3)).toEqual(three);
    expect(columnsFor(layouts, noteKeys, [], 2)).toEqual(remapColumns(three, 2));
  });

  it("卡片堆在首列时摊平到各列，不再留下整列空洞", () => {
    const keys = Array.from({ length: 7 }, (_, i) => `note:n${i}`);
    const pile = [[...keys], [], [], [], []];
    expect(balanceColumns(pile)).toEqual(distributeColumns(keys, 5));

    // 旧数据读回来就摊平；用户自己拖出来的空列则原样保留。
    expect(migrateLayouts({ "5": pile })).toEqual({ "5": distributeColumns(keys, 5) });
    expect(columnsFor({ "5": pile }, keys, [], 5)).toEqual(pile);
  });

  it("新卡加入后不再把已有卡片全挤在首列", () => {
    const first = "note:n0";
    noteLayoutStore.set({ "5": [[first], [], [], [], []] });
    noteOrderStore.set([first]);

    prependLayout(["note:n1"]);
    const five = noteLayoutStore.get()["5"];
    expect(five.every((column) => column.length > 0)).toBe(false); // 2 张卡填不满 5 列
    expect(five[0][0]).toBe("note:n1");
    expect(five.flat()).toContain(first);

    for (const key of ["note:n2", "note:n3", "note:n4"]) prependLayout([key]);
    const grown = noteLayoutStore.get()["5"];
    expect(grown.every((column) => column.length > 0)).toBe(true);
    expect(grown[0][0]).toBe("note:n4");
    expect([...grown.flat()].sort()).toEqual(["note:n0", "note:n1", "note:n2", "note:n3", "note:n4"]);
  });

  it("删掉一列里最后一张卡后，卡片重新摊开、不丢卡", () => {
    noteLayoutStore.set({ "3": [["note:n0"], ["note:n1"], ["note:n2"]] });
    noteOrderStore.set(["note:n0", "note:n1", "note:n2"]);
    removeLayout(["note:n0"]);
    const three = noteLayoutStore.get()["3"];
    expect([...three.flat()].sort()).toEqual(["note:n1", "note:n2"]);
    expect(three[0][0]).toBe("note:n1");
    expect(three.filter((column) => column.length > 0).length).toBe(2);
  });

  it("笔记堆在首列、设施堆在末列时（旧数据）迁移后摊平", () => {
    const notes = ["n1", "n2", "n3"];
    const facilities = ["f1", "f2", "f3", "f4"];
    const poisoned = [[...notes.map((id) => `note:${id}`)], [], [], [], [...facilities.map((uid) => `fac:${uid}`)]];
    const healed = migrateLayouts({ "5": poisoned })!["5"];
    expect(healed.every((column) => column.length > 0)).toBe(true);
    expect([...healed.flat()].sort()).toEqual([...poisoned.flat()].sort());
    expect(healed[0][0]).toBe(poisoned[0][0]);

    // 从这份旧布局派生出的其它列数同样不留空列。
    const shown = columnsFor({ "5": poisoned }, [...poisoned[0]], poisoned[4], 3);
    expect(shown.every((column) => column.length > 0)).toBe(true);
    expect([...shown.flat()].sort()).toEqual([...poisoned.flat()].sort());
  });

  it("重开页面时把上一轮拖出来的空列摊平", () => {
    const keys = ["note:n0", "note:n1", "note:n2"];
    noteLayoutStore.set({ "3": [[], ["note:n0"], ["note:n1", "note:n2"]] });
    noteOrderStore.set(keys);
    ensureLayout(["n0", "n1", "n2"], [], 3);
    const three = noteLayoutStore.get()["3"];
    expect(three.every((column) => column.length > 0)).toBe(true);
    expect([...three.flat()].sort()).toEqual(keys);
  });

  it("导入的卡片补进现有布局时不留空列", () => {
    const old = ["note:n0", "note:n1"];
    const imported = ["note:x0", "note:x1", "note:x2"];
    const layouts = { "3": [[old[0]!], [old[1]!], []] };
    const shown = columnsFor(layouts, [...old, ...imported], [], 3);
    expect(shown).toHaveLength(3);
    expect(shown.every((column) => column.length > 0)).toBe(true);
    expect([...shown.flat()].sort()).toEqual([...old, ...imported].sort());
    expect(shown[0][0]).toBe(imported[0]);
  });

  it("来回改宽度时每一档都不留空列、不丢卡，回到 5 列逐张还原", () => {
    const keys = Array.from({ length: 15 }, (_, i) => `note:n${i}`);
    const notes = keys.map((key) => key.slice(5));
    const five = distributeColumns(keys, 5);
    noteLayoutStore.set({ "5": five });
    noteOrderStore.set(roundRobinInverse(five));

    for (const count of [4, 3, 2, 1, 2, 3, 6, 4, 5]) {
      ensureLayout(notes, [], count);
      const stored = noteLayoutStore.get()[String(count)]!;
      expect(stored).toHaveLength(count);
      expect([...stored.flat()].sort()).toEqual([...keys].sort());
      if (keys.length >= count) expect(stored.every((column) => column.length > 0)).toBe(true);
    }
    expect(noteLayoutStore.get()["5"]).toEqual(five);
  });

  it("迁移时把旧版留下的一列堆叠摊平", () => {
    const keys = Array.from({ length: 7 }, (_, i) => `note:n${i}`);
    const migrated = balanceColumns([[keys[0]!], [], [keys[1]!, keys[2]!], [], [keys[3]!, keys[4]!, keys[5]!, keys[6]!]]);
    expect(migrated.every((column) => column.length > 0)).toBe(true);
    expect([...migrated.flat()].sort()).toEqual([...keys].sort());
    expect(roundRobinInverse(migrated)[0]).toBe(keys[0]);
  });
});
