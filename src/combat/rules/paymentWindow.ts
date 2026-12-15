import type { AxisEntry } from '../../logic/axis';
import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import type { HeroAction } from '../engine/heroActions';
import type { SupportChoice } from '../optimizer/supportPlan';
import { paymentClauses, type MarkRule } from './marks';
import { actionOf, castSequence } from '../engine/casts';
import { isSummonHit } from '../formulas/summons';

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
    independent: !mark.choice && Object.keys(mark.options).length > 1, ...(mark.perMark && { perMark: true }), ...(mark.refund && { refund: mark.refund }) };
}

/** 只绑定实际本体。不能从星携的格挡反击、召唤物或星结合击反推同页的直接消费。 */
function opensWindow(id: string, d: DamageComponent) {
  if (d.reference || d.secondary || isSummonHit(d) || d.type !== 'normal' || !d.hits) return false;
  if (id === '10700112' && d.nativeElementId !== 107001170 && d.key !== '10700112:0') return false;
  return actionOf(d) === (direct[id] ?? (id.endsWith('13') ? '星决技' : undefined));
}

export function bindDirectCost(skill: ParsedSkill) {
  if (!direct[skill.id] && !skill.id.endsWith('13')) return;
  const mark = skill.damage.find(d => d.mark?.skillId === skill.id)?.mark;
  if (mark) for (const d of skill.damage) if (opensWindow(skill.id, d)) d.directCost = mark;
}

/** 旧轴在本体上手填费用时只记账，不凭空添加伤害。无效费用不取消正常攻击，也不改写存档。 */
function settleWritten(action: HeroAction, rule: MarkRule, paid: Set<string>) {
  const written = Object.entries(action.row.consume).filter(([, n]) => n > 0);
  if (!written.length) return;
  const consume: Record<string, number> = {};
  const ambiguous = rule.choice && written.filter(([el]) => rule.options[el]).length > 1;
  for (const [element, count] of written) {
    const max = rule.options[element];
    if (!max || ambiguous || paid.has(element) || (rule.choice && paid.size)) continue;
    consume[element] = rule.partial && !rule.allOfElement ? Math.min(count, max) : max;
  }
  action.row = { ...action.row, consume };
  if (written.some(([el, n]) => consume[el] !== n)) {
    action.note = (action.note ?? '') + (ambiguous ? '本次只能选择一种印记，未扣除多选费用。'
      : '手填费用按本次可付属性与档位结算，重复或不适用的费用未扣除。');
  }
}

/** 在原轴上绑定施放边界。双属性可分别申请一次，二选一只允许第一次有效支付。
 * 只读已执行的本体，附加伤害和召唤物不打开新窗口，换招后不能引用旧动作。 */
export function paymentWindow(entries: readonly AxisEntry[]) {
  if (!entries.some(({ component: d, consume }) => (d.mark && (d.mark.skillId.endsWith('13') || direct[d.mark.skillId]))
    || (d.directCost && Object.keys(consume).length))) return;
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
      if (!opensWindow(id, d)) return;
      owner = id;
      if (d.directCost && Object.keys(action.row.consume).length) settleWritten(action, d.directCost, paid);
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
