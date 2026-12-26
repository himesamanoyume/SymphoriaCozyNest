import data from '../../data/effect-values.json';
import { combatVersion, gear, soulEffects } from '../../data/combatRules';

const levels: Readonly<Record<string, readonly number[]>> = data.levels;
/** 来源：同版本技能词条表。百分数为基点，固定值保留点数。 */
export function valuesFor(id: string, level: number): readonly number[] {
  const source = /^190\d{4}$/.test(id) ? soulEffects : /^10\d{2}$/.test(id) ? gear.effects : levels;
  const row = source[`${id}:${level}`];
  if (!row) throw Error(`缺少效果参数 ${id} Lv${level}（资源 ${source === levels ? data.source.version : combatVersion}）`);
  return row;
}
