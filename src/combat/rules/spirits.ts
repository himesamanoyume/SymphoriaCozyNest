import { endsAt } from '../engine/events';
import type { FormRule, HeroAction } from '../engine/heroActions';
import { actionOf, type castSequence } from '../engine/casts';

/** 速蓄第46帧注入二段终结许可。旧轴手填产印独立于减防，不能倒推许可。 */
export function quickWater(action:HeroAction) {
  const {row}=action;
  if(row.component.nativeElementId!==108002238)return;
  if(!row.produce.水)action.row={...row,produce:{...row.produce,水:1}};
  action.signal={kind:'waterSpirit',afterHit:1};
}

/** 勇气之灵的入场和后续攻击属于召唤物。星决先付款，降临产冰不能倒借给召唤它的星决。 */
export function spiritActions(grade: number, casts: ReturnType<typeof castSequence>): FormRule {
  let end = -1, arrived = false, owner = -1;
  let previous = '';
  let quickUntil=0;
  return { before(action) {
    const d = action.row.component, { cast, start } = casts[action.parent], now = action.time ?? 0;
    if (action.blocked || d.reference || d.inactiveVariant) return;
    if (start) {
      const kind = actionOf(d);
      if (kind === '重击') {
        if (!action.row.delayMs && (previous === '普攻第三段' || previous === '星鸣技')) {
          action.note = `紧接${previous}，按加快蓄力估算；不改写行间时间或增加命中。`;
          quickWater(action);
        }
        if (grade >= 4 && now<quickUntil && d.block === '10800201:3') {
          action.note='四定弦按星决交接后四秒内直接接第三段蓄力估算，仅第五击产水，保留手填行间时间。';
          quickUntil=0;
        }
      }
      previous = d.nativeSkillId === '10800203' ? '普攻第三段' : kind;
    }
    if (d.key === '10800213:0' && start && actionOf(d) === '星决技') {
      quickUntil=endsAt(now,4);
      end = endsAt(now,40);
      owner = cast;
      arrived = false;
      action.note = `召唤勇气之灵，持续40秒并嘲讽敌方，生命上限按璐璐卡的${grade >= 6 ? 400 : 200}%估算。降临与后续攻击按实际录入结算。`;
    }
    if (d.mark?.skillId === '10800213' && owner === cast && arrived) {
      action.blocked = '本次星决的超限需在勇气之灵降临之前支付，不能使用降临后获得的冰印记';
      return;
    }
    if (!d.summon || !d.key.startsWith('10800213:')) return;
    if (now >= end) { action.blocked = '需要先施放星决召唤勇气之灵，且仍在40秒内'; return; }
    if (d.key === '10800213:1') {
      if (arrived) { action.blocked = '每次召唤仅能降临一次'; return; }
      arrived = true;
      action.note = '勇气之灵降临，产冰在本次星决费用之后。';
    } else {
      // 编辑轴允许省略未命中的降临，不为省略段补伤害或补印记。
      arrived = true;
      action.note = '勇气之灵攻击读取当前角色面板，不重复施放星决或获得降临印记。';
    }
  } };
}
