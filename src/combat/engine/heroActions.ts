import type { AxisEntry } from '../../logic/axis';
import type { ResourceChange } from './resources';
import { symphoriaActions } from '../rules/symphoria';
import { fireworkActions } from '../rules/fireworks';
import { mapleActions } from '../rules/maple';
import { electricActions } from '../rules/electric';
import { createFormRule } from '../rules/forms';
import { coffinActions } from '../rules/coffin';
import { mandatoryCharges } from '../rules/charges';
import { boxingActions } from '../rules/automatic';
import type { ShieldKind } from '../rules/katalu';

export interface ActionSignal {
  kind: 'ignite' | 'refill' | 'bond' | 'courage' | 'radiance' | 'combo' | 'comboCast' | 'comboFollow' | 'fullCharge' | 'chargedArrow' | 'arrow' | 'derivedHeavy' | 'enhancedEcho' | 'coffinSummon' | 'coffinUpgrade' | 'hellfire' | 'waterSpirit';
  gained?: number;
  spent?: number;
  /** 六定弦在星决后等待首次耗尽；回填与普五命中返还分开结算。 */
  armRefill?: boolean;
  refill?: number;
  beforeContact?: boolean;
  /** 0 表示施放时，正数表示本行第几击结算后；未指定表示付费完毕。 */
  afterHit?: number;
}
export interface HeroAction {
  /** 原始行对应的时刻，派生段不重复累加间隔。 */
  time?: number;
  row: AxisEntry;
  parent: number;
  derived?: '绽放' | '露米响应' | '光隙透影' | '焰火引爆' | '喵喵连击' | '继承连击' | '连击爆炸' | '满蓄力超限' | '投枪连击' | '闪电球' | '木棺冲击' | '木棺周期' | '普攻自动追击' | '火印记灼烧' | '光印记真伤';
  blocked?: string;
  /** 由已实付的父事件提供，不从库存或编辑器默认倍率反推。 */
  paidExtra?: number;
  /** 1 起算的付款结算行，手填附伤可以与付款相隔多行。 */
  paymentRow?: number;
  windGained?: boolean;
  /** 有逐击轨道时，缘结值由实际接触推进，预检只判断形态。 */
  bondOnContact?: boolean;
  shield?: ShieldKind;
  seed?: import('../rules/seeds').SeedReceipt;
  /** 本体完成后的无条件产出，后接可选消费时仍然生效。 */
  afterCast?: Record<string, number>;
  signal?: ActionSignal;
  /** 本行结算后，若立即长按可接的强化普攻区间；不是已经执行的伤害。 */
  burst?: { first: number; last: number };
  note?: string;
}
export interface FormRule {
  /** 预检不会合并、替换时钟时，可按同一播放器的命中逐次结算。 */
  useContactFrames?: boolean;
  before(action: HeroAction, inventory: Readonly<Record<string, number>>): void;
  after?(action: HeroAction, receipt: ResourceChange): void;
  partyGain?(receipt: ResourceChange): void;
}

const expanders: Record<string, (entries: AxisEntry[], grade: number, clock?: readonly number[]) => HeroAction[]> = {
  '107001': symphoriaActions, '101003': fireworkActions, '199008': mapleActions, '108003': electricActions, '101014': coffinActions,
  '199003': mandatoryCharges, '101007': boxingActions,
};

/** 派生伤害、形态与支付分离。每次重放新建状态，不能在角色配置或组件上保留跨候选库存。 */
export function expandHeroActions(entries: AxisEntry[], hero: string, grade: number, lastMark?: string, clock?: readonly number[]) {
  const actions = expanders[hero]?.(entries, grade, clock) ?? entries.map<HeroAction>((row, parent) => ({ row, parent }));
  return { actions, form: createFormRule(hero, grade, entries, lastMark) };
}
