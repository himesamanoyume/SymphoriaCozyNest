import { useCallback } from "react";
import { createPersistentStore, useStoreValue } from "./persist";

// wiki 的资质上界是「世界 1」基准：世界 2 +3、世界 3 +11、世界 4–7 +18（累增）。
// 世界 4–7 同档，来自 Wiki 全工种资质区间表（如鹰嘴兽照料 50–75 / 52–78 / 59–86 / 65–93）。
export const WORLD_DEFAULT_CUMULATIVE: Record<number, number> = {
  1: 0,
  2: 3,
  3: 11,
  4: 18,
  5: 18,
  6: 18,
  7: 18,
};

export interface WorldState {
  level: number;
  bonus: Record<number, number>;
}

const LEVELS = [1, 2, 3, 4, 5, 6, 7];
const LEGACY_BONUS = [0, 3, 11, 18, 0, 0, 0];

function normalizeWorld(raw: unknown): WorldState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Partial<WorldState>;
  const level = Number(data.level);
  if (!Number.isInteger(level) || level < 1 || level > 7) return null;
  const source = data.bonus && typeof data.bonus === "object" ? (data.bonus as Record<string, unknown>) : {};
  const bonus: Record<number, number> = {};
  for (const lv of LEVELS) {
    const value = Number(source[lv] ?? WORLD_DEFAULT_CUMULATIVE[lv] ?? 0);
    bonus[lv] = Number.isFinite(value) ? value : 0;
  }
  // 旧版本把世界 5–7 留成 0；如果 1–4 仍是旧默认，说明没改过表，直接把 5–7 升到 18。
  if (LEVELS.every((lv) => bonus[lv] === LEGACY_BONUS[lv - 1])) {
    for (const lv of [5, 6, 7]) bonus[lv] = 18;
  }
  return { level, bonus };
}

export const worldStore = createPersistentStore<WorldState>({
  key: "symphoria.world.v1",
  version: 1,
  fallback: () => ({ level: 1, bonus: { ...WORLD_DEFAULT_CUMULATIVE } }),
  migrate: normalizeWorld,
  validate: (value): value is WorldState => {
    if (!value || typeof value !== "object") return false;
    const state = value as WorldState;
    return (
      Number.isInteger(state.level) &&
      state.level >= 1 &&
      state.level <= 7 &&
      !!state.bonus &&
      typeof state.bonus === "object"
    );
  },
});

export function useWorld() {
  const state = useStoreValue(worldStore);
  const setLevel = useCallback((level: number) => {
    worldStore.set((s) => ({ ...s, level }));
  }, []);
  const setBonus = useCallback((level: number, value: number) => {
    worldStore.set((s) => ({ ...s, bonus: { ...s.bonus, [level]: value } }));
  }, []);
  const bonus = Number(state.bonus[state.level] ?? 0);
  return { level: state.level, bonus, bonusTable: state.bonus, setLevel, setBonus };
}
