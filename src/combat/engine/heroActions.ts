import type { AxisEntry } from '../../logic/axis';
import type { ResourceChange } from './resources';
import { symphoriaActions } from '../rules/symphoria';
import { fireworkActions } from '../rules/fireworks';
import { mapleActions } from '../rules/maple';
import { createFormRule } from '../rules/forms';

export interface ActionSignal {
  kind: 'ignite' | 'bond' | 'courage' | 'radiance' | 'combo' | 'comboCast' | 'comboFollow' | 'fullCharge';
  /** 0 表示施放时，正数表示本行第几击结算后；未指定表示付费完毕。 */
  afterHit?: number;
}
export interface HeroAction {
  row: AxisEntry;
  parent: number;
  derived?: '绽放' | '光隙透影' | '焰火引爆' | '喵喵连击' | '连击爆炸' | '满蓄力超限' | '投枪连击';
  blocked?: string;
  windGained?: boolean;
  /** 本体完成后的无条件产出，后接可选消费时仍然生效。 */
  afterCast?: Record<string, number>;
  signal?: ActionSignal;
  note?: string;
}
export interface FormRule {
  before(action: HeroAction, inventory: Readonly<Record<string, number>>): void;
  after?(action: HeroAction, receipt: ResourceChange): void;
}

/** 派生伤害、形态与支付分离。每次重放新建状态，不能在角色配置或组件上保留跨候选库存。 */
export function expandHeroActions(entries: AxisEntry[], hero: string, grade: number, lastMark?: string) {
  const actions: HeroAction[] = hero === '107001' ? symphoriaActions(entries, grade)
    : hero === '101003' ? fireworkActions(entries)
      : hero === '199008' ? mapleActions(entries) : entries.map((row, parent) => ({ row, parent }));
  if (hero === '199003') {
    const expanded: HeroAction[] = [];
    for (const action of actions) {
      const { row, parent } = action, mark = row.component.mandatoryMark;
      if (!mark) { expanded.push(action); continue; }
      const consume = { ...row.consume };
      delete consume[mark.element];
      expanded.push({ ...action, row: { ...row, consume } });
      if (entries[parent + 1]?.component.key === mark.key) continue;
      expanded.push({ parent, derived: '满蓄力超限', row: { component: mark, hits: row.hits, consume: {}, produce: {} } });
    }
    return { actions: expanded, form: createFormRule(hero, grade, entries, lastMark) };
  }
  return { actions, form: createFormRule(hero, grade, entries, lastMark) };
}
