import { levels } from '../../data/pet-bond.json';
import { computeStats, type StatBundle } from '../../logic/stats';
import { heroDamageElements } from '../../logic/team';
import { favorabilityOf } from '../rules/favorability';
import type { TeamMemberState, TeamSolveInput } from '../contracts';

export interface PetBond {
  level: number;
  bp: number;
  hero: Record<string, number>;
  pet: Record<string, number>;
}

/** 两个方向都只读牵绊结算前的值。按映射合并同一目标的基础和固定附加，
 * 不把已含固定值的最终面板再加一次，也不把百分比、队友增益或宠物返还传回去。
 * 每维单独向下取整；配置没有把通用常量 3000 与逐级比例相乘或相加的依据。 */
export function bondFromRaw(raw: Readonly<Record<string, number>>, level = 10): PetBond {
  const row = levels[level - 1];
  if (!row || row.level !== level) throw Error(`奇波牵绊等级无效：${level}`);
  const pet: Record<string, number> = {};
  for (const id of [1, 3, 5]) {
    const amount = Math.max(0, (raw[id] ?? 0) + (raw[2000 + id] ?? 0));
    pet[id] = Math.floor(amount * row.bp / 10000);
  }
  return { ...row, hero: { ...row.hero }, pet }; // 不把可变面板引用写回配置表
}

export function bondBundle(bond: PetBond): StatBundle {
  return { name: `奇波牵绊 · Lv${bond.level}`, attributes: bond.hero, white: false,
    detail: '只给携带者增加当前牵绊档的固定属性，不累加之前的档位，也不计入奇波反向继承。' };
}

export function bondText(bond: PetBond, id: string) {
  const { hero, pet } = bond;
  return `携带者：攻击 +${hero[2001]}、防御 +${hero[2003]}、生命 +${hero[2005]}、超限强度 +${hero[2229]}。\n`
    + `奇波：继承 ${bond.bp / 100}% → 攻击 +${pet[1]}、防御 +${pet[3]}、生命 +${pet[5]}。\n`
    + `按携带者的基础与固定附加之和向下取整，不含百分比、临时效果或牵绊返还。继承只加在六维总值上，不放大因子。\n`
    + `默认满牵绊。输出轴 JSON 可指定 1–10 级，例如 "petFacts":{"${id}":{"bondLevel":5}}。`;
}

type Input = Pick<TeamSolveInput, 'data' | 'heroSkills' | 'petMap' | 'petBuildData' | 'soulData' | 'favorability' | 'preparation'>;

/** 以实际携带者结算。只有求解器会传入本轮缓存；页面回放允许调用方修改旧对象再试算。 */
export function teamBonds(input: Input, team: TeamMemberState[], cache?: WeakMap<TeamMemberState, PetBond>, elements?: Map<string, Set<string>>) {
  return team.map(m => {
    if (!m.heroId || !m.pet || !input.petBuildData?.pets[m.pet] || !input.petMap[m.pet]) return;
    const known = cache?.get(m);
    if (known) return known;
    const hero = input.data.heroes.find(h => h.id === m.heroId);
    if (!hero) return;
    const damage = elements?.get(hero.id) ?? heroDamageElements(input.heroSkills[hero.id]);
    elements?.set(hero.id, damage);
    const standalone = computeStats(input.data, hero, { ...m, favorability: favorabilityOf(hero, input.favorability) },
      [], input.soulData, damage, { eventAxis: true }, undefined, true);
    const bond = bondFromRaw(standalone.raw, input.preparation?.petFacts?.[m.pet]?.bondLevel);
    cache?.set(m, bond);
    return bond;
  });
}
export type TeamBonds = ReturnType<typeof teamBonds>;
