import { useCallback } from "react";
import { FACILITY_BY_ID } from "../logic";
import type { TrackedFacility } from "../types";
import { createPersistentStore, useStoreValue } from "./persist";
import { facilityKey } from "./notebookOrder";
import { prependLayout, removeLayout } from "./notebookLayout";

export function isTrackedFacility(value: unknown): value is TrackedFacility {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as TrackedFacility;
  return (
    typeof item.uid === "string" &&
    typeof item.fac === "string" &&
    FACILITY_BY_ID.has(item.fac) &&
    Array.isArray(item.slots) &&
    item.slots.every(
      (slot) =>
        !!slot &&
        typeof slot === "object" &&
        (slot.key === null || typeof slot.key === "string") &&
        (slot.pet === null || typeof slot.pet === "string") &&
        typeof slot.score === "string" &&
        typeof slot.talent === "string" &&
        typeof slot.lv === "number",
    )
  );
}

export const progressStore = createPersistentStore<TrackedFacility[]>({
  key: "symphoria.progress.v1",
  version: 1,
  fallback: () => [],
  migrate: (raw) => (Array.isArray(raw) ? raw.filter(isTrackedFacility) : null),
  validate: (value): value is TrackedFacility[] =>
    Array.isArray(value) && value.every(isTrackedFacility),
});

export function useProgress() {
  const items = useStoreValue(progressStore);

  const add = useCallback((facId: string, slotKeys: (string | null)[], limit: number) => {
    const uid = `${facId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    let added = false;
    progressStore.set((prev) => {
      const used = prev.filter((item) => item.fac === facId).length;
      if (used >= limit) return prev;
      added = true;
      return [
        {
          uid,
          fac: facId,
          slots: slotKeys.map((key) => ({ key, pet: null, score: "", talent: "", lv: 3 })),
        },
        ...prev,
      ];
    });
    if (added) prependLayout([facilityKey(uid)]);
  }, []);

  const remove = useCallback((uid: string) => {
    removeLayout([facilityKey(uid)]);
    progressStore.set((prev) => prev.filter((item) => item.uid !== uid));
  }, []);

  const updateSlot = useCallback((uid: string, slotKey: string | null, patch: Record<string, unknown>) => {
    progressStore.set((prev) =>
      prev.map((item) =>
        item.uid === uid
          ? {
              ...item,
              slots: item.slots.map((slot) =>
                (slot.key ?? "") === (slotKey ?? "") ? { ...slot, ...patch } : slot,
              ),
            }
          : item,
      ),
    );
  }, []);

  const replaceAll = useCallback((next: TrackedFacility[]) => {
    progressStore.set(next);
  }, []);
  const clear = useCallback(() => {
    removeLayout(progressStore.get().map((item) => facilityKey(item.uid)));
    progressStore.set([]);
  }, []);

  return { items, add, remove, updateSlot, replaceAll, clear };
}
