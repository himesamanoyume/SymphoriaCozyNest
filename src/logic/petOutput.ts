import type { DamageComponent } from './skills';
import { computePetPanel, defaultPetBuild, petSkillText, selectedFactors, type PetBuild, type PetBuildData } from './petBuild';
import type { PetSkillData } from './team';

/** 只取奇波特技的已识别直伤；「至多」总倍率不再乘段数，持续伤害/未确证段数不展开。 */
export function petTechniqueDamage(pet: PetSkillData): DamageComponent[] {
  return pet.skills.filter(s => String(s.category) === '特技').flatMap(s =>
    petSkillText(s).split(/[。；\n]/).filter(line => !/^\s*「[^」]+」[：:]/.test(line) && !/每(?:隔)?\s*\d*(?:\.\d+)?\s*秒/.test(line)).flatMap(line =>
      [...line.matchAll(/(?:(\d+)次\s*)?(\d+(?:\.\d+)?)\s*%\s*(攻击力|防御力|生命值上限)的?([火风地木冰水雷光暗无])属性伤害/g)])
      .map((m, i) => ({
        key: `${s.id}:technique:${i}`, name: s.title, label: s.title,
        basis: m[3] === '攻击力' ? 'ATK' : m[3] === '防御力' ? 'DEF' : 'MAXHP',
        ratio: Number(m[2]), hits: Number(m[1] ?? 1), element: m[4],
        type: 'normal', category: '奇波特技', canCrit: true, sourceText: m[0],
      })));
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
  return { level: panel.level, totals };
}
