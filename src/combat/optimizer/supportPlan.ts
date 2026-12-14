import { transact, type Quantities } from '../engine/resources';
import { MARK_CAP } from '../rules/marks';
import type { SeedReceipt } from '../rules/preparation';

interface SupportCast {
  member: number;
  skill: string;
  seeds?: SeedReceipt[];
  chase?: number;
}
export interface SupportAction {
  cast?: SupportCast;
  gains: Quantities;
  choice?: SupportChoice;
  /** 召唤物降临等发生在技能消费之后，不允许用于支付本次费用。 */
  after?: Quantities;
}
export interface SupportChoice {
  member: number;
  skill: string;
  options: Quantities;
  partial?: boolean;
  independent?: boolean;
}
export interface SupportPayment {
  member: number;
  skill: string;
  element: string;
  count: number;
}
export interface SupportStep extends SupportCast {
  before: Quantities;
  gained: Quantities;
  paid: SupportPayment[];
  later: Quantities;
}
export interface SupportPlan {
  opening: Quantities;
  payments: SupportPayment[];
  steps?: SupportStep[];
}

/** 当前准备假设：奇波先放特技，随后按队友位置依次执行技能。每次费用只用此前到账的资源。 */
export function supportPlans(initial: Quantities, actions: readonly SupportAction[]): SupportPlan[] {
  let plans: SupportPlan[] = [{ opening: transact({}, {}, initial, MARK_CAP).after, payments: [] }];
  for (const { cast, gains, choice, after } of actions) {
    plans = plans.flatMap(plan => {
      const { after: opening, gained } = transact(plan.opening, {}, gains, MARK_CAP);
      const branches: SupportPlan[] = [{ opening, payments: plan.payments }];
      if (choice) for (const [element, maximum] of Object.entries(choice.options)) {
        const have = opening[element] ?? 0;
        const count = choice.partial ? Math.min(have, maximum) : maximum;
        if (count <= 0 || have < count) continue;
        const payment = { member: choice.member, skill: choice.skill, element, count };
        // 「与」在已有分支上继续展开；「或」始终只从未付款分支选择一种。
        const bases = choice.independent ? [...branches] : [branches[0]];
        for (const branch of bases) branches.push({
          opening: { ...branch.opening, [element]: have - count }, payments: [...branch.payments, payment],
        });
      }
      for (const branch of branches) {
        const late = after && transact(branch.opening, {}, after, MARK_CAP);
        if (late) branch.opening = late.after;
        if (cast) branch.steps = [...(plan.steps ?? []), { ...cast, before: plan.opening, gained,
          paid: branch.payments.slice(plan.payments.length), later: late?.gained ?? {} }];
      }
      return branches;
    });
  }
  return plans;
}

/** 不能为了队友增伤破坏本可执行的主控轴；剩余分支由同一伤害引擎比较。 */
export function reserveForMain(plans: SupportPlan[], coverage: (opening: Quantities) => number): SupportPlan[] {
  if (plans.length <= 1) return plans;
  const scores = plans.map(p => coverage(p.opening));
  const best = Math.max(...scores);
  return plans.filter((_, i) => scores[i] === best);
}
