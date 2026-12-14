import type { FormRule } from '../engine/heroActions';
import { actionOf, type castSequence } from '../engine/timeline';
import type { DamageComponent } from '../../logic/skills';

type Form = 2 | 3;
type Casts = ReturnType<typeof castSequence>;
interface Chain {
  hero: string;
  next: (d: DamageComponent, grade: number) => readonly Form[];
  stage: (d: DamageComponent) => Form | undefined;
  payment: (d: DamageComponent) => Form;
  payable: (d: DamageComponent) => boolean;
}

const abby: Chain = {
  hero: '107003',
  next(d) {
    const kind = actionOf(d);
    if (kind === '星鸣技' || d.nativeSkillId === '10700302') return [2];
    if (kind === '星携技' || kind === '完美招架' || ['10700303', '10700304'].includes(d.nativeSkillId ?? '')) return [3];
    return [];
  },
  stage(d) {
    if ((d.block ?? d.key) === '10700301:2') return 2;
    if (d.castGroup === '10700301:3') return 3;
  },
  payment: () => 3,
  payable: d => d.key === '10700301:3',
};
const jessie: Chain = {
  hero: '112001',
  next(d, grade) {
    const kind = actionOf(d);
    if (kind === '星鸣技') return grade >= 1 ? [2, 3] : [2];
    if (kind === '星携技' || kind === '极限反击' || ['11200102', '11200103'].includes(d.nativeSkillId ?? '')) return [2];
    if (kind === '星决技' || kind === '完美招架' || ['11200104', '11200105'].includes(d.nativeSkillId ?? '')) return [3];
    return [];
  },
  stage(d) {
    const key = d.block ?? d.key;
    if (key === '11200101:2' || key === '11200101:3') return 2;
    if (key === '11200101:4' || key === '11200101:5') return 3;
  },
  payment: d => d.key.includes(':cost:2:') ? 3 : 2,
  // 第二型的75%终结有两种同倍率轨道，不以提前释放的命中替代。第三型暂按完整正文行。
  payable: d => d.nativeElementId === 112001263 || d.key === '11200101:2' || d.key === '11200101:4',
};

/** v1 可以单独记录某一命中组。只要求对应的前置动作，不把没填的连段补成伤害。 */
function derivedHeavy(chain: Chain) {
  return (grade: number, casts: Casts): FormRule => {
    let next: readonly Form[] = [], allowed = -1, payable: Form | undefined;
    let ultimate = -1, paid = -1;
    return {
      before(action) {
        const d = action.row.component, { cast, start, summon } = casts[action.parent];
        if (d.mark) {
          const ult = d.mark.skillId === `${chain.hero}13`;
          if (paid === cast || (ult ? ultimate !== cast : allowed !== cast || payable !== chain.payment(d))) {
            action.blocked = ult ? '需要先命中星决技，每次只能选一种属性支付' : '需要对应派生重击满蓄力终结命中，每次限一次';
          }
          return;
        }
        if (d.markParent || d.secondary || summon) return;
        if (d.nativeElementId === 107003424 || (!d.block && ['10700310', '11200110', '11200141'].includes(d.nativeSkillId ?? ''))) {
          next = [];
          action.blocked = '旧版并列轨道不能作为额外一次攻击';
          return;
        }
        const stage = chain.stage(d);
        if (start) {
          allowed = stage && next.includes(stage) ? cast : -1;
          next = [];
          payable = undefined;
        }
        if (!stage) {
          if (actionOf(d) === '星决技') ultimate = cast;
          next = chain.next(d, grade);
          return;
        }
        if (allowed !== cast) {
          action.blocked = `缺少重击第${stage === 2 ? '二' : '三'}型的前置动作或已用完派生机会`;
          return;
        }
        if (chain.payable(d)) payable = stage;
        if (start) {
          action.signal = { kind: 'derivedHeavy', afterHit: 1 };
          action.note = '按紧接前置动作、派生窗口未过期估算。';
        }
      },
      after(action, receipt) {
        if (Object.values(receipt.paid).some(n => n > 0)) paid = casts[action.parent].cast;
      },
    };
  };
}
export const heavyRules = { [abby.hero]: derivedHeavy(abby), [jessie.hero]: derivedHeavy(jessie) };
