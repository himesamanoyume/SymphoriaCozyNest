import type { Condition, Event, Query, Verdict } from './events';

export const eventNames: Record<Event['kind'], string> = {
  hellfire: '业火', fieldEnter: '切换入场', spearImpact:'夏儿星鸣牵引命中',
  enter: '入场', cast: '施放', hit: '命中', spend: '实付印记', gain: '获得印记', pickup: '拾取', heal: '治疗',
  shield: '获盾', shieldLost: '破盾', highHp: '高生命', notHighHp: '离开高生命区间', lowHp: '低生命', will: '意志',
  wind: '风息', chase: '追击', inventory: '持有印记', break: '破坏架势', broken: '已破架势', restored: '架势恢复',
  second: '周期', critical: '暴击', hurt: '受击', dodge: '闪避', petCast: '奇波特技', brokenHit: '命中已破架势目标', kill: '击杀',
  enhancedBasic: '强化普攻', enhancedHeavy: '强化重击', finishHit: '指定终结段命中', lastHit:'施放最后一击', heavyContact: '重击直接命中', detonate: '引爆',
  ignite: '炽腾', refill: '补弹', bond: '与君结缘', courage: '勇毅', radiance: '璀璨', combo: '喵喵连击',
  comboCast: '连击期间施放', comboFollow: '星鸣第二段', fullCharge: '满蓄力', chargedArrow: '蓄电箭矢', arrow: '箭矢命中',
  mapleAttack:'枫糖星鸣攻击提升', mapleDamage:'枫糖星鸣增伤', mapleField:'枫糖法阵生成', skillEffect:'技能效果生效',
  chargeRelease: '蓄力释放', waterSpirit: '流水之灵', thorns: '荆棘', derivedHeavy: '派生重击', fourthBasic: '普攻第四段',
  enhancedEcho: '强化星鸣', coffinSummon: '召唤木棺', coffinUpgrade: '升级木棺', soulShadow: '魂影命中',
};

function describe(q: Query) {
  return [q.actor === 'party' ? '队友' : q.actor === 'summon' ? '召唤物' : '', q.action, q.kind && eventNames[q.kind],
    q.element, q.skill && `[${q.skill}]`].filter(Boolean).join('');
}

/** 仅在记录被拒绝的触发时解释。沿用事件内核的三值判断，不二次执行触发器。 */
export function conditionText(condition: Condition, event: Event, test: (c: Condition, e: Event) => Verdict,
  stacks: (id: string) => number, previous: (query: Query,enemies?:readonly string[]) => Event | undefined): string {
  if ('all' in condition || 'any' in condition) {
    const all = 'all' in condition;
    return (all ? condition.all : condition.any).filter(c => test(c, event) !== 'yes')
      .map(c => conditionText(c, event, test, stacks, previous)).join(all ? '；' : '；或：');
  }
  if ('not' in condition) return test(condition.not, event) === 'unknown'
    ? conditionText(condition.not, event, test, stacks, previous) : '当前仍满足排除条件';
  if ('status' in condition) return `${condition.status} 需要${condition.atLeast}层，当前${stacks(condition.status)}层`;
  if ('marks' in condition) {
    const el = condition.marks;
    const have = !event.inventory ? undefined : el === '*' ? Object.values(event.inventory).reduce((n, value) => n + value, 0) : event.inventory[el] ?? 0;
    return `${el === '*' ? '合计' : el}印记需${condition.atLeast}枚，${have === undefined ? '库存未知' : `当前${have}枚`}`;
  }
  if ('event' in condition) return `需要${describe(condition.event)}`;
  const prior = previous(condition.previous,condition.sameEnemy ? event.enemies : undefined), label = describe(condition.previous);
  if (!prior) return `没有前序${label}`;
  if (prior.time === undefined || event.time === undefined) return `${label}与本次事件缺少时刻，无法确认${condition.within}秒窗口`;
  return `距${label}已过${Number((event.time - prior.time).toFixed(3))}秒，超过${condition.within}秒`;
}
