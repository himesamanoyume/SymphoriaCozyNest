import { describe, expect, it } from "vitest";
import { exportGrades, heroGradeStore, parseGradesShare, setHeroGrade } from "../src/stores/heroGrades";

describe("角色定弦预设", () => {
  it("导入只接受 {version:1, grades} 且档位在 0–6", () => {
    expect(parseGradesShare({ version: 1, grades: { "107001": 6 } })).toEqual({ "107001": 6 });
    expect(parseGradesShare({ version: 2, grades: { "107001": 6 } })).toBeNull();
    expect(parseGradesShare({ version: 1, grades: { "107001": 7 } })).toBeNull();
    expect(parseGradesShare({ version: 1, grades: { "107001": "6" } })).toBeNull();
    expect(parseGradesShare([{ version: 1 }])).toBeNull();
    expect(parseGradesShare(null)).toBeNull();
  });

  it("导出是压缩 JSON，读回与设置一致", () => {
    heroGradeStore.set({});
    setHeroGrade("107001", 6);
    setHeroGrade("107002", 3);
    const text = exportGrades();
    expect(text).not.toContain("\n");
    expect(parseGradesShare(JSON.parse(text))).toEqual({ "107001": 6, "107002": 3 });
  });

  it("档位超出范围时夹到 0–6，设成 0 等于取消预设", () => {
    heroGradeStore.set({});
    setHeroGrade("107001", 9);
    expect(heroGradeStore.get()["107001"]).toBe(6);
    setHeroGrade("107001", 0);
    expect(heroGradeStore.get()["107001"]).toBeUndefined();
  });
});
