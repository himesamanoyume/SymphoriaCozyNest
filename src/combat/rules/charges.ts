import type { AxisEntry } from '../../logic/axis';
import type { HeroAction } from '../engine/heroActions';

/** 满蓄终结的必付印记统一由超限段扣除。若下一行为其手填段，保留原行而不是自动再加一份。 */
export function mandatoryCharges(entries: AxisEntry[]) {
  const actions: HeroAction[] = [];
  for (const [parent, row] of entries.entries()) {
    const mark = row.component.mandatoryMark;
    if (!mark) { actions.push({ row, parent }); continue; }
    const consume = { ...row.consume };
    delete consume[mark.element];
    actions.push({ parent, row: { ...row, consume } });
    if (entries[parent + 1]?.component.key === mark.key) continue;
    actions.push({ parent, derived: '满蓄力超限', row: { component: mark, hits: row.hits, consume: {}, produce: {} } });
  }
  return actions;
}
