import { createPersistentStore, useStoreValue } from "./persist";
import type { AxisGroup, AxisSegmentState } from "../logic/axis";

/** 输出轴预设：按角色存档，切回来时直接套用段与组。 */
export interface AxisPreset {
  id: string;
  name: string;
  heroId: string;
  petFacts?: import('../combat/rules/petFacts').PetFacts;
  supportFacts?: import('../combat/rules/supportFacts').SupportFacts;
  favorability?: import('../combat/rules/favorability').Favorability;
  segments: AxisSegmentState[];
  groups: AxisGroup[];
  savedAt: number;
}

export const axisPresetStore = createPersistentStore<AxisPreset[]>({
  key: "symphoria.axis.presets.v1",
  version: 1,
  fallback: () => [],
  validate: (value): value is AxisPreset[] => Array.isArray(value),
});

export function useAxisPresets(heroId?: string): AxisPreset[] {
  const presets = useStoreValue(axisPresetStore);
  return heroId ? presets.filter((preset) => preset.heroId === heroId).sort((a, b) => b.savedAt - a.savedAt) : [];
}

export function deleteAxisPreset(heroId: string, id: string) {
  axisPresetStore.set((prev) => prev.filter((item) => item.heroId !== heroId || item.id !== id));
}

/** 保存（同名同角色直接覆盖），返回这条预设。 */
export function saveAxisPreset(preset: Omit<AxisPreset, "id" | "savedAt">): AxisPreset {
  const name = preset.name.trim();
  const now = Date.now();
  const next: AxisPreset = {
    ...preset,
    name,
    ...(preset.petFacts ? { petFacts: Object.fromEntries(Object.entries(preset.petFacts).map(([id, facts]) => [id, { ...facts }])) } : {}),
    ...(preset.supportFacts ? { supportFacts: structuredClone(preset.supportFacts) } : {}),
    ...(preset.favorability ? { favorability: { ...preset.favorability } } : {}),
    segments: structuredClone(preset.segments),
    groups: preset.groups.map((group) => ({ ...group })),
    id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
    savedAt: now,
  };
  axisPresetStore.set((prev) => {
    const kept = prev.filter((item) => !(item.heroId === preset.heroId && item.name === name));
    return [...kept, next];
  });
  return next;
}

export function findAxisPreset(id: string): AxisPreset | null {
  return axisPresetStore.get().find((preset) => preset.id === id) ?? null;
}
