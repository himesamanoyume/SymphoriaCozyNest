import { describe, expect, it } from "vitest";
import { moveLayout, noteLayoutStore } from "../src/stores/notebookLayout";

describe("笔记的列布局", () => {
  it("拖到另一列第一张卡上方时，成为该列的第一个", () => {
    noteLayoutStore.set([
      ["note:egg", "note:pet"],
      ["fac:star", "fac:hatch"],
      ["fac:wind"],
    ]);
    moveLayout("note:pet", "fac:star", true);
    expect(noteLayoutStore.get()).toEqual([
      ["note:egg"],
      ["note:pet", "fac:star", "fac:hatch"],
      ["fac:wind"],
    ]);
  });

  it("同一列内按前/后插入", () => {
    noteLayoutStore.set([["a", "b", "c"], ["d"], []]);
    moveLayout("a", "b", false);
    expect(noteLayoutStore.get()).toEqual([["b", "a", "c"], ["d"], []]);
  });
});
