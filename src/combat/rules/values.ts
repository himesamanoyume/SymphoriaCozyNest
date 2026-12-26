import { combatVersion, gear, soulEffects } from '../../data/combatRules';

/** 来源：同版本技能词条表。百分数为基点，固定值保留点数。 */
export function valuesFor(id: string, level: number): readonly number[] {
  const source = /^190\d{4}$/.test(id) ? soulEffects : gear.effects;
  const row = source[`${id}:${level}`];
  if (!row) throw Error(`缺少效果参数 ${id} Lv${level}（资源 ${combatVersion}）`);
  return row;
}
