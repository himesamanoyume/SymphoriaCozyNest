import type { DamageComponent } from '../../logic/skills';
import type { Quantities } from '../engine/resources';

export const MARK_CAP = 5;
export const MARK_ELEMENTS = ['火', '风', '地', '木', '冰', '水', '雷', '光', '暗'] as const;

/** 同一步获得多种印记时，正文列举顺序不一定是到账顺序，不能凭对象键顺序选择。 */
export function lastReceipt(previous: string | undefined, gained: Quantities) {
  const types = Object.keys(gained).filter(el => gained[el] > 0);
  return types.length === 0 ? previous : types.length === 1 ? types[0] : undefined;
}

/** 达上限时改为随机其他属性。概率未知时不替玩家选最有利的印记。 */
export function copiedMark(last: string | undefined, inventory: Quantities) {
  return last && (inventory[last] ?? 0) < MARK_CAP ? last : undefined;
}

export interface MarkRule {
  skillId: string;
  options: Quantities;
  choice: boolean;
  partial: boolean;
  /** 单属性全付：可选择不触发，但不能在库存充足时手填少付。 */
  allOfElement?: boolean;
  perMark: boolean;
}

/** TDElementFormulaTable 107205：只按本次真正支付的对应元素枚数计倍率。 */
export function markAttack(base: DamageComponent, element: string, count: number): DamageComponent {
  const rule = base.mark!;
  const ratio = 40 * (rule.perMark ? 1 : count);
  const hits = rule.perMark ? count : 1;
  if (base.element === element && base.ratio === ratio && base.hits === hits) return base;
  return {
    ...base, key: base.key.replace(/:mark:[火风地木冰水雷光暗]$/, `:mark:${element}`),
    name: base.name.replace(`${base.element}印记超限`, `${element}印记超限`),
    label: `${element}印记超限（${count}枚）`, ratio, hits, element, requiredMarks: { [element]: count },
  };
}

/** 手填费用只能在允许的元素中选择；未填费用不能让印记段免费生效。 */
export function markCost(component: DamageComponent, input: Quantities): Quantities {
  const rule = component.mark;
  if (!rule) return input;
  const keys = Object.keys(input).filter(k => input[k] > 0);
  const element = keys.length === 1 && rule.choice && rule.options[keys[0]] ? keys[0] : component.element;
  const maximum = rule.options[element];
  const count = rule.partial && !rule.allOfElement && input[element] > 0 ? Math.min(maximum, input[element]) : maximum;
  return { [element]: count };
}
