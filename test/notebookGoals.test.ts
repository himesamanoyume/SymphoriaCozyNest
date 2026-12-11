import { describe, expect, it } from "vitest";
import { heroGoalGaps, petGoalGaps, type NotebookData } from "../src/logic/notebookGoals";
import type { Note } from "../src/notebook";

const data = {
  loadout: { heroes: [{ id: "h1" }], equipment: [] },
  heroes: { h1: { skills: [] } },
  pets: { p1: {} },
  cultivation: { axes: [{ id: "5", name: "生命" }], factors: [], pets: {} },
  souls: { items: {}, maxStar: 5, version: "test" },
} as unknown as NotebookData;

const emptyHeroGoal = { level: "", grade: "", skills: {}, equipment: [null, null, null, null, null], soul: null };
const emptyPetGoal = {
  level: "",
  shiny: "" as const,
  grades: {},
  stats: {},
  potentials: {},
  factors: Array<string>(8).fill(""),
};

describe("笔记目标差距", () => {
  it("角色：目标低于当前算达成，高于当前列出差距", () => {
    const reached = {
      id: "n1",
      kind: "hero",
      heroId: "h1",
      current: { ...emptyHeroGoal, level: "10" },
      target: { ...emptyHeroGoal, level: "5" },
    } as Note;
    const gaps = heroGoalGaps(reached as Extract<Note, { kind: "hero" }>, data);
    expect(gaps.hasTarget).toBe(true);
    expect(gaps.gaps).toEqual([]);

    const behind = {
      ...reached,
      target: { ...emptyHeroGoal, level: "99" },
    } as Extract<Note, { kind: "hero" }>;
    expect(heroGoalGaps(behind, data).gaps.join()).toContain("角色等级差");
  });

  it("角色不在数据里时不算已设定目标", () => {
    const note = {
      id: "n2",
      kind: "hero",
      heroId: "missing",
      current: emptyHeroGoal,
      target: { ...emptyHeroGoal, level: "1" },
    } as Extract<Note, { kind: "hero" }>;
    expect(heroGoalGaps(note, data).hasTarget).toBe(false);
  });

  it("奇波：六维当前值达标时不报差距", () => {
    const note = {
      id: "n3",
      kind: "pet",
      petId: "p1",
      current: { ...emptyPetGoal, stats: { "5": "50" } },
      target: { ...emptyPetGoal, stats: { "5": "40" } },
    } as Extract<Note, { kind: "pet" }>;
    const gaps = petGoalGaps(note, data);
    expect(gaps.hasTarget).toBe(true);
    expect(gaps.gaps).toEqual([]);

    const behind = { ...note, target: { ...emptyPetGoal, stats: { "5": "60" } } };
    expect(petGoalGaps(behind, data).gaps.join()).toContain("生命差 10");
  });
});
