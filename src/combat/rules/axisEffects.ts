import type { Query, Stack, Trigger } from '../engine/events';

export interface AxisSource {
  id: string;
  label: string;
  level: number;
  text: string;
}
export interface Bonus {
  source: AxisSource;
  status: string;
  attributes?: Record<string, number>;
  overloadDamage?: number;
  threshold?: number;
}
export interface EffectProgram { triggers: Trigger[]; bonuses: Bonus[] }

/** 只接管已有事件规则的来源；未迁移的部分继续使用旧的预览路径。 */
export const AXIS_SETS = new Set(['19998201']);
export const AXIS_SOULS = new Set(['1900570', '1900580']);
export const AXIS_AFFIXES = new Set(['1001', '1003', '1007', '1020', '1022', '1023', '1024']);

function define(program: EffectProgram, source: AxisSource) {
  const { triggers, bonuses } = program;
  const stack = (id: string, max: number, seconds?: number): Stack => ({ id, mode: 'add', max, seconds });
  const on = (query: Query, state: Stack, amount: number | 'event' = 1) => {
    triggers.push({ id: `${source.id}:${triggers.length}`, on: { actor: 'main', ...query }, actions: [{ grant: state, amount }] });
  };
  const add = (state: Stack, attributes: Record<string, number>, threshold?: number) =>
    bonuses.push({ source, status: state.id, attributes, threshold });
  const key = source.id;
  const numbers = Array.from(source.text.matchAll(/提高\s*([\d.]+)(%|点)/g), m =>
    m[2] === '%' ? Math.round(Number(m[1]) * 100) : Number(m[1]));
  switch (key) {
    case '10700161': {
      const wind = stack('107001:wind', 1, 15);
      on({ kind: 'gain', action: '风息' }, wind);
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
      on({ kind: key === '1020' ? 'dodge' : 'enter' }, effect);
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
  }
}

export function compileAxisEffects(sources: readonly AxisSource[]): EffectProgram {
  const program: EffectProgram = { triggers: [], bonuses: [] };
  for (const source of sources) define(program, source);
  for (const { source, attributes, overloadDamage } of program.bonuses) {
    if (![...Object.values(attributes ?? {}), overloadDamage ?? 0].every(Number.isFinite)) {
      throw Error(`效果参数无法匹配：${source.id} Lv${source.level}`);
    }
  }
  return program;
}
