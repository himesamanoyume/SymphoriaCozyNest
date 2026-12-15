import type { DamageComponent } from '../../logic/skills';
import { isSummonHit } from '../formulas/summons';

export type CarryPhase = 'enter' | 'leave';

/** 星携只认正文第一段的入场/离场声明；不能用同页反击、子动作尾号或零冷却推断。 */
export function carryPhase(text: string): CarryPhase | undefined {
  const phase = /^\s*(?:【星携技】)?(入场|离场)时触发/.exec(text)?.[1];
  return phase === '入场' ? 'enter' : phase === '离场' ? 'leave' : undefined;
}

const subActions = new Set(['极限反击', '精准防御', '完美招架', '星结合击', '魔女闪反击', '追击', '突刺']);
export function actionOf(component: DamageComponent) {
  if (component.nativeElementId === 107001285) return '绽放';
  if (component.tag && subActions.has(component.tag)) return component.tag;
  if (component.nativeAction && subActions.has(component.nativeAction)) return component.nativeAction;
  return component.category;
}
export function isChase(component: DamageComponent) {
  return (component.key.startsWith('11100121:') && actionOf(component) === '星携技') || actionOf(component) === '追击'
    || component.name === '追击' || component.nativeLabel?.startsWith('追击');
}

/** v1 没有施放 ID。连续同块的不同命中段归为一次施放，重复段开启下一次；召唤物与印记不能冒充主控施放。 */
export function castSequence(components: readonly DamageComponent[]) {
  let cast = 0, previous = '';
  const parts = new Set<string>();
  return components.map(component => {
    const summon = isSummonHit(component);
    if (component.reference || component.inactiveVariant || (summon && !component.summonCast) || component.secondary || component.mark || component.markParent || component.name === '绽放') {
      return { cast, start: false, summon };
    }
    const kind = actionOf(component);
    // 同一次星鸣/星决/星携可以有不同元素的多条正文行，按技能和动作合并，不能按父行重复施放。
    const group = component.castGroup ?? (['星鸣技', '星决技', '星携技', '极限反击', '精准防御', '完美招架'].includes(kind)
      ? `${component.key.split(':')[0]}:${kind}` : component.block ?? component.key);
    const start = previous !== group || parts.has(component.key) || (kind === '普攻' && !component.castGroup);
    if (start) { cast++; parts.clear(); }
    parts.add(component.key);
    previous = group;
    return { cast, start, summon };
  });
}
