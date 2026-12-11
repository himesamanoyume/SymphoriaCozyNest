import { describe, expect, it } from "vitest";
import {
  distributeColumns,
  ensureLayout,
  moveLayout,
  noteLayoutStore,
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
});
