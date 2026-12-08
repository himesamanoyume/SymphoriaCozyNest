import { useCallback, useEffect, useState } from "react";
import type { TrackedFacility } from "./types";

// wiki 的资质上界是「世界 1」基准；世界 2 +3、世界 3 再 +8、世界 4 再 +7（累增）
// 世界 5~7 目前未知，先留 0
export const WORLD_DEFAULT_CUMULATIVE: Record<number, number> = {
  1: 0,
  2: 3,
  3: 11,
  4: 18,
  5: 0,
  6: 0,
  7: 0,
};

const WK = "symphoria.world.v1";
const PK = "symphoria.progress.v1";

export interface WorldState {
  level: number;
  bonus: Record<number, number>;
}

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function useWorld() {
  const [state, setState] = useState<WorldState>(() =>
    readJSON<WorldState>(WK, { level: 1, bonus: WORLD_DEFAULT_CUMULATIVE })
  );

  useEffect(() => {
    try {
      localStorage.setItem(WK, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state]);

  const setLevel = useCallback((level: number) => {
    setState((s) => ({ ...s, level }));
  }, []);

  const setBonus = useCallback((level: number, value: number) => {
    setState((s) => ({ ...s, bonus: { ...s.bonus, [level]: value } }));
  }, []);

  const bonus = Number(state.bonus[state.level] ?? 0);
  return { level: state.level, bonus, bonusTable: state.bonus, setLevel, setBonus };
}

export function useProgress() {
  const [items, setItems] = useState<TrackedFacility[]>(() =>
    readJSON<TrackedFacility[]>(PK, [])
  );

  useEffect(() => {
    try {
      localStorage.setItem(PK, JSON.stringify(items));
    } catch {
      /* ignore */
    }
  }, [items]);

  const add = useCallback((facId: string, slotKeys: (string | null)[], limit: number) => {
    setItems((prev) => {
      const used = prev.filter((i) => i.fac === facId).length;
      if (used >= limit) return prev;
      return [
        ...prev,
        {
          uid: `${facId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fac: facId,
          slots: slotKeys.map((key) => ({ key, pet: null, score: "", talent: "", lv: 3 })),
        },
      ];
    });
  }, []);

  const remove = useCallback((uid: string) => {
    setItems((prev) => prev.filter((i) => i.uid !== uid));
  }, []);

  const updateSlot = useCallback(
    (uid: string, slotKey: string | null, patch: Record<string, unknown>) => {
      setItems((prev) =>
        prev.map((it) => {
          if (it.uid !== uid) return it;
          return {
            ...it,
            slots: it.slots.map((s) =>
              (s.key ?? "") === (slotKey ?? "") ? { ...s, ...patch } : s
            ),
          };
        })
      );
    },
    []
  );

  const replaceAll = useCallback((next: TrackedFacility[]) => setItems(next), []);
  const clear = useCallback(() => setItems([]), []);

  return { items, add, remove, updateSlot, replaceAll, clear };
}
