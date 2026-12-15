import type { HeroData } from '../../logic/loadout';

/** 按角色而非站位保存，换人或搜索时不继承前一位的等级。旧轴仍按 1 级复算。 */
export type Favorability = Readonly<Record<string, number>>;
export function validFavorability(value: unknown): value is Favorability {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(value).every(([id, level]) => /^\d{6}$/.test(id) && Number.isInteger(level) && level >= 0 && level <= 10);
}

export function favorabilityOf(hero: HeroData, levels?: Favorability) {
  if (!hero.favorability.length) return 0;
  const level = levels?.[hero.id] ?? 1;
  return Number.isInteger(level) && level >= 0 && level <= 10 ? level : 1;
}
