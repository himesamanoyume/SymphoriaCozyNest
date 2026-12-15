import { selectedSkillLevel, type HeroData, type Equipment } from '../logic/loadout';
import { buffNameOf } from '../logic/stackPolicy';
import { soulDynamicTeam, soulTeamContribution, type SoulChoice, type SoulessenceData } from '../logic/soulessence';
import { type TeamMods } from '../logic/damage';
import { estimateLayers, type LayerInput } from '../logic/layers';
import { conditionMet, detectCondition } from '../logic/conditions';
import { appliesTo, filterTriggerableText, layersFromCasts, parseBuffText, TEAM_SCOPE, type BuffParseOptions, type PlannedCast } from '../logic/team';
import type { HeroSkillSelections, TeamHeroSkills, TeamMemberState } from './contracts';
import type { SupportPayment } from './optimizer/supportPlan';

/** 仅兼容没有步骤的旧汇总。不能把星鸣文字里的可选追击当成已经按键。 */
export function legacySupportLayers(casts: PlannedCast[], payments: readonly SupportPayment[]): LayerInput {
  const facts = layersFromCasts(casts), spentElements: Record<string, number> = {};
  for (const { element, count } of payments) spentElements[element] = (spentElements[element] ?? 0) + count;
  const chase = casts.filter(c => c.kind === '星携技' && /(?:^|[。\n])发起追击/.test(c.text)).length;
  return { ...facts, spentElements, marksSpent: payments.reduce((n, p) => n + p.count, 0), chase,
    pickups: {}, pickupEnergy: 0, pickupHeals: 0, kit: facts.kit && { ...facts.kit, pickup: false, pickupItems: [], chase } };
}

/**
 * Break 条件增伤：架势被破坏期间。
 * 「非超限伤害提高」进 breakNonOverload；不带「非超限」的进 breakDamage。
 */
export function parseBreakBonus(text: string, layers = 1): { damage: number; nonOverload: number } {
  const out = { damage: 0, nonOverload: 0 };
  if (!text) return out;
  for (const raw of text.split(/[。；\n]/)) {
    const s = raw.trim();
    if (!s || !/架势|Break|破韧/.test(s)) continue;
    const hit = /受到[^。]{0,8}伤害(?:提高|增加|提升)\s*([\d.]+)\s*%/.exec(s);
    if (!hit) continue;
    // 按调用方算出的实际层数，不按「至多 N 层」的上限乘。
    const value = Number(hit[1]) * Math.max(0, layers);
    if (/非超限/.test(s)) out.nonOverload += value;
    else out.damage += value;
  }
  return out;
}

/**
 * 目标易伤：敌方「受到的伤害提高 X%」。只认明确指向敌方的写法，
 * 排除「架势被破坏期间受到的非超限伤害」这类 Break 条件（那是另一条通道）。
 */
export function parseVulnerability(text: string, layers = 1): number {
  if (!text) return 0;
  let total = 0;
  for (const raw of text.split(/[。；\n]/)) {
    const s = raw.trim();
    if (!s || /架势|Break|破韧|非超限/.test(s)) continue;
    const hit = /(?:使|令|对)[^。]{0,12}(?:敌方|目标|敌人)[^。]{0,12}受到[^。]{0,8}伤害(?:提高|增加|提升)\s*([\d.]+)\s*%/.exec(s)
      || /(?:敌方|目标|敌人)[^。]{0,12}受到[^。]{0,8}伤害(?:提高|增加|提升)\s*([\d.]+)\s*%/.exec(s);
    if (!hit) continue;
    // 同上：按实际层数。
    total += Number(hit[1]) * Math.max(0, layers);
  }
  return total;
}

/** 从文本里抽「全队伤害 / 全队超限伤害 / 全队全属性伤害」这类独立乘区 */
const modCache = new Map<string, TeamMods>();

export function parseTeamMods(text: string, opts?: BuffParseOptions, layers?: LayerInput): TeamMods {
  if (!text) return {};
  const cacheKey = `${opts?.isPartner !== false}:${(opts?.elements || []).join(",")}|${layers ? JSON.stringify(layers) : "-"}|${text}`;
  const hit = modCache.get(cacheKey);
  if (hit) return hit;
  const mods: TeamMods = {};
  for (const raw of text.split(/[。；\n]/)) {
    const s = raw.trim();
    if (!s || !TEAM_SCOPE.test(s)) continue;
    if (!appliesTo(s, opts)) continue;
    const condition = detectCondition(s);
    if (layers && condition && !conditionMet(condition.id, layers, s).met) continue;
    const stack = /(?:至多)?可?叠(?:加)?\s*(\d+)\s*层/.exec(s);
    // 有可数触发时按实际层数；没有就沿用「至多 N 层」的独立乘区上界（只影响排序用的近似）。
    const n = layers ? estimateLayers(s, layers).layers : stack ? Number(stack[1]) : 1;
    if (!n) continue;
    const pick = (m: RegExpMatchArray | null) => Number(m?.[1] ?? 0) * n;

    const elementOver = /([火风地木冰水雷光暗])超限伤害提高\s*([\d.]+)\s*%/.exec(s);
    if (elementOver) {
      const map = mods.overloadElement ?? {};
      map[elementOver[1]] = (map[elementOver[1]] || 0) + Number(elementOver[2]);
      mods.overloadElement = map;
      continue;
    }
    if (/超限伤害提高/.test(s)) {
      const v = pick(/超限伤害提高\s*([\d.]+)\s*%/.exec(s));
      mods.overloadDamage = (mods.overloadDamage || 0) + v;
      continue;
    }
    if (/全属性伤害提高/.test(s)) {
      const v = pick(/全属性伤害提高\s*([\d.]+)\s*%/.exec(s));
      mods.allElement = (mods.allElement || 0) + v;
      continue;
    }
  }
  modCache.set(cacheKey, mods);
  return mods;
}

export function previewClaim() {
  const seen = new Set<string>();
  return (text: string) => {
    const name = buffNameOf(text);
    if (!name) return true;
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  };
}

export function previewSet(effect: NonNullable<Equipment['set']>['effects'][number], main: boolean,
  opts: BuffParseOptions, layers: LayerInput, claim: ReturnType<typeof previewClaim>) {
  const text = effect.description.replace(/受治疗角色/g, '友方全体');
  if (!TEAM_SCOPE.test(text) || !appliesTo(text, opts) || !claim(effect.description)) return;
  const attributes = { ...parseBuffText(text, opts, layers).attributes, ...effect.attributes };
  if (main) for (const id of Object.keys(effect.attributes)) delete attributes[id];
  return { attributes, teamMods: parseTeamMods(text, opts, layers) };
}

export function previewSoul(item: SoulessenceData['items'][string], soul: SoulChoice, available: Record<string, number>,
  elements: Set<string>, layers: LayerInput) {
  const contribution = soulTeamContribution(item, soul, available, true, elements, layers);
  const attributes = { ...contribution.attributes };
  for (const [id, value] of Object.entries(soulDynamicTeam(item, available, true, soul.star))) {
    attributes[id] = (attributes[id] ?? 0) + value;
  }
  return { ...contribution, attributes };
}

// 仅供旧版离线接口，页面空轴也走事件路径。实际施放、付款与交接不经过文本猜测。
export function previewSkillEffects(hs: TeamHeroSkills[string], levels: HeroSkillSelections[string] | undefined,
  layers: LayerInput, opts: BuffParseOptions, elements: () => Set<string>, member: TeamMemberState, hero?: HeroData) {
  const named = new Set(hs.skills.filter(s => !/^被动技能\d+$/.test(s.title)).map(s => selectedSkillLevel(s, levels)?.description));
  return hs.skills.flatMap(s => {
    const skillLevel = selectedSkillLevel(s, levels), desc = skillLevel?.description ?? '';
    if (!desc || s.id === '10800262' || (/^被动技能\d+$/.test(s.title) && named.has(desc))) return [];
    const count = estimateLayers(desc, layers).layers;
    const teamDesc = hero && TEAM_SCOPE.test(desc) ? filterTriggerableText(desc, elements()) : '';
    const attributes = teamDesc ? { ...parseBuffText(teamDesc, opts, layers).attributes } : {};
    if (s.id === '11200212' && member.grade >= 1 && attributes['1001']) attributes['1001'] = 1600;
    if (s.id === '19900112' && member.grade >= 4 && attributes['29']) attributes['29'] = 1500;
    return [{ s, skillLevel, desc, breakBonus: parseBreakBonus(desc, count), vulnerability: parseVulnerability(desc, count),
      teamDesc, attributes, stacks: teamDesc ? estimateLayers(teamDesc, layers).layers : 0,
      teamMods: teamDesc ? parseTeamMods(teamDesc, opts, layers) : {} }];
  });
}
