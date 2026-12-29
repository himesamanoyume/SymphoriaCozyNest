import { endsAt } from '../engine/events';
import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import type { FormRule } from '../engine/heroActions';
import { actionOf, type castSequence } from '../engine/casts';

// 地伤变体与本体一一对应。第三、四段的部分伤害不参与替换，不能给所有地伤逐击乘1.2。
const replacements = new Map([[101008102, 101008182], [101008106, 101008184], [101008111, 101008186],
  [101008118, 101008188], [101008084, 101008190]]);
const order = [101008102, 101008103, 101008106, 101008107, 101008110, 101008111, 101008112,
  101008116, 101008125, 101008117, 101008118, 101008119, 101008027, 101008041, 101008033, 101008034,
  101008080, 101008081, 101008084, 101008087, 101008088];

/** 保留旧 seg 键。替换轨道仅作运行时引用，不给自动选择列表再添加一套伤害。 */
export function compileBalance(skill: ParsedSkill, damage: DamageComponent[]) {
  const byId = new Map(damage.map(d => [d.nativeElementId, d]));
  const rank = (d: DamageComponent) => order.indexOf(d.nativeElementId!);
  const sorted = damage.filter(d => rank(d) >= 0).sort((a, b) => rank(a) - rank(b));
  let next = 0;
  for (const [i, d] of damage.entries()) if (rank(d) >= 0) damage[i] = sorted[next++];
  for (const d of sorted) {
    const stage = /^强化重击([1-4])伤害(\d+)/.exec(d.nativeLabel ?? '');
    if (d.nativeSkillId === '10100843' && !stage) throw Error(`佩佩强化重击缺少段号 ${d.nativeElementId}`);
    if (stage) {
      d.balanceStage = Number(stage[1]);
      d.castGroup = `10100843:${stage[1]}`;
      d.name = `强化重击 第${stage[1]}段 · ${stage[2]}组${d.element}伤`;
      d.label = `${d.name} · ${d.ratio}% ×${d.hits}`;
    }
    const el = replacements.get(d.nativeElementId!);
    if (!el) continue;
    const variant = byId.get(el);
    if (!variant || variant.nativeSkillId !== d.nativeSkillId || variant.element !== '地' || d.hits !== 1 || !variant.formula
      || variant.formula.gradeBonusBp !== d.formula?.gradeBonusBp || (stage && variant.nativeLabel !== d.nativeLabel?.replace('伤害', '引爆伤害'))) {
      throw Error(`佩佩引爆轨道缺失 ${skill.id}/${skill.level}/${el}`);
    }
    const name = `${d.name} · 引爆`;
    d.chargedVariant = { ...variant, key: d.key, block: d.block, castGroup: d.castGroup, balanceStage: d.balanceStage,
      name, label: `${name} · ${variant.ratio}%`,
      sourceText: `${d.sourceText} · 持印时替换为元素 ${el}。` };
  }
  const delta = sorted.reduce((sum, d) => d.chargedVariant
    ? sum + d.chargedVariant.formula!.baseRatio - d.formula!.baseRatio : sum, 0);
  const ultimate = skill.id === '10100813';
  if (!ultimate && skill.id !== '10100801') return;
  const text = skill.damage.find(d => d.key === (ultimate ? '10100813:0' : '10100801:2'));
  const multiplier = ultimate ? 0.3 : 0.2;
  if (!text || Math.abs(delta - text.ratio * multiplier) > 0.151) throw Error(`佩佩引爆增量不符 ${skill.id}/${skill.level}`);
}

/** 每段允许只记命中的部分攻击组，不替玩家补伤害。按四个形态依次释放估算；
 * 聚气是持续状态，不消耗。重新从第一段起手或施放其他动作时，不沿用上一轮的段号。 */
export function balance(grade: number, casts: ReturnType<typeof castSequence>): FormRule {
  let readyUntil = -1, next = 1, allowed = -1;
  return {
    before(action, inventory) {
      const d = action.row.component, kind = actionOf(d), { start, cast, summon } = casts[action.parent];
      if (summon || d.secondary || d.mark || d.markParent) return;
      if (d.nativeLabel?.includes('引爆')) { action.blocked = '持印变体只替换对应地伤，不额外施放'; return; }
      const stage = d.balanceStage;
      if (start) {
        if (!stage) next = 1;
        if (kind === '星鸣技' || kind === '星决技' || (kind === '星携技' && grade >= 2)) {
          readyUntil = endsAt(action.time ?? 0,15);
          action.note = '获得阴阳聚气，按15秒内未过期估算。';
        }
        if ((action.time ?? 0) < readyUntil && stage && (stage === 1 || stage === next)) {
          allowed = cast;
          next = stage === 4 ? 1 : stage + 1;
          action.note = `按闪光后松开、连续施放强化重击第${stage}段估算。`;
        }
      }
      if (stage && allowed !== cast) {
        action.blocked = (action.time ?? 0) >= readyUntil ? '未获得阴阳聚气或已过期' : `强化重击缺少第${stage - 1}段前置，请从第一段起手或按顺序续接`;
        return;
      }
      // 星决 208 帧产地，214 帧才检查两枚同属性印记。其他形态也按判断所在行读取。
      if (d.chargedVariant&&((inventory.地??0)>=2||(inventory.光??0)>=2)) {
        action.row = { ...action.row, component: d.chargedVariant };
        action.note = (action.note ?? '') + '判定时持有至少2枚地或光印记，按同级引爆轨道替换地伤，不消耗印记。';
      }
    },
  };
}
