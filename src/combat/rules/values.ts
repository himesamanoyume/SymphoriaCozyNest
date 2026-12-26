import data from '../../data/effect-values.json';
import { combatVersion, soulEffects } from '../../data/combatRules';

const levels: Readonly<Record<string, readonly number[]>> = data.levels;
/** 来源：同版本技能词条表。百分数为基点，固定值保留点数。 */
export function valuesFor(id: string, level: number): readonly number[] {
  const soul = /^190\d{4}$/.test(id);
  const row = (soul ? soulEffects : levels)[`${id}:${level}`];
  if (!row) throw Error(`缺少效果参数 ${id} Lv${level}（资源 ${soul ? combatVersion : data.source.version}）`);
  return row;
}
