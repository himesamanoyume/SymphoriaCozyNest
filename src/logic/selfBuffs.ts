import type { StatBundle } from "./stats";
import type { TeamMods } from "./damage";
import { parseSelfBuffText } from "./team";
import type { LayerInput } from "./layers";
import { dynamicSelfSkills } from '../combat/rules/mainSkills';

interface SkillLike {
  id?: string;
  title: string;
  levels: { level: number; description?: string }[];
}

interface HeroSkillsLike {
  name: string;
  skills: SkillLike[];
}

export interface SelfBuffResult {
  bundles: StatBundle[];
  mods: TeamMods;
}

/**
 * 主控自己技能里的「自身 / 携带者」面板效果。
 * 同名描述只算一次（被动技能常与主动技重复）。
 */
export function collectSelfSkillBuffs(
  hero: HeroSkillsLike | undefined,
  levels: Readonly<Record<string, number>> = {},
  layers: LayerInput = {},
): SelfBuffResult {
  const bundles: StatBundle[] = [];
  const mods: TeamMods = {};
  if (!hero) return { bundles, mods };
  const seen = new Set<string>();
  for (const skill of hero.skills) {
    const selected = skill.id ? levels[skill.id] : undefined;
    const level = skill.levels.find((item) => item.level === selected) ?? skill.levels[skill.levels.length - 1];
    const text = level?.description ?? "";
    if (!text || seen.has(text)) continue;
    seen.add(text);
    if (layers.eventAxis && skill.id && (dynamicSelfSkills.has(skill.id) || /^被动技能\d+$/.test(skill.title)
      || (!skill.id.endsWith('61') && !layers.castSkills?.includes(skill.id)))) continue;
    const parsed = parseSelfBuffText(text, layers);
    if (Object.keys(parsed.attributes).length) {
      bundles.push({ name: `主控 · ${hero.name} · ${skill.title}`, sourceId: skill.id, attributes: parsed.attributes, white: false, detail: text });
    }
    for (const kind of ["damage", "overloadDamage", "allElement", "vulnerability", "breakDamage", "breakNonOverload"] as const) {
      const value = parsed.mods[kind];
      if (value) mods[kind] = (mods[kind] ?? 0) + value;
    }
    for (const [element, value] of Object.entries(parsed.mods.overloadElement ?? {})) {
      mods.overloadElement ??= {};
      mods.overloadElement[element] = (mods.overloadElement[element] || 0) + value;
    }
  }
  return { bundles, mods };
}
