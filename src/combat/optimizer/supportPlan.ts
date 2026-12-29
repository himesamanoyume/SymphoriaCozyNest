import { transact, type Quantities } from '../engine/resources';
import { copiedMark, lastReceipt, MARK_CAP, type MarkRule } from '../rules/marks';
import type { SeedReceipt } from '../rules/preparation';
import type { PetPayment } from '../rules/petPayment';
import type { PriorTechnique } from '../rules/petOpening';
import type { PriorSupply } from '../rules/petFactors';

interface SupportCast {
  member: number;
  skill: string;
  seeds?: SeedReceipt[];
  chase?: number;
  guard?: '精准防御' | '完美招架';
  gapMs?: number;
  ultimateBreak?: true;
  charge?: number;
  /** 施放成功时的预计产印，区别于受库存上限限制的实际到账。 */
  ultimateMarks?: number;
  /** 有限准备路径上的附加动作，不改变原技能 ID 和施放次数。 */
  extension?: 'mapleFollow' | 'charged' | 'waterCharge' | 'waterFinal' | 'fireworkChain' | 'reload' | 'electricCharge' | 'basicChain' | 'enhanceEcho' | 'thorns' | 'lightHeavy'
    | 'heavyII' | 'heavyIII' | 'radiantFourth' | 'radiantFifth' | 'travelerFourth' | 'travelerFifth' | 'travelerHeavy'
    | 'bondBasics' | 'specialHeavy' | 'bondedHeavy' | 'rubyBurst' | 'balanceChain' | 'tigerBasics' | 'igniteHeavy'
    | 'summerFinish' | 'summerSpear' | 'mightBasics' | 'guardShield' | 'heavyShield';
  /** 一轮连续施放的起止段（含末段），不代表单次动作的命中数。 */
  burst?: { first: number; last: number };
}
export interface SupportAction {
  cast?: SupportCast;
  gains: Quantities;
  choice?: SupportChoice;
  /** 召唤物降临等发生在技能消费之后，不允许用于支付本次费用。 */
  after?: Quantities;
  /** 本体所有属性完成付款后再执行一次，派生不是新的施放，也不能反过来资助父动作。 */
  onSpend?: { element: string; skill: string; gain: string; spend: string };
}
export interface SupportChoice {
  member: number;
  skill: string;
  options: Quantities;
  partial?: boolean;
  /** 只有逐枚可选的消费允许主动少付；「消耗单属性的全部」仍按库存与上限取小。 */
  variable?: boolean;
  required?: boolean;
  independent?: boolean;
  /** 逐枚产生独立超限命中；其余费用按每个实付属性一次。 */
  perMark?: boolean;
  refund?: MarkRule['refund'];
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
  overflow?: Quantities;
  choice?: SupportChoice;
  paid: SupportPayment[];
  later: Quantities;
  lateOverflow?: Quantities;
  /** 派生入账和支出发生在本体付款之后，不计入该次本体的付费档位。 */
  derived?: { skill: string; gained: Quantities; overflow: Quantities; paid: SupportPayment[] };
  copy?: 'confirmed' | 'unknown' | 'random';
}
/** 每次对应属性实付产生的超限命中数；只有逐枚型才按枚数发出命中。 */
export function paidHits(step: SupportStep, payment: SupportPayment) {
  if (payment.count <= 0 || payment.member !== step.member || payment.skill !== step.skill) return 0;
  return step.choice?.perMark ? payment.count : 1;
}
export interface SupportPlan {
  opening: Quantities;
  lastMark?: string;
  will?: import('../rules/will').WillSource;
  maple?: import('../rules/maple').MapleSource;
  coffin?: import('../rules/supportCoffin').CoffinSource;
  leaveShield?: 'before' | 'after';
  waitForHeal?: boolean;
  petPaid?: PetPayment;
  petRequests?: import('../engine/petPhase').PetRequest[];
  petReceipts?: import('../engine/petPhase').PetReceipt[];
  /** 轴首按施放特技时搭档在场估算。获盾是瞬时事件，不把奇波盾当作角色专属护盾。 */
  petShields?: {member:number;skill:string;main:boolean}[];
  petPrior?: PriorTechnique;
  petSupply?: PriorSupply;
  payments: SupportPayment[];
  steps?: SupportStep[];
}

/** 当前准备假设：奇波先放特技，随后按队友位置依次执行技能。每次费用只用此前到账的资源。 */
export function supportPlans(initial: Quantities, actions: readonly SupportAction[], pet?: PetPayment, partnerGains?: Quantities): SupportPlan[] {
  // 两只队友奇波的先后尚未指定，同批多属性仍不猜最后一种。主控奇波在这批之后再消费、产出。
  const first = transact({}, {}, initial, MARK_CAP);
  const start: SupportPlan = { opening: first.after, payments: [] };
  const track = actions.some(a => a.cast) || actions.length === 0;
  if (track) start.lastMark = lastReceipt(undefined, first.gained);
  const plans: SupportPlan[] = [start];
  if (pet && pet.count === 1 && first.after[pet.element] >= pet.count) {
    const paid = transact(first.after, { [pet.element]: pet.count }, {}, MARK_CAP, true);
    plans.push({ ...start, opening: paid.after, petPaid: pet });
  }
  if (partnerGains && Object.keys(partnerGains).length) for (const plan of plans) {
    const receipt = transact(plan.opening, {}, partnerGains, MARK_CAP);
    plan.opening = receipt.after;
    if (track) plan.lastMark = lastReceipt(plan.lastMark, receipt.gained);
  }
  return extendSupport(plans, actions, track);
}

/** 从一个已结算的前缀继续。不能再次发放奇波印记或丢失实际最后到账属性。 */
export function extendSupport(prefixes: SupportPlan[], actions: readonly SupportAction[], track = true): SupportPlan[] {
  let plans = prefixes;
  for (const { cast, gains, choice, after, onSpend } of actions) {
    const copy = cast && ['19900112', '19900113', '19900122'].includes(cast.skill);
    plans = plans.flatMap(plan => {
      const element = copy && copiedMark(plan.lastMark, plan.opening);
      const { after: opening, gained, overflow } = transact(plan.opening, {}, element ? { [element]: 1 } : gains, MARK_CAP);
      const branches: SupportPlan[] = [{ opening, payments: plan.payments }];
      if (choice) for (const [element, maximum] of Object.entries(choice.options)) {
        const have = opening[element] ?? 0;
        const limit = choice.partial ? Math.min(have, maximum) : maximum;
        if (limit <= 0 || have < limit) continue;
        // 同一种元素的档位都从相同起点展开，不可把花一枚和花两枚串起来。
        const bases = choice.independent ? [...branches] : [branches[0]];
        for (let count = choice.variable ? 1 : limit; count <= limit; count++) {
          const payment = { member: choice.member, skill: choice.skill, element, count };
          for (const branch of bases) branches.push({
            opening: { ...branch.opening, [element]: have - count }, payments: [...branch.payments, payment],
          });
        }
      }
      if (choice?.required) branches.shift();
      for (const branch of branches) {
        const refund = choice?.refund;
        const returned = refund && branch.payments.slice(plan.payments.length).some(p => p.element === refund.element && p.count >= refund.threshold);
        const gainsAfter = returned ? { ...after, [refund.element]: (after?.[refund.element] ?? 0) + refund.count } : after;
        const late = gainsAfter && transact(branch.opening, {}, gainsAfter, MARK_CAP);
        if (late) branch.opening = late.after;
        if (plan.petPaid) branch.petPaid = plan.petPaid;
        if (track) {
          const previous = copy && !element ? undefined : plan.lastMark;
          branch.lastMark = lastReceipt(lastReceipt(previous, gained), late?.gained ?? {});
        }
        if (cast) {
          const step: SupportStep = { ...cast, before: plan.opening, gained, overflow, choice, lateOverflow: late?.overflow,
            copy: copy ? element ? 'confirmed' : plan.lastMark ? 'random' : 'unknown' : undefined,
            paid: branch.payments.slice(plan.payments.length), later: late?.gained ?? {} };
          if (onSpend && step.paid.some(p => p.element === onSpend.element)) {
            // 双属性本体全部结清之后才派生。木已满时溢出不算获得，但派生仍须扣除一枚。
            const receipt = transact(branch.opening, {}, { [onSpend.gain]: 1 }, MARK_CAP);
            const cost = transact(receipt.after, { [onSpend.spend]: 1 }, {}, MARK_CAP, true);
            const paid = Object.entries(cost.paid).map(([element, count]) => ({ member: cast.member, skill: onSpend.skill, element, count }));
            step.derived = { skill: onSpend.skill, gained: receipt.gained, overflow: receipt.overflow, paid };
            branch.opening = cost.after;
            branch.lastMark = lastReceipt(branch.lastMark, receipt.gained);
            branch.payments = [...branch.payments, ...paid];
          }
          branch.steps = [...(plan.steps ?? []), step];
        }
      }
      return branches;
    });
  }
  return plans;
}

/** 不能为了队友增伤破坏本可执行的主控轴；剩余分支由同一伤害引擎比较。 */
export function reserveForMain(plans: SupportPlan[], coverage: (opening: Quantities, plan: SupportPlan) => number): SupportPlan[] {
  if (plans.length <= 1) return plans;
  const scores = plans.map(p => coverage(p.opening, p));
  const best = scores.reduce((max, score) => Math.max(max, score), -Infinity);
  return plans.filter((_, i) => scores[i] === best);
}
