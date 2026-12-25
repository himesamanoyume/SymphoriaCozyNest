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

export type AxisPresetScope = "builds" | "rotation";

const buildPreset = (key: string) => createPersistentStore<AxisPreset[]>({
  key,
  version: 1,
  fallback: () => [],
  validate: (value): value is AxisPreset[] => Array.isArray(value),
});

/** 毕业搭配与排轴模拟的输出轴互不相干，预设分开存储，不能互相读取或删除。 */
export const axisPresetStore = buildPreset("symphoria.axis.presets.v1");
export const rotationAxisPresetStore = buildPreset("symphoria.rotation.presets.v1");
const presetStores = { builds: axisPresetStore, rotation: rotationAxisPresetStore };

export function useAxisPresets(heroId?: string, scope: AxisPresetScope = "builds"): AxisPreset[] {
  const presets = useStoreValue(presetStores[scope]);
  return heroId ? presets.filter((preset) => preset.heroId === heroId).sort((a, b) => b.savedAt - a.savedAt) : [];
}

export function deleteAxisPreset(heroId: string, id: string, scope: AxisPresetScope = "builds") {
  presetStores[scope].set((prev) => prev.filter((item) => !(item.heroId === heroId && item.id === id)));
}

/** 保存（同名同角色直接覆盖），返回这条预设。 */
export function saveAxisPreset(preset: Omit<AxisPreset, "id" | "savedAt">, scope: AxisPresetScope = "builds"): AxisPreset {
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
  presetStores[scope].set((prev) => {
    const kept = prev.filter((item) => !(item.heroId === preset.heroId && item.name === name));
    return [...kept, next];
  });
  return next;
}

export function findAxisPreset(id: string, scope: AxisPresetScope = "builds"): AxisPreset | null {
  return presetStores[scope].get().find((preset) => preset.id === id) ?? null;
}
