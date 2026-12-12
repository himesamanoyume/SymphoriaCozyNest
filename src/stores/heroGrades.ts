import { createPersistentStore, useStoreValue } from "./persist";

/** 每个角色预设的定弦档位（0 = 未设置）；换人时自动套用。 */
export type HeroGrades = Record<string, number>;

export const GRADE_MAX = 6;

const isGrades = (value: unknown): value is HeroGrades =>
  !!value && typeof value === "object" && !Array.isArray(value) &&
  Object.entries(value).every(([id, grade]) =>
    id.length > 0 && Number.isInteger(grade) && (grade as number) >= 0 && (grade as number) <= GRADE_MAX,
  );

export const heroGradeStore = createPersistentStore<HeroGrades>({
  key: "symphoria.heroGrades.v1",
  version: 1,
  fallback: () => ({}),
  migrate: (raw) => (isGrades(raw) ? raw : null),
  validate: isGrades,
});

export const useHeroGrades = () => useStoreValue(heroGradeStore);

/** 某个角色预设的定弦；没预设就是 0（和旧行为一致）。 */
export function gradeFor(heroId: string): number {
  return heroId ? heroGradeStore.get()[heroId] ?? 0 : 0;
}

export function setHeroGrade(heroId: string, grade: number) {
  if (!heroId) return;
  const next = { ...heroGradeStore.get() };
  if (grade > 0) next[heroId] = Math.min(GRADE_MAX, Math.round(grade));
  else delete next[heroId];
  heroGradeStore.set(next);
}

/** 导出形状：压缩 JSON，和输出轴、精灵笔记的分享格式同风格。 */
export function exportGrades(grades: HeroGrades = heroGradeStore.get()): string {
  return JSON.stringify({ version: 1, grades });
}

export function parseGradesShare(value: unknown): HeroGrades | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const share = value as { version?: unknown; grades?: unknown };
  if (share.version !== 1 || !isGrades(share.grades)) return null;
  return share.grades;
}
