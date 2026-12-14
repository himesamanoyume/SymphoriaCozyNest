export interface ElementFormula {
  formulas: [number, number, number];
  params: number[];
  tags: number[];
  type: number;
  element: number;
  weakBreak: number;
  unresolved?: boolean;
}

interface LevelOverride {
  rows: number[];
  duration: number;
  params: Record<number, number>;
}

export interface HeroFormulas {
  schema: 1;
  source: { gameVersion: string; exportVersion: string; sha256: string; rows: number };
  elements: Record<string, ElementFormula>;
  overrides: Record<string, LevelOverride>;
  issues: { el: string; reason: string }[];
}

export interface FormulaReference {
  skillId: string;
  level: number;
  elementId: number;
}

// TDElementFormulaTable 公式 2：Q/R/S/U 在同一乘区累加，不能逐档相乘。
const milestones = [[1, 17], [2, 18], [4, 19], [6, 21]] as const;
export function resolveHeroFormula(data: HeroFormulas, ref: FormulaReference, grade: number) {
  const { skillId, level, elementId } = ref;
  const config = data.elements[elementId];
  const row = data.overrides[`${skillId}:${level}:${elementId}`];
  if (!config || !row || config.unresolved) return null;
  const id = config.formulas[1];
  const param = (index: number) => row.params[index] ?? config.params[index - 1] ?? 0;
  const base = param(1);
  if (base <= 0) return null;
  const evidence = { ...ref, formula: id, rows: row.rows };
  if (config.type === 5 && id === 104) {
    return { kind: 'heal', basis: 'MAXHP', ratio: base / 100, evidence } as const;
  }
  if (![1, 2, 6, 7].includes(config.type) || ![2, 23, 101].includes(id)) return null;
  const bonus = id === 2 ? milestones.reduce((sum, [min, slot]) => sum + (grade >= min ? param(slot) : 0), 0) : 0;
  return {
    kind: 'damage', basis: id === 23 ? 'DEF' : 'ATK',
    ratio: base * (10000 + bonus) / 1e6, baseRatio: base / 100, gradeBonusBp: bonus, evidence,
  } as const;
}
