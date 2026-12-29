import type { Query, Stack, Trigger } from '../engine/events';
import { valuesFor } from './values';
import { addTimedRules, criticalRules, timedIds } from './gear';

export interface AxisSource {
  id: string;
  member?: number;
  label: string;
  level: number;
  text: string;
}
export interface Bonus {
  source: AxisSource;
  status: string;
  attributes?: Record<string, number>;
  overloadDamage?: number;
  allElement?: number;
  vulnerability?: number;
  defenseReduction?: number;
  flatDefenseReduction?: number;
  vulnerabilityElement?: Record<string, number>;
  resistanceReduction?: Record<string, number>;
  mitigationReduction?: number;
  breakDamage?: number;
  breakNonOverload?: number;
  only?: string;
  /** 多目标排轴直接以当前受击者的架势判定；单目标轴沿用破坏和恢复事件。 */
  brokenTarget?: boolean;
  /** 只有明确面向队友的条款才可离场交接。 */
  recipient?: 'party' | 'healed' | 'others' | 'leader';
  threshold?: number;
  /** 临时失效期间不删除原增益；限制状态到期后自然恢复。 */
  blockedBy?: string;
}
export interface EffectProgram { triggers: Trigger[]; bonuses: Bonus[] }

/** 只接管已有事件规则的来源；未迁移的部分继续使用旧的预览路径。 */
export const AXIS_SETS = new Set(['19998201', '19998209', '19998211', ...timedIds.filter(id => id.startsWith('199'))]);
export const AXIS_SOULS = new Set(['1900880', '1900570', '1900580', '1900190', '1901070', '1901090', '1901110', '1901120', '1901130', '1900780',
  '1900680', ...timedIds.filter(id => id.startsWith('190'))]);
export const AXIS_AFFIXES = new Set(['1001', '1003', '1005', '1007', '1020', '1022', '1023', '1024']);

function define(program: EffectProgram, source: AxisSource) {
  if (addTimedRules(program, source)) {
    // 灵子本身产生的全队治疗也能触发携带者的治疗套装。
    if (source.id === '1900340' || source.id === '1900350') {
      const leave = source.id === '1900340';
      program.triggers.push({ id: `${source.id}:heal`, on: { actor: 'main', kind: 'cast',
        action: leave ? '星携技' : '星鸣技', target: leave ? 'leave' : undefined },
        actions: [{ emit: { kind: 'heal', skill: source.id, target: 'main' } }] });
    }
    return;
  }
  const { triggers, bonuses } = program;
  const stack = (id: string, max: number, seconds?: number): Stack => ({ id, mode: 'add', max, seconds });
  const on = (query: Query, state: Stack, amount: number | 'event' = 1) => {
    triggers.push({ id: `${source.id}:${triggers.length}`, on: { actor: 'main', ...query }, actions: [{ grant: state, amount }] });
  };
  const add = (state: Stack, attributes: Record<string, number>, threshold?: number) =>
    bonuses.push({ source, status: state.id, attributes, threshold });
  const key = source.id;
  const numbers = key === '10700161' ? [] : valuesFor(key, source.level);
  switch (key) {
    case '1900680': {
      const blade = stack(key, 4, 12);
      for (const [index, action] of ['重击', '星鸣技', '星决技'].entries()) {
        triggers.push({ id: `${key}:${action}`, on: { kind: 'hit', actor: 'main', action, damageType: 'normal' },
          when: { marks: '暗', atLeast: 2 }, limit: { cooldown: 3 }, actions: [{ grant: blade, amount: index + 1 }] });
      }
      add(blade, { '7': numbers[0], '8': numbers[1] });
      break;
    }
    case '10700161': {
      const wind = stack('107001:wind', 1, 15);
      on({ kind: 'wind' }, wind);
      bonuses.push({ source, status: wind.id, overloadDamage: 18 });
      if (source.level >= 1) {
        const first = stack('107001:grade1', 1);
        on({ kind: 'enter' }, first);
        bonuses.push({ source, status: first.id, overloadDamage: 12 });
      }
      if (source.level >= 2) add(wind, { '2229': 150 });
      if (source.level >= 6) {
        const sixth = stack('107001:grade6', 4, 20);
        on({ kind: 'hit', action: '重击', damageType: 'normal' }, sixth);
        add(sixth, { '231': 500 });
      }
      break;
    }
    case '1900880': {
      triggers.push({ id: key, on: { kind: 'kill', actor: 'main' }, actions: [{ emit: { kind: 'heal', skill: source.id, target: 'main' } }] });
      break;
    }
    case '1005': case '1900780': {
      const low = key === '1005';
      triggers.push({ id: key, on: low ? { kind: 'lowHp', actor: 'main' } : { kind: 'cast', action: '星携技', actor: 'main' },
        limit: low ? { cooldown: 20 } : undefined, actions: [{ emit: { kind: 'shield', skill: key, target: low ? 'main' : 'party' } }] });
      break;
    }
    case '19998209': case '19998211': {
      const echo = key === '19998209';
      const effect = stack(key, 1, 30);
      on({ kind: 'cast', action: echo ? '星鸣技' : '星决技' }, effect);
      bonuses.push({ source, status: key, recipient: 'party', [echo ? 'allElement' : 'overloadDamage']: numbers[0] / 100 });
      break;
    }
    case '1900190': { // 碧空之下，先获得威势，再花风印记。
      const might = stack(`${key}:might`, 2, 3);
      const attack = stack(key, 1, 24);
      on({ kind: 'cast', action: '普攻' }, might);
      add(might, { '222': numbers[0] });
      triggers.push({ id: key, on: { kind: 'spend', element: '风', actor: 'main' }, when: { status: might.id, atLeast: 2 },
        actions: [{ remove: might.id }, { grant: attack, amount: 1 }] });
      bonuses.push({ source, status: attack.id, recipient: 'party', attributes: { 1001: numbers[1] } });
      break;
    }
    case '1901090': {
      const intuition = stack(`${key}:intuition`, 5);
      const crit = { ...stack(key, 5, 24), mode: 'replace' as const };
      on({ kind: 'gain' }, intuition, 'event');
      triggers.push({ id: key, on: { kind: 'cast', actor: 'main', action: '星决技' }, when: { status: intuition.id, atLeast: 1 },
        actions: [{ grant: crit, amount: { from: intuition.id } }, { remove: intuition.id }] });
      bonuses.push({ source, status: crit.id, recipient: 'party', attributes: { 231: numbers[0] } });
      break;
    }
    case '1901110': {
      const counter = stack(`${key}:spent`, 6);
      const buff = stack(key, 1, 15);
      on({ kind: 'spend' }, counter, 'event');
      // 一次最多新增 5 枚，同一消费可跨越多次阈值，余数留给下一次。
      for (let i = 0; i < 3; i++) triggers.push({ id: `${key}:pair${i}`, on: { kind: 'spend', actor: 'main' },
        when: { status: counter.id, atLeast: 2 }, actions: [{ consume: counter.id, count: 2 }, { grant: buff, amount: 1 }] });
      add(buff, { '1229': numbers[0] });
      break;
    }
    case '1901070': {
      const inventory: Query = { kind: 'inventory', actor: 'main' };
      const held = { marks: '*', atLeast: 3 };
      const strength = stack(key, 1);
      triggers.push({ id: `${key}:held`, on: inventory, when: held, actions: [{ grant: strength, amount: 1 }] },
        { id: `${key}:low`, on: inventory, when: { not: held }, actions: [{ expireAfter: key, seconds: 8 }] });
      add(strength, { 1229: numbers[0] });
      break;
    }
    case '1901120': { // 受伤后没有经过 2 秒的证据，不提前恢复。
      const attack = stack(key, 1), pause = stack(`${key}:pause`, 1, 2);
      on({ kind: 'enter' }, attack);
      on({ kind: 'hurt' }, pause);
      bonuses.push({ source, status: key, blockedBy: pause.id, attributes: { 1001: numbers[0] } });
      break;
    }
    case '1901130': {
      const tags = ['普攻', '重击', '星鸣技', '星决技'].map(action => {
        const tag = stack(`${key}:${action}`, 1);
        on({ kind: 'cast', action }, tag);
        return tag.id;
      });
      const buff = stack(key, 1, 24);
      triggers.push({ id: key, on: { kind: 'cast', actor: 'main' }, when: { all: tags.map(status => ({ status, atLeast: 1 })) },
        actions: [...tags.map(remove => ({ remove })), { grant: buff, amount: 1 }] });
      add(buff, { '21': numbers[0] });
      break;
    }
    case '19998201': { // 长空协奏按消费事件叠层；本次伤害结算后获得。
      const buff = stack(key, 3, 15);
      on({ kind: 'spend' }, buff);
      bonuses.push({ source, status: key, overloadDamage: numbers[0] / 100 });
      break;
    }
    case '1900570': { // 花之舞：普攻施放后 +1，星鸣/星决施放后 +3，风光超限后提供强度。
      const dance = stack(`${key}:dance`, 3, 4);
      const strength = stack(`${key}:strength`, 1, 8);
      for (const action of ['普攻', '星鸣技', '星决技']) on({ kind: 'cast', action }, dance, action === '普攻' ? 1 : 3);
      for (const element of ['风', '光']) on({ kind: 'hit', damageType: 'overload', element }, strength);
      add(dance, { '231': numbers[1] });
      add(strength, { '1229': numbers[0] });
      break;
    }
    case '1900580': { // 折纸寄情：四种动作分别刷新，不因重复普攻而叠四种。
      for (const action of ['普攻', '重击', '星鸣技', '星决技']) {
        const effect = stack(`${key}:${action}`, 1, 20);
        on({ kind: 'cast', action }, effect);
        add(effect, { '53': numbers[0] });
      }
      break;
    }
    case '1001': case '1003': case '1007': {
      const effect = stack(key, key === '1001' ? 10 : key === '1003' ? 4 : 1, 15);
      on(key === '1003' ? { kind: 'hurt' } : key === '1007' ? { kind: 'hit', damageType: 'overload' } : { kind: 'hit' }, effect);
      add(effect, { [key === '1001' ? '21' : key === '1003' ? '1001' : '231']: numbers[1] });
      break;
    }
    case '1020': case '1022': case '1023': {
      const effect = stack(key, key === '1020' ? 3 : 1, 15);
      on({ kind: key === '1020' ? 'dodge' : 'fieldEnter' }, effect);
      add(effect, key === '1020' ? { '1001': numbers[0] } : key === '1022'
        ? { '7': numbers[0], '8': numbers[1] } : { '2229': numbers[0], '231': numbers[1] });
      break;
    }
    case '1024': {
      const heavy = stack(key, 4, 15);
      on({ kind: 'cast', action: '重击' }, heavy);
      add(heavy, { '2229': numbers[0] });
      add(heavy, { '231': numbers[1] }, 4);
      break;
    }
    default:
      // 暴击分支独立处理。已经进入事件轴的其他来源不能只读参数却没有执行规则。
      if (!criticalRules[key]) throw Error(`缺少效果规则：${key} Lv${source.level}`);
  }
}

export function compileAxisEffects(sources: readonly AxisSource[]): EffectProgram {
  const program: EffectProgram = { triggers: [], bonuses: [] };
  for (const source of sources) define(program, source);
  for (const { source, attributes, overloadDamage, allElement } of program.bonuses) {
    if (![...Object.values(attributes ?? {}), overloadDamage ?? 0, allElement ?? 0].every(Number.isFinite)) {
      throw Error(`效果参数无法匹配：${source.id} Lv${source.level}`);
    }
  }
  return program;
}
