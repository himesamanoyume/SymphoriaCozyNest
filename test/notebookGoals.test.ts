import { describe, expect, it } from "vitest";
import { heroGoalGaps, mountGoalGaps, petGoalGaps, type NotebookData } from "../src/logic/notebookGoals";
import { decodeNotebook, mountNote, type Note } from "../src/notebook";
import { mountCatalog } from '../src/logic/mounts';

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
  it('每种坐骑只出现一次，多模式分别比较，清空目标后不再算毕业', () => {
    expect(mountCatalog).toHaveLength(50);
    expect(mountGoalGaps(mountNote()).hasTarget).toBe(false);
    const note = mountNote('500068');
    expect(note.target.speeds).toEqual({ 背骑飞行: '660', 游泳: '959' });
    note.current.speeds = { 背骑飞行: '650', 游泳: '959' };
    expect(mountGoalGaps(note).gaps).toEqual(['背骑飞行速度差 10']);
    note.target.speeds = { 背骑飞行: '640' };
    expect(mountGoalGaps(note)).toEqual({ hasTarget: true, gaps: [] });
    note.target.speeds = {};
    expect(mountGoalGaps(note).hasTarget).toBe(false);
    Object.assign(note.target, { level: '80', bond: '6', shiny: 'yes' });
    Object.assign(note.current, { level: '75', bond: '5', shiny: 'no' });
    expect(mountGoalGaps(note).gaps).toEqual(['等级差 5', '牵绊差 1', '需要闪光个体']);
    expect(mountNote('500295').target.speeds.游泳).toBe('1000');
  });

  it('固定坐骑只需标记一次获得，附加培养要求仍需分别满足', () => {
    const note = mountNote('500309');
    expect(note.target.speeds).toEqual({});
    expect(mountGoalGaps(note).gaps).toEqual(['尚未获得坐骑']);
    note.obtained = true;
    expect(mountGoalGaps(note)).toEqual({ hasTarget: true, gaps: [] });
    note.target.level = '60';
    expect(mountGoalGaps(note).gaps).toEqual(['等级待填写（目标 60）']);
  });

  it('新旧笔记可混合导入，拒绝不存在的坐骑、错位模式与特殊形态闪光', () => {
    const notes = mountCatalog.map(m => mountNote(m.id, `m-${m.id}`));
    const egg = { kind: 'egg', id: 'egg', attempts: 0, obtained: false, eggId: '' };
    const backup = { version: 1, facilities: [], notes: [egg, ...notes, mountNote()] };
    expect(decodeNotebook(JSON.parse(JSON.stringify(backup)))).toEqual({ facilities: [], notes: backup.notes });
    expect(decodeNotebook([])).toEqual({ facilities: [] });
    const normal = mountNote('500023'), fixed = mountNote('500297');
    for (const invalid of [mountNote('500613'), { ...normal, target: { ...normal.target, speeds: { 陆行: '1' } } },
      { ...normal, current: { ...normal.current, bond: '11' } }, { ...fixed, target: { ...fixed.target, shiny: 'yes' } }]) {
      expect(() => decodeNotebook({ ...backup, notes: [egg, invalid] })).toThrow();
    }
  });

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

  it("奇波潜能按档位比较旧存档，目标与差距使用游戏评级", () => {
    const compare = (current: string, target: string) => petGoalGaps({
      id: 'n4', kind: 'pet', petId: 'p1',
      current: { ...emptyPetGoal, potentials: { '5': current } },
      target: { ...emptyPetGoal, potentials: { '5': target } },
    }, data);
    expect(compare('', '9').gaps).toEqual(['生命潜能待填写（目标 SSS）']);
    expect(compare('6', '7').gaps).toEqual(['生命潜能 A → S']);
    expect(compare('8', '7').gaps).toEqual([]);
    expect(compare('8', '').hasTarget).toBe(false);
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
