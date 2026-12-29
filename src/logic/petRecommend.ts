import { ELEMENT_ATTR, hitTags, lightTagged } from './damage';
import { petExtraEffects, petSkillEffects } from './petEffects';
import { computePetPanel, defaultPetBuild, factorSlotKey, factorIndex, mutableFactors, shinyFactors, type PetBuild, type PetBuildData, type PetProfile } from './petBuild';
import { petTeamBuffs, type BuffParseOptions, type PetSkillData } from './team';
import type { DamageComponent } from './skills';
import type { OutputAction } from './outputObjective';

export function trainingAxes(pet: PetSkillData, profile: PetProfile): string[] {
  const scalingAxes = [...pet.skills.filter(s => s.category === '特技'), ...profile.traits].flatMap(s =>
    (petSkillEffects.get(s.id) ?? petExtraEffects.get(s.id))?.effects.flatMap(e =>
      'amount' in e && typeof e.amount !== 'number' ? [e.amount.scale.attribute] : []) ?? []);
  return [...new Set([...scalingAxes, ...profile.recommended])];
}

function relevance(d: DamageComponent, id: string): number {
  if(id.startsWith('21:'))return Number(hitTags(d).includes(Number(id.slice(3))));
  if(id==='1229:38'&&!lightTagged(d))return 0;
  const basis = d.basis === 'ATK' ? '1' : d.basis === 'DEF' ? '3' : '5';
  if (id === `100${basis}` || id === '21' || id === '29' || id === ELEMENT_ATTR[d.element]) return d.type === 'true' && id !== `100${basis}` ? 0 : 1;
  if (id === `200${basis}`) return 7;
  if (id === '1229' || id === '1229:38' || id === '2229') return d.type === 'overload' ? 1 : 0.15;
  if (id === '231') return d.type === 'overload' ? 1 : 0;
  if (id === '7' || id === '8') return d.type === 'normal' && d.canCrit ? 0.5 : 0;
  return 0;
}

/**
 * 一次填满整只奇波：满级、六维潜能全 9、决定闪光、8 个因子一次选齐。
 * 先按可作用于主控的收益排序，再用客户端该物种推荐池补位，避免拿无关因子凑数。
 */
export function recommendPetBuild(data: PetBuildData, profile: PetProfile, pet: PetSkillData, objective: DamageComponent, opts: BuffParseOptions, _current = defaultPetBuild(profile), supportsOnly = false, actions?: OutputAction[], facts?: import('../combat/rules/petProgram').PetCastFacts): PetBuild {
  const index = factorIndex(data);
  const build: PetBuild = {
    ...defaultPetBuild(profile),
    level: profile.maxLevel ?? 100,
    potentials: Object.fromEntries(profile.axes.map((a) => [a.id, 9])),
    learned: [],
    shiny: true,
    shinyFactor: null,
  };
  const baseline = computePetPanel(data, profile, build, []).base;
  const priorities = trainingAxes(pet, profile);
  const weights = new Map<string, number>();
  const weightFor = (attribute: string) => {
    const cached = weights.get(attribute);
    if (cached !== undefined) return cached;
    const value = actions?.length ? actions.reduce((sum, action) => sum + action.weight * (
      action.parts.reduce((partSum, alternatives) => partSum + Math.max(...alternatives.map(d => relevance(d, attribute))), 0) / action.parts.length
    ), 0) : relevance(objective, attribute);
    weights.set(attribute, value);
    return value;
  };
  const rank = (id: string) => {
    const factor = index.get(id);
    if (!factor) return 0;
    const innate = profile.innate.includes(id);
    const shiny = factor.rarity === 6;
    const trial = { ...build, innate: innate ? id : null, learned: innate || shiny ? [] : [id], shiny, shinyFactor: shiny ? id : null };
    const team = petTeamBuffs(pet, opts, { data, profile, build: trial, facts }).find(b => b.id === id);
    // 单只培养优先自身六维与搭档增益。全队易伤由求解器按整队分配，不能让每只都锁定同一闪光。
    const direct = Object.entries(team?.attributes ?? {}).reduce((n, [a, v]) => n + weightFor(a) * v, 0);
    if (supportsOnly) return Math.max(0, direct);
    const { total } = computePetPanel(data, profile, trial, [factor]);
    const personal = priorities.reduce((n, a, i) => n + Math.max(0, (total[a] ?? 0) - (baseline[a] ?? 0)) / Math.max(1, baseline[a] ?? 0) / (i + 1), 0);
    return Math.max(0, direct) + Math.min(0.99, personal / (1 + personal));
  };
  const pick = (factors: typeof data.factors) =>
    factors
      .map((f) => ({ factor: f, value: rank(f.id), rarity: f.rarity }))
      .sort((a, b) => b.value - a.value || b.rarity - a.rarity || a.factor.id.localeCompare(b.factor.id))[0]?.factor ?? null;

  const innate = pick(profile.innate.flatMap((id) => index.has(id) && !index.get(id)!.unresolved ? [index.get(id)!] : []));
  build.innate = innate?.id ?? null;
  const occupied = new Set(innate ? [factorSlotKey(innate)] : []);

  // 闪光个体按毕业口径默认带上；没有专属因子时退回非闪光。
  const shiny = pick(shinyFactors(data, profile).filter(f => !occupied.has(factorSlotKey(f))));
  build.shinyFactor = shiny?.id ?? null;
  build.shiny = Boolean(shiny);
  if (shiny) occupied.add(factorSlotKey(shiny));

  const suggested = new Set(profile.suggested);
  const petElements = String(pet.element || "").split(/[、,，/]/).map((s) => s.trim()).filter(Boolean);
  const wrongElement = (description: string) => {
    const m = /([火风地木冰水雷光暗])属性伤害/.exec(description);
    return !!m && !petElements.includes(m[1]);
  };
  const candidates = mutableFactors(data, profile)
    .filter((f) => f.rarity >= 3 && !f.unresolved && !wrongElement(f.description))
    .map((f) => ({ id: f.id, value: rank(f.id), rarity: f.rarity, suggested: suggested.has(f.id) ? 1 : 0 }))
    .sort((a, b) => b.value - a.value || b.suggested - a.suggested || b.rarity - a.rarity || a.id.localeCompare(b.id));
  const slots = 7 - Number(build.shiny);
  for (const entry of candidates) {
    if (build.learned.length >= slots) break;
    const key = factorSlotKey(index.get(entry.id)!);
    if (occupied.has(key)) continue;
    occupied.add(key);
    build.learned.push(entry.id);
  }
  return build;
}
