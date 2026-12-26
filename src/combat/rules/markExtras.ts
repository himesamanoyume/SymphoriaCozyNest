import type { DamageComponent } from '../../logic/skills';
import type { HeroAction } from '../engine/heroActions';
import { markAttack, markCost } from './marks';
import { burnTicks, markEffects } from '../../data/combatRules';

/** 手填附伤只绑定最近一次同键请求，不能跳过未付或被阻止的请求去借更早一次。 */
export function explicitExtras(actions: readonly HeroAction[]) {
  const bound = new Map<HeroAction, HeroAction>();
  if (!actions.some(a => a.row.component.markParent)) return bound;
  const latest = new Map<string, HeroAction>();
  for (const action of actions) {
    const { component, consume } = action.row;
    if (component.mark) {
      const [el, count] = Object.entries(markCost(component, consume))[0];
      if (el === '火' || el === '光') latest.set(markAttack(component, el, count).key, action);
    }
    if (!component.markParent) continue;
    const parent = latest.get(component.markParent);
    if (!parent) continue;
    bound.set(parent, action);
    latest.delete(component.markParent);
  }
  return bound;
}

/** 火按完整六跳，光按一击真伤；其余元素不创建伤害。 */
export function markExtras(skillId: string, element: string, count: number): DamageComponent[] {
  if (element !== '火' && element !== '光') return [];
  const fire = element === '火';
  const ratio = markEffects[fire ? 197 : 996].ratio * count;
  const markParent = `${skillId}:mark:${element}`;
  return [{ key: `${markParent}:${fire ? 'burn' : 'true'}`, markParent,
    name: fire ? '火印记灼烧 第一跳~第六跳' : '光印记真伤',
    label: fire ? `火印记附加 · 每秒 ${ratio}% 火超限 ×${burnTicks}（共 ${ratio*burnTicks}%）` : `光印记附加 · ${ratio}% 攻击力真实伤害`,
    basis: 'ATK', ratio, hits: fire ? burnTicks : 1, element,
    type: fire ? 'overload' : 'true', category: '印记', canCrit: fire,
    sourceText: fire ? '按实付枚数计算，每枚每秒造成 10% 火超限伤害，首次在第 1 秒触发，共 6 跳。'
      : '每枚光印记额外造成 30% 攻击力的真实伤害（常规强度修正仍为估算，不参与会心）。',
  }];
}
