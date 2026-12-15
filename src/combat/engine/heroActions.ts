import type { AxisEntry } from '../../logic/axis';
import type { ResourceChange } from './resources';
import { symphoriaActions } from '../rules/symphoria';
import { fireworkActions } from '../rules/fireworks';
import { mapleActions } from '../rules/maple';
import { electricActions } from '../rules/electric';
import { createFormRule } from '../rules/forms';
import { coffinActions } from '../rules/coffin';
import type { ShieldKind } from '../rules/katalu';

export interface ActionSignal {
  kind: 'ignite' | 'refill' | 'bond' | 'courage' | 'radiance' | 'combo' | 'comboCast' | 'comboFollow' | 'fullCharge' | 'chargedArrow' | 'arrow' | 'derivedHeavy' | 'enhancedEcho' | 'coffinSummon' | 'coffinUpgrade';
  /** 0 表示施放时，正数表示本行第几击结算后；未指定表示付费完毕。 */
  afterHit?: number;
}
export interface HeroAction {
  /** 原始行对应的时刻，派生段不重复累加间隔。 */
  time?: number;
  row: AxisEntry;
  parent: number;
  derived?: '绽放' | '光隙透影' | '焰火引爆' | '喵喵连击' | '继承连击' | '连击爆炸' | '满蓄力超限' | '投枪连击' | '闪电球' | '木棺冲击' | '火印记灼烧' | '光印记真伤';
  blocked?: string;
  /** 由已实付的父事件提供，不从库存或编辑器默认倍率反推。 */
  paidExtra?: number;
  windGained?: boolean;
  shield?: ShieldKind;
  seed?: import('../rules/seeds').SeedReceipt;
  /** 本体完成后的无条件产出，后接可选消费时仍然生效。 */
  afterCast?: Record<string, number>;
  signal?: ActionSignal;
  note?: string;
}
export interface FormRule {
  before(action: HeroAction, inventory: Readonly<Record<string, number>>): void;
  after?(action: HeroAction, receipt: ResourceChange): void;
}

const expanders: Record<string, (entries: AxisEntry[], grade: number, clock?: readonly number[]) => HeroAction[]> = {
  '107001': symphoriaActions, '101003': fireworkActions, '199008': mapleActions, '108003': electricActions, '101014': coffinActions,
};

/** 派生伤害、形态与支付分离。每次重放新建状态，不能在角色配置或组件上保留跨候选库存。 */
export function expandHeroActions(entries: AxisEntry[], hero: string, grade: number, lastMark?: string, clock?: readonly number[]) {
  const actions = expanders[hero]?.(entries, grade, clock) ?? entries.map<HeroAction>((row, parent) => ({ row, parent }));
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
