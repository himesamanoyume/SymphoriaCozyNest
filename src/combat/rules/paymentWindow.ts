import type { AxisEntry } from '../../logic/axis';
import type { HeroAction } from '../engine/heroActions';
import type { SupportChoice } from '../optimizer/supportPlan';
import { paymentClauses, type MarkRule } from './marks';
import { actionOf, castSequence } from '../engine/casts';

// 仅接管直接由本体触发的付款。追击、持盾末击、派生重击和绽放各有独立的动作前置。
const direct: Record<string, string> = {
  '10101012': '星鸣技', '10101021': '星携技', '10300212': '星鸣技', '10300221': '星携技', '10700112': '星鸣技',
};

/** 准备期只开放正文对应的本体费用。多条不同机制须先绑定具体动作，不能相加或默认选第一条。 */
export function directSupportChoice(member: number, skill: string, kind: string, text: string): SupportChoice | undefined {
  if (kind !== direct[skill] && !(kind === '星决技' && skill.endsWith('13'))) return;
  const clauses = paymentClauses(skill, text);
  if (clauses.length !== 1) return;
  return supportChoice(member, clauses[0].mark);
}

export function supportChoice(member: number, mark: MarkRule): SupportChoice {
  return { member, skill: mark.skillId, options: mark.options, partial: mark.partial, variable: mark.partial && !mark.allOfElement,
    independent: !mark.choice && Object.keys(mark.options).length > 1, ...(mark.refund && { refund: mark.refund }) };
}

/** 在原轴上绑定施放边界。双属性可分别申请一次，二选一只允许第一次有效支付。
 * 只读已执行的本体，附加伤害和召唤物不打开新窗口，换招后不能引用旧动作。 */
export function paymentWindow(entries: readonly AxisEntry[]) {
  if (!entries.some(e => e.component.mark && (e.component.mark.skillId.endsWith('13') || direct[e.component.mark.skillId]))) return;
  const casts = castSequence(entries.map(e => e.component));
  let owner = '', active = -1;
  const paid = new Set<string>();
  return {
    before(action: HeroAction) {
      if (action.derived || action.blocked) return;
      const d = action.row.component, { cast, start, summon } = casts[action.parent];
      if (d.mark) {
        const id = d.mark.skillId;
        if (!id.endsWith('13') && !direct[id]) return;
        if (active !== cast || owner !== id) {
          action.blocked = id === '10700112' ? '需要本次星鸣第一击命中' : `需要先命中对应${direct[id] ?? '星决技'}本体`;
        } else if (paid.has(d.element) || (d.mark.choice && Object.keys(d.mark.options).some(el => paid.has(el)))) {
          action.blocked = d.mark.choice ? '本次施放已选择一种印记支付' : '本次施放已消费过该属性印记';
        }
        return;
      }
      if (summon || d.secondary || d.markParent || !d.hits || d.type !== 'normal') return;
      const id = d.key.split(':')[0];
      if (start) { owner = ''; active = cast; paid.clear(); }
      if (id === '10700112' && d.nativeElementId !== 107001170 && d.key !== '10700112:0') return;
      const kind = actionOf(d);
      if (kind === direct[id] || (id.endsWith('13') && kind === '星决技')) owner = id;
    },
    after(action: HeroAction, paidMarks: Record<string, number>) {
      if (action.derived || !owner) return;
      const d = action.row.component;
      if (d.mark ? d.mark.skillId !== owner : !d.key.startsWith(`${owner}:`)) return;
      // 本体行也允许手填费用；同一枚不能既付在本体又付在独立超限行。
      for (const el of Object.keys(paidMarks)) if (paidMarks[el]) paid.add(el);
    },
  };
}
