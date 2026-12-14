import type { DamageComponent } from './skills';
import { computePetPanel, defaultPetBuild, petSkillText, selectedFactors, type PetBuild, type PetBuildData } from './petBuild';
import { petTechniques, plannedCastCount, type PetSkillData } from './team';
import { computeDamage, mergeTeamMods, type DamageResult, type TargetProfile, type TeamMods } from './damage';
import { resolvedAttributes, resolvedVulnerability, type EffectContext, type EffectSource } from './effects';
import { petExtraEffects, petSkillEffects } from './petEffects';
import { applyOpening, type PetOpening } from '../combat/rules/petOpening';
import { petContactRules, techniqueParts } from '../combat/rules/petHits';

export function petTechniqueDamage(pet: PetSkillData): DamageComponent[] {
  return techniqueParts(petTechniques(pet)[0]);
}

export function petOutputPanel(data: PetBuildData, id: string, input?: PetBuild) {
  const profile = data.pets[id];
  if (!profile) return null;
  const build = input ?? defaultPetBuild(profile);
  const factors = selectedFactors(data, profile, build);
  const panel = computePetPanel(data, profile, build, factors);
  const totals: Record<string, number> = { '8': 15000, ...panel.total };
  for (const f of factors) {
    if (!f.static || f.unresolved) continue;
    for (const [id, value] of Object.entries(f.attributes)) {
      if (['8', '21', '29', '107', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60'].includes(id)) {
        totals[id] = (totals[id] ?? 0) + value;
      }
    }
  }
  return { level: panel.level, totals, base: panel.base, factors };
}

/** 轴首的奇波特技用奇波自身的面板。攻击后叠加的特性、易伤只作用于后续命中。 */
export function evaluatePetTechnique(
  data: PetBuildData | undefined,
  id: string | null,
  pet: PetSkillData | undefined,
  build: PetBuild | undefined,
  targetFor: (element: string) => TargetProfile,
  opening: PetOpening = { attributes: {}, allElement: 0 },
) {
  const parts: { component: DamageComponent; damage: number; result: DamageResult }[] = [];
  const panel = data && id ? petOutputPanel(data, id, build) : null;
  const skill = pet && petTechniques(pet)[0];
  if (!panel || !skill || !pet || !id || !data) return { parts, total: 0 };
  const traits = data.pets[id].traits;
  const context: EffectContext = { targetKind: 'pet', targetElements: pet.element.split(/[、/]/), isSelf: true,
    sourceBase: panel.base, sourceTotal: { ...panel.totals } };
  const source = petSkillEffects.get(skill.id) ?? petExtraEffects.get(skill.id);
  if (source) for (const [attr, value] of Object.entries(resolvedAttributes(source, context))) {
    panel.totals[attr] = (panel.totals[attr] ?? 0) + value;
  }
  const initial = applyOpening(panel.totals, panel.base, traits, panel.factors, opening);
  const triggers = [...traits, ...panel.factors, skill].map(s => s.id).filter(id => petContactRules.has(id))
    .map(id => petExtraEffects.get(id) ?? petSkillEffects.get(id)).filter((e): e is EffectSource => !!e);
  const max = Math.max(0, ...triggers.flatMap(s => s.effects.map(e => e.maxStacks ?? 1)));
  const times = plannedCastCount('特技', petSkillText(skill));
  let contacts = 0;
  for (const [index, segment] of techniqueParts(skill).entries()) {
    // 疾风圣羽先发射再引爆，只有第二段享受本次特技的暴击率。
    if (skill.id === '50005601' && index === 1) panel.totals['7'] = (panel.totals['7'] ?? 0) + 500;
    for (let left = segment.hits; left > 0;) {
      const hits = contacts < max ? 1 : left;
      const component = hits === segment.hits ? segment : { ...segment, key: `${segment.key}:${contacts}`, hits };
      const totals = contacts && max ? { ...panel.totals } : panel.totals;
      let mods: TeamMods = initial;
      if (contacts) for (const effect of triggers) {
        const ctx = { ...context, layers: contacts };
        const attack = resolvedAttributes(effect, ctx)['1001'];
        if (attack) totals['1'] += panel.base['1'] * attack / 1e4;
        const { all, elements } = resolvedVulnerability(effect, ctx);
        mods = mergeTeamMods(mods, { vulnerability: all, vulnerabilityElement: elements });
      }
      const result = computeDamage(component, totals, panel.level, targetFor(component.element), mods);
      parts.push({ component, damage: result.expected * times, result });
      contacts += hits;
      left -= hits;
    }
  }
  return { parts, total: parts.reduce((sum, part) => sum + part.damage, 0) };
}
