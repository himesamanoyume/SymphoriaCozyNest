import type { AxisEntry } from '../../logic/axis';
import type { HeroAction } from '../engine/heroActions';

/** 满蓄终结的必付印记统一由超限段扣除。若下一行为其手填段，保留原行而不是自动再加一份。 */
export function mandatoryCharges(entries: AxisEntry[]) {
  const actions: HeroAction[] = [];
  for (let parent=0;parent<entries.length;parent++) {
    const row=entries[parent];
    const mark = row.component.mandatoryMark;
    if (!mark) { actions.push({ row, parent }); continue; }
    const consume = { ...row.consume };
    delete consume[mark.element];
    actions.push({ parent, row: { ...row, consume } });
    // 原始消费包在第二击。完整且无行间操作时把自动超限排在后三击前；孤立末组保留旧轴的付款入口。
    const second=entries[parent-1];
    const immediate=second?.component.nativeElementId===199003151&&!row.delayMs&&!row.beforeAction&&!row.restoreBefore&&
      !Object.keys(consume).length&&!Object.keys(row.produce).length;
    const written=entries[parent+1]?.component.key===mark.key?entries[parent+1]:undefined;
    if(written&&(!immediate||written.delayMs||written.beforeAction||written.restoreBefore))continue;
    const payment:HeroAction=written?{parent:parent+1,row:written}:
      {parent,derived:'满蓄力超限',row:{component:mark,hits:row.hits,consume:{},produce:{}}};
    if(immediate)actions.splice(actions.length-1,0,payment);
    else actions.push(payment);
    if(written)parent++;
  }
  return actions;
}
